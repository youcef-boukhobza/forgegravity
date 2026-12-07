"""VRAM estimator and hardware-aware model recommendation engine."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import Any, Optional

from app.hardware import HardwareProfile


@dataclass
class OllamaModelInfo:
    name: str
    size_bytes: int
    family: Optional[str] = None
    parameter_size: Optional[str] = None
    quantization: Optional[str] = None
    modified_at: Optional[str] = None
    modelfile_num_ctx: Optional[int] = None
    supports_tools: bool = True


@dataclass
class RecommendedModel:
    name: str
    size_bytes: int
    size_gb: float
    family: Optional[str]
    parameter_size: Optional[str]
    quantization: Optional[str]
    modified_at: Optional[str]
    modelfile_num_ctx: Optional[int]
    suggested_context: int
    estimated_vram_gb: float
    fit_class: str  # "perfect" | "tight" | "cpu_offload" | "too_big" | "no_tools"
    fit_reason: str
    recommended: bool
    supports_tools: bool = True
    supports_native_tools: bool = True
    tool_mode: str = "native"  # "native" | "text_based"
    recommended_tool_mode: str = "native"
    vram_fit_class: str = "perfect"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def parse_params(parameter_size: Optional[str], model_name: str = "") -> float:
    """Parse parameter size strings such as '7B', '14.8B', or '500M' into billions."""
    for source in (parameter_size or "", model_name or ""):
        match = re.search(r"(\d+(?:\.\d+)?)\s*([bmBM])\b", source)
        if match:
            value = float(match.group(1))
            unit = match.group(2).lower()
            return value / 1000.0 if unit == "m" else value
    return 7.0


def round_down_pow2(value: int) -> int:
    """Round a positive integer down to the nearest power of 2."""
    if value <= 1:
        return 1
    return 1 << (value.bit_length() - 1)


def estimate_vram_gb(
    model: OllamaModelInfo | dict[str, Any],
    context_length: int,
) -> float:
    """Estimate total VRAM required in GB = weights (1.2x) + KV cache + 0.8 GB overhead."""
    size_bytes = model["size_bytes"] if isinstance(model, dict) else model.size_bytes
    parameter_size = model.get("parameter_size") if isinstance(model, dict) else model.parameter_size
    name = model.get("name", "") if isinstance(model, dict) else model.name

    weights_gb = (size_bytes / (1024**3)) * 1.2
    params_b = parse_params(parameter_size, name)
    kv_gb = params_b * (max(1024, context_length) / 8192.0) * 0.15
    overhead_gb = 0.8
    return round(weights_gb + kv_gb + overhead_gb, 2)


def classify_model(
    model: OllamaModelInfo | dict[str, Any],
    hardware: HardwareProfile,
    context_length: int,
) -> tuple[str, str]:
    """Classify a model's fit against the detected hardware budget."""
    required = estimate_vram_gb(model, context_length)
    has_gpu = hardware.vram_free_gb is not None and hardware.backend != "cpu"
    budget = (hardware.vram_free_gb if has_gpu else hardware.ram_free_gb) or hardware.ram_free_gb

    if budget <= 0:
        return ("too_big", "❌ قد لا يعمل — الذاكرة المتاحة غير كافية")

    if required <= budget * 0.85:
        if has_gpu:
            return ("perfect", "✅ مثالي لجهازك — يعمل 100% على GPU")
        return ("perfect", "✅ مناسب لذاكرة النظام (يعمل على CPU — أبطأ من GPU)")
    if required <= budget:
        return ("tight", "⚠️ يعمل، لكن قد يكون بطيئًا قليلًا (قريب من الحد)")
    if required <= budget * 2.5:
        return ("cpu_offload", "🐌 سيعمل لكن جزء منه على CPU — أبطأ بكثير")
    return ("too_big", "❌ قد لا يعمل — يتجاوز ذاكرة جهازك")


def suggest_context(
    model: OllamaModelInfo | dict[str, Any],
    hardware: HardwareProfile,
    modelfile_num_ctx: Optional[int] = None,
) -> int:
    """Suggest the largest power-of-2 context length (4K..32K) fitting within 85% free memory."""
    has_gpu = hardware.vram_free_gb is not None and hardware.backend != "cpu"
    raw_budget = (hardware.vram_free_gb if has_gpu else hardware.ram_free_gb) or hardware.ram_free_gb
    budget = raw_budget * 0.85

    size_bytes = model["size_bytes"] if isinstance(model, dict) else model.size_bytes
    parameter_size = model.get("parameter_size") if isinstance(model, dict) else model.parameter_size
    name = model.get("name", "") if isinstance(model, dict) else model.name

    weights_gb = (size_bytes / (1024**3)) * 1.2
    overhead_gb = 0.8
    available_for_kv = budget - weights_gb - overhead_gb
    if available_for_kv <= 0:
        suggested = 4096
    else:
        params_b = max(0.5, parse_params(parameter_size, name))
        max_ctx = int((available_for_kv / (params_b * 0.15)) * 8192)
        suggested = max(4096, min(32768, round_down_pow2(max_ctx)))

    model_ctx = modelfile_num_ctx if modelfile_num_ctx is not None else (
        model.get("modelfile_num_ctx") if isinstance(model, dict) else model.modelfile_num_ctx
    )
    if model_ctx and model_ctx >= 2048:
        suggested = min(suggested, max(4096, round_down_pow2(int(model_ctx))))

    return suggested


_FIT_ORDER = {
    "perfect": 0,
    "tight": 1,
    "cpu_offload": 2,
    "too_big": 3,
    "no_tools": 4,
}


def recommend_models(
    models: list[OllamaModelInfo],
    hardware: HardwareProfile,
) -> list[RecommendedModel]:
    """Evaluate, classify, and rank installed Ollama models for the user's hardware."""
    items: list[RecommendedModel] = []
    for m in models:
        ctx = suggest_context(m, hardware, m.modelfile_num_ctx)
        est_vram = estimate_vram_gb(m, ctx)
        vram_fit, vram_reason = classify_model(m, hardware, ctx)
        tool_mode = "native" if m.supports_tools else "text_based"
        if not m.supports_tools:
            fit_class = "no_tools"
            fit_reason = "⚡ يعمل عبر الأدوات النصية (Text-Based)"
            is_rec = False
        else:
            fit_class, fit_reason = vram_fit, vram_reason
            is_coder = any(tok in m.name.lower() for tok in ("coder", "deepseek", "codellama", "starcoder"))
            is_rec = fit_class == "perfect" and is_coder
        items.append(
            RecommendedModel(
                name=m.name,
                size_bytes=m.size_bytes,
                size_gb=round(m.size_bytes / (1024**3), 2) if m.size_bytes else 0.0,
                family=m.family,
                parameter_size=m.parameter_size,
                quantization=m.quantization,
                modified_at=m.modified_at,
                modelfile_num_ctx=m.modelfile_num_ctx,
                suggested_context=ctx,
                estimated_vram_gb=est_vram,
                fit_class=fit_class,
                fit_reason=fit_reason,
                recommended=is_rec,
                supports_tools=m.supports_tools,
                supports_native_tools=m.supports_tools,
                tool_mode=tool_mode,
                recommended_tool_mode=tool_mode,
                vram_fit_class=vram_fit,
            )
        )

    # If no coder model is in perfect fit, mark top 'perfect' native model, else best text_based model
    if items and not any(x.recommended for x in items):
        for item in items:
            if item.fit_class == "perfect" and item.supports_tools:
                item.recommended = True
                break
        if not any(x.recommended for x in items):
            for item in items:
                if item.vram_fit_class == "perfect":
                    item.recommended = True
                    break

    items.sort(key=lambda x: (_FIT_ORDER.get(x.fit_class, 9), not x.recommended, -x.size_bytes))
    return items


def suggest_pull_commands(hardware: HardwareProfile) -> list[dict[str, str]]:
    """Suggest hardware-appropriate `ollama pull` commands when no models are installed."""
    vram = hardware.vram_total_gb or 0.0
    if hardware.backend == "cpu" or vram <= 0:
        return [
            {
                "command": "ollama pull qwen2.5-coder:1.5b",
                "note": "الأخف للعمل على CPU فقط",
            },
            {
                "command": "ollama pull qwen2.5-coder:3b",
                "note": "جودة أعلى إذا توفرت RAM كافية",
            },
        ]
    if vram >= 20:
        return [
            {
                "command": "ollama pull qwen2.5-coder:32b",
                "note": f"مثالي لبطاقة {hardware.gpu_name or 'GPU'} ({vram} GB VRAM)",
            },
            {
                "command": "ollama pull qwen2.5-coder:14b",
                "note": "سريع جدًا مع سياق كبير",
            },
        ]
    if vram >= 11:
        return [
            {
                "command": "ollama pull qwen2.5-coder:14b",
                "note": f"يناسب {vram} GB VRAM بدقة ممتازة",
            },
            {
                "command": "ollama pull qwen2.5-coder:7b",
                "note": "سريع جدًا مع مساحة KV كبيرة",
            },
        ]
    if vram >= 7:
        return [
            {
                "command": "ollama pull qwen2.5-coder:7b",
                "note": f"يناسب جهازك ({vram} GB VRAM)",
            },
            {
                "command": "ollama pull qwen2.5-coder:3b",
                "note": "خيار أسرع بسياق أطول",
            },
        ]
    return [
        {
            "command": "ollama pull qwen2.5-coder:3b",
            "note": f"مناسب لـ {vram} GB VRAM",
        },
        {
            "command": "ollama pull qwen2.5-coder:1.5b",
            "note": "خفيف وسريع",
        },
    ]
