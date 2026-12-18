"""Tests for hardware detection, VRAM estimation, model classification, and API routes."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from conftest import make_authed_client as TestClient

import app.hardware as hardware_mod
from app.db import init_db
from app.hardware import HardwareProfile, detect_hardware
from app.main import app
from app.ollama_client import OllamaClient, parse_modelfile_num_ctx
from app.recommender import (
    OllamaModelInfo,
    classify_model,
    estimate_vram_gb,
    suggest_context,
)


def test_hardware_detection_returns_valid_profile(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hardware_mod, "_detect_nvml", lambda: None)
    monkeypatch.setattr(hardware_mod, "_detect_torch", lambda: None)
    monkeypatch.setattr(hardware_mod, "_detect_amd_linux", lambda: None)
    monkeypatch.setattr(hardware_mod, "_detect_apple_silicon", lambda *_args: None)
    monkeypatch.setattr(hardware_mod, "_detect_ollama_ps", lambda *_args: None)

    profile = detect_hardware()
    assert profile.backend == "cpu"
    assert profile.detection_source == "fallback"
    assert profile.ram_total_gb > 0
    assert profile.ram_free_gb > 0


def test_hardware_detection_with_mock_nvml(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_pynvml = SimpleNamespace(
        nvmlInit=lambda: None,
        nvmlShutdown=lambda: None,
        nvmlDeviceGetHandleByIndex=lambda idx: f"handle-{idx}",
        nvmlDeviceGetMemoryInfo=lambda _h: SimpleNamespace(
            total=12 * (1024**3),
            free=10.5 * (1024**3),
        ),
        nvmlDeviceGetName=lambda _h: b"NVIDIA GeForce RTX 3060",
    )
    monkeypatch.setitem(sys.modules, "pynvml", fake_pynvml)

    profile = detect_hardware()
    assert profile.gpu_name == "NVIDIA GeForce RTX 3060"
    assert profile.gpu_vendor == "nvidia"
    assert profile.vram_total_gb == 12.0
    assert profile.vram_free_gb == 10.5
    assert profile.backend == "cuda"
    assert profile.detection_source == "nvml"


def test_vram_estimator_7b_q4() -> None:
    model = OllamaModelInfo(
        name="qwen2.5-coder:7b",
        size_bytes=int(4.7 * (1024**3)),
        parameter_size="7B",
        quantization="Q4_K_M",
    )
    est = estimate_vram_gb(model, context_length=8192)
    # 4.7 * 1.2 = 5.64 + (7 * 1 * 0.15 = 1.05) + 0.8 = 7.49 GB
    assert 6.5 <= est <= 8.5


def test_vram_estimator_scales_with_context() -> None:
    model = OllamaModelInfo(
        name="qwen2.5-coder:7b",
        size_bytes=int(4.7 * (1024**3)),
        parameter_size="7B",
        quantization="Q4_K_M",
    )
    vram_8k = estimate_vram_gb(model, 8192)
    vram_32k = estimate_vram_gb(model, 32768)
    assert vram_32k > vram_8k


def test_classify_perfect_fit() -> None:
    hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 4090",
        gpu_vendor="nvidia",
        vram_total_gb=24.0,
        vram_free_gb=22.0,
        ram_total_gb=64.0,
        ram_free_gb=48.0,
        backend="cuda",
        detection_source="nvml",
    )
    small_model = OllamaModelInfo(
        name="qwen2.5-coder:7b",
        size_bytes=int(4.7 * (1024**3)),
        parameter_size="7B",
        quantization="Q4_K_M",
    )
    fit_class, _ = classify_model(small_model, hw, 16384)
    assert fit_class == "perfect"


def test_classify_too_big() -> None:
    hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 4060",
        gpu_vendor="nvidia",
        vram_total_gb=8.0,
        vram_free_gb=7.0,
        ram_total_gb=32.0,
        ram_free_gb=16.0,
        backend="cuda",
        detection_source="nvml",
    )
    huge_model = OllamaModelInfo(
        name="llama3.1:70b",
        size_bytes=int(40.0 * (1024**3)),
        parameter_size="70B",
        quantization="Q4_K_M",
    )
    fit_class, _ = classify_model(huge_model, hw, 8192)
    assert fit_class == "too_big"


def test_suggest_context_respects_free_vram() -> None:
    hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 3060",
        gpu_vendor="nvidia",
        vram_total_gb=12.0,
        vram_free_gb=8.0,
        ram_total_gb=32.0,
        ram_free_gb=16.0,
        backend="cuda",
        detection_source="nvml",
    )
    model = OllamaModelInfo(
        name="qwen2.5-coder:7b",
        size_bytes=int(4.4 * (1024**3)),
        parameter_size="7B",
        quantization="Q4_K_M",
    )
    ctx = suggest_context(model, hw)
    assert ctx in (4096, 8192, 16384, 32768)
    # 85% of 8.0 = 6.8 GB; weights*1.2 + 0.8 = 6.08 -> available_for_kv = 0.72 -> max_ctx ~ 5600 -> pow2 = 4096
    assert estimate_vram_gb(model, ctx) <= hw.vram_free_gb * 0.95 or ctx == 4096
    assert parse_modelfile_num_ctx({"parameters": "num_ctx 16384\ntemperature 0.2"}) == 16384


def test_models_endpoint_returns_classified_list(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test_models.db').as_posix()}", default_project_path=tmp_path)

    fake_hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 4070 Laptop GPU",
        gpu_vendor="nvidia",
        vram_total_gb=8.0,
        vram_free_gb=6.2,
        ram_total_gb=32.0,
        ram_free_gb=20.0,
        backend="cuda",
        detection_source="nvml",
    )
    monkeypatch.setattr("app.routes.api.detect_hardware", lambda ollama_url=None: fake_hw)

    async def fake_list_models(self: OllamaClient, include_show: bool = True) -> list[OllamaModelInfo]:
        return [
            OllamaModelInfo(
                name="qwen2.5-coder:3b",
                size_bytes=int(1.9 * (1024**3)),
                family="qwen2",
                parameter_size="3B",
                quantization="Q4_K_M",
                modelfile_num_ctx=32768,
            ),
            OllamaModelInfo(
                name="llama3.1:70b",
                size_bytes=int(40.0 * (1024**3)),
                family="llama",
                parameter_size="70B",
                quantization="Q4_K_M",
            ),
        ]

    monkeypatch.setattr(OllamaClient, "list_models", fake_list_models)

    with TestClient(app) as client:
        hw_resp = client.get("/api/hardware?refresh=true")
        assert hw_resp.status_code == 200
        assert hw_resp.json()["gpu_name"] == "NVIDIA GeForce RTX 4070 Laptop GPU"

        resp = client.get("/api/models")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["models"]) == 2
        by_name = {m["name"]: m for m in body["models"]}
        assert by_name["qwen2.5-coder:3b"]["fit_class"] == "perfect"
        assert by_name["qwen2.5-coder:3b"]["suggested_context"] >= 4096
        assert by_name["llama3.1:70b"]["fit_class"] == "too_big"


def test_user_can_override_warning(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test_override.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        resp = client.post(
            "/api/onboarding/complete",
            json={
                "ollama_url": "http://localhost:11434",
                "selected_model": "llama3.1:70b",
                "context_length": 4096,
            },
        )
        assert resp.status_code == 200
        assert resp.json()["ok"] is True

        settings_resp = client.get("/api/settings")
        assert settings_resp.status_code == 200
        assert settings_resp.json()["selected_model"] == "llama3.1:70b"


def test_models_endpoint_filters_no_tools_models(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.ollama_client import parse_supports_tools

    assert parse_supports_tools({"template": "{{- if .Tools }}...{{- end }}"}) is True
    assert parse_supports_tools({"modelfile": "TEMPLATE {{ .tool_calls }}"}) is True
    assert parse_supports_tools({"capabilities": ["completion", "tools"]}) is True
    assert parse_supports_tools({"capabilities": ["completion"]}) is False
    assert parse_supports_tools({"template": "{{ .Prompt }}"}) is False

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test_no_tools.db').as_posix()}", default_project_path=tmp_path)

    fake_hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 4070",
        gpu_vendor="nvidia",
        vram_total_gb=12.0,
        vram_free_gb=10.0,
        ram_total_gb=32.0,
        ram_free_gb=20.0,
        backend="cuda",
        detection_source="nvml",
    )
    monkeypatch.setattr("app.routes.api.detect_hardware", lambda ollama_url=None: fake_hw)

    async def fake_list_models(self: OllamaClient, include_show: bool = True) -> list[OllamaModelInfo]:
        return [
            OllamaModelInfo(
                name="qwen2.5-coder:7b",
                size_bytes=int(4.4 * (1024**3)),
                family="qwen2",
                parameter_size="7B",
                quantization="Q4_K_M",
                supports_tools=True,
            ),
            OllamaModelInfo(
                name="deepseek-coder:6.7b",
                size_bytes=int(3.6 * (1024**3)),
                family="llama",
                parameter_size="7B",
                quantization="Q4_0",
                supports_tools=False,
            ),
        ]

    monkeypatch.setattr(OllamaClient, "list_models", fake_list_models)

    with TestClient(app) as client:
        resp = client.get("/api/models?refresh_hardware=true")
        assert resp.status_code == 200
        by_name = {m["name"]: m for m in resp.json()["models"]}
        assert by_name["qwen2.5-coder:7b"]["supports_tools"] is True
        assert by_name["qwen2.5-coder:7b"]["fit_class"] == "perfect"
        assert by_name["deepseek-coder:6.7b"]["supports_tools"] is False
        assert by_name["deepseek-coder:6.7b"]["fit_class"] == "no_tools"
        assert by_name["deepseek-coder:6.7b"]["recommended"] is False


def test_i18n_language_setting_persists(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test_i18n.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        initial = client.get("/api/settings").json()
        assert initial["language"] == "ar"

        patch_resp = client.patch("/api/settings", json={"language": "fr"})
        assert patch_resp.status_code == 200
        assert patch_resp.json()["language"] == "fr"

        onb_resp = client.post(
            "/api/onboarding/complete",
            json={
                "ollama_url": "http://localhost:11434",
                "selected_model": "qwen2.5-coder:7b",
                "context_length": 16384,
                "language": "en",
            },
        )
        assert onb_resp.status_code == 200
        assert client.get("/api/onboarding").json()["language"] == "en"
