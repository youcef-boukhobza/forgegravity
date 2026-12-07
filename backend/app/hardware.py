"""Hardware discovery module (NVIDIA NVML, PyTorch, AMD sysfs/amdsmi, Apple Metal, CPU fallback)."""

from __future__ import annotations

import json
import platform
import subprocess
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Optional

import httpx
import psutil


@dataclass
class HardwareProfile:
    os: str  # "windows" | "linux" | "macos"
    gpu_name: Optional[str]
    gpu_vendor: Optional[str]  # "nvidia" | "amd" | "apple" | None
    vram_total_gb: Optional[float]
    vram_free_gb: Optional[float]
    ram_total_gb: float
    ram_free_gb: float
    backend: str  # "cuda" | "rocm" | "metal" | "cpu"
    detection_source: str  # "nvml" | "torch" | "ollama_ps" | "sysfs" | "ioreg" | "fallback"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "HardwareProfile":
        return cls(
            os=str(data.get("os", _normalized_os())),
            gpu_name=data.get("gpu_name"),
            gpu_vendor=data.get("gpu_vendor"),
            vram_total_gb=data.get("vram_total_gb"),
            vram_free_gb=data.get("vram_free_gb"),
            ram_total_gb=float(data.get("ram_total_gb", 0.0)),
            ram_free_gb=float(data.get("ram_free_gb", 0.0)),
            backend=str(data.get("backend", "cpu")),
            detection_source=str(data.get("detection_source", "fallback")),
        )


def _normalized_os() -> str:
    sys_name = platform.system().lower()
    if sys_name == "darwin":
        return "macos"
    if sys_name in ("windows", "linux"):
        return sys_name
    return sys_name


def _get_ram_gb() -> tuple[float, float]:
    vm = psutil.virtual_memory()
    total_gb = round(vm.total / (1024**3), 2)
    free_gb = round(vm.available / (1024**3), 2)
    return total_gb, free_gb


def _detect_nvml() -> Optional[tuple[str, float, float]]:
    try:
        import pynvml  # type: ignore[import-untyped]
    except ImportError:
        return None

    initialized = False
    try:
        pynvml.nvmlInit()
        initialized = True
        handle = pynvml.nvmlDeviceGetHandleByIndex(0)
        info = pynvml.nvmlDeviceGetMemoryInfo(handle)
        raw_name = pynvml.nvmlDeviceGetName(handle)
        gpu_name = raw_name.decode("utf-8", errors="replace") if isinstance(raw_name, bytes) else str(raw_name)
        vram_total_gb = round(info.total / (1024**3), 2)
        vram_free_gb = round(info.free / (1024**3), 2)
        return gpu_name, vram_total_gb, vram_free_gb
    except Exception:
        return None
    finally:
        if initialized:
            try:
                pynvml.nvmlShutdown()
            except Exception:
                pass


def _detect_torch() -> Optional[tuple[str, str, float, float, str]]:
    try:
        import torch  # type: ignore[import-not-found]
    except ImportError:
        return None

    try:
        if torch.cuda.is_available():
            name = str(torch.cuda.get_device_name(0))
            free_b, total_b = torch.cuda.mem_get_info(0)
            vendor = "amd" if "amd" in name.lower() or "radeon" in name.lower() else "nvidia"
            backend = "rocm" if vendor == "amd" else "cuda"
            return (
                name,
                vendor,
                round(total_b / (1024**3), 2),
                round(free_b / (1024**3), 2),
                backend,
            )
    except Exception:
        return None
    return None


def _detect_amd_linux() -> Optional[tuple[str, float, float, str]]:
    if _normalized_os() != "linux":
        return None

    # 1. Try amdsmi
    try:
        import amdsmi  # type: ignore[import-not-found]

        amdsmi.amdsmi_init()
        try:
            devices = amdsmi.amdsmi_get_processor_handles()
            if devices:
                dev = devices[0]
                vram_info = amdsmi.amdsmi_get_gpu_vram_usage(dev)
                asic = amdsmi.amdsmi_get_gpu_asic_info(dev)
                total_mb = vram_info.get("vram_total", 0)
                used_mb = vram_info.get("vram_used", 0)
                total_gb = round(total_mb / 1024, 2)
                free_gb = round(max(0.0, (total_mb - used_mb) / 1024), 2)
                name = asic.get("market_name") or "AMD Radeon GPU"
                if total_gb > 0:
                    return str(name), total_gb, free_gb, "amdsmi"
        finally:
            amdsmi.amdsmi_shut_down()
    except Exception:
        pass

    # 2. Fallback to Linux sysfs
    drm_root = Path("/sys/class/drm")
    if drm_root.exists():
        for total_file in sorted(drm_root.glob("card*/device/mem_info_vram_total")):
            try:
                total_bytes = int(total_file.read_text().strip())
                used_file = total_file.parent / "mem_info_vram_used"
                used_bytes = int(used_file.read_text().strip()) if used_file.exists() else 0
                if total_bytes > 0:
                    total_gb = round(total_bytes / (1024**3), 2)
                    free_gb = round(max(0, total_bytes - used_bytes) / (1024**3), 2)
                    return "AMD Radeon GPU", total_gb, free_gb, "sysfs"
            except Exception:
                continue
    return None


def _detect_apple_silicon(ram_total_gb: float, ram_free_gb: float) -> Optional[tuple[str, float, float]]:
    if _normalized_os() != "macos":
        return None
    if platform.machine().lower() not in ("arm64", "aarch64"):
        return None

    gpu_name = "Apple Silicon GPU"
    try:
        out = subprocess.check_output(["ioreg", "-rd1", "-c", "AGXAccelerator"], text=True, timeout=2)
        for line in out.splitlines():
            if '"model"' in line:
                parts = line.split("=", 1)
                if len(parts) == 2:
                    gpu_name = parts[1].strip().strip('"')
                    break
    except Exception:
        pass

    vram_total = round(ram_total_gb * 0.75, 2)
    vram_free = round(min(vram_total, ram_free_gb * 0.85), 2)
    return gpu_name, vram_total, vram_free


def _detect_ollama_ps(ollama_url: Optional[str]) -> Optional[tuple[str, float]]:
    if not ollama_url:
        return None
    try:
        resp = httpx.get(f"{ollama_url.rstrip('/')}/api/ps", timeout=1.5)
        if resp.status_code != 200:
            return None
        models = resp.json().get("models") or []
        total_vram_bytes = sum(int(m.get("size_vram") or 0) for m in models)
        if total_vram_bytes > 0:
            vram_gb = round(total_vram_bytes / (1024**3), 2)
            return "Ollama GPU Accelerator", vram_gb
    except Exception:
        return None
    return None


def detect_hardware(ollama_url: Optional[str] = None) -> HardwareProfile:
    """Detect local GPU/RAM hardware profile with ordered fallbacks."""
    os_name = _normalized_os()
    ram_total_gb, ram_free_gb = _get_ram_gb()

    # 1. NVIDIA via pynvml
    nvml_res = _detect_nvml()
    if nvml_res is not None:
        gpu_name, vram_total_gb, vram_free_gb = nvml_res
        return HardwareProfile(
            os=os_name,
            gpu_name=gpu_name,
            gpu_vendor="nvidia",
            vram_total_gb=vram_total_gb,
            vram_free_gb=vram_free_gb,
            ram_total_gb=ram_total_gb,
            ram_free_gb=ram_free_gb,
            backend="cuda",
            detection_source="nvml",
        )

    # 2. PyTorch CUDA/ROCm fallback
    torch_res = _detect_torch()
    if torch_res is not None:
        gpu_name, vendor, vram_total_gb, vram_free_gb, backend = torch_res
        return HardwareProfile(
            os=os_name,
            gpu_name=gpu_name,
            gpu_vendor=vendor,
            vram_total_gb=vram_total_gb,
            vram_free_gb=vram_free_gb,
            ram_total_gb=ram_total_gb,
            ram_free_gb=ram_free_gb,
            backend=backend,
            detection_source="torch",
        )

    # 3. AMD Linux (amdsmi / sysfs)
    amd_res = _detect_amd_linux()
    if amd_res is not None:
        gpu_name, vram_total_gb, vram_free_gb, source = amd_res
        return HardwareProfile(
            os=os_name,
            gpu_name=gpu_name,
            gpu_vendor="amd",
            vram_total_gb=vram_total_gb,
            vram_free_gb=vram_free_gb,
            ram_total_gb=ram_total_gb,
            ram_free_gb=ram_free_gb,
            backend="rocm",
            detection_source=source,
        )

    # 4. Apple Silicon unified memory
    apple_res = _detect_apple_silicon(ram_total_gb, ram_free_gb)
    if apple_res is not None:
        gpu_name, vram_total_gb, vram_free_gb = apple_res
        return HardwareProfile(
            os=os_name,
            gpu_name=gpu_name,
            gpu_vendor="apple",
            vram_total_gb=vram_total_gb,
            vram_free_gb=vram_free_gb,
            ram_total_gb=ram_total_gb,
            ram_free_gb=ram_free_gb,
            backend="metal",
            detection_source="ioreg",
        )

    # 5. Ollama /api/ps hint
    ps_res = _detect_ollama_ps(ollama_url)
    if ps_res is not None:
        gpu_name, vram_gb = ps_res
        return HardwareProfile(
            os=os_name,
            gpu_name=gpu_name,
            gpu_vendor=None,
            vram_total_gb=vram_gb,
            vram_free_gb=vram_gb,
            ram_total_gb=ram_total_gb,
            ram_free_gb=ram_free_gb,
            backend="cuda",
            detection_source="ollama_ps",
        )

    # 6. CPU-only fallback
    return HardwareProfile(
        os=os_name,
        gpu_name=None,
        gpu_vendor=None,
        vram_total_gb=None,
        vram_free_gb=None,
        ram_total_gb=ram_total_gb,
        ram_free_gb=ram_free_gb,
        backend="cpu",
        detection_source="fallback",
    )


def serialize_hardware_profile(profile: HardwareProfile) -> str:
    return json.dumps(profile.to_dict())
