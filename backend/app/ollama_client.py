"""Ollama SDK and HTTP client wrapper for local model discovery and chat streaming."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import httpx
import ollama


class OllamaClient:
    """Thin async wrapper around the official Ollama Python SDK."""

    def __init__(self, host: str = "http://localhost:11434") -> None:
        self.host = host.rstrip("/")
        self._client = ollama.AsyncClient(host=self.host)

    async def check_health(self) -> dict[str, Any]:
        """Return Ollama connectivity status, server version, and installed models."""
        async with httpx.AsyncClient(timeout=3.0) as http:
            version_resp = await http.get(f"{self.host}/api/version")
            version_resp.raise_for_status()
            version_data = version_resp.json()

        models = await self.list_models()
        return {
            "connected": True,
            "url": self.host,
            "version": version_data.get("version", "unknown"),
            "models": models,
        }

    async def list_models(self) -> list[dict[str, Any]]:
        """List locally available Ollama models with parsed metadata."""
        response = await self._client.list()
        raw_models = getattr(response, "models", None) or []
        parsed: list[dict[str, Any]] = []
        for item in raw_models:
            name = getattr(item, "model", None) or getattr(item, "name", "")
            size_bytes = getattr(item, "size", 0) or 0
            details = getattr(item, "details", None)
            parameter_size = getattr(details, "parameter_size", None) if details else None
            family = getattr(details, "family", None) if details else None
            quantization = getattr(details, "quantization_level", None) if details else None
            parsed.append(
                {
                    "name": name,
                    "size_bytes": size_bytes,
                    "size_gb": round(size_bytes / (1024**3), 2) if size_bytes else 0,
                    "parameter_size": parameter_size,
                    "family": family,
                    "quantization": quantization,
                    "recommended": name.startswith("qwen2.5-coder"),
                }
            )
        return parsed

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[Any]:
        """Stream chat chunks from Ollama with optional tool schemas."""
        kwargs: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "stream": True,
            "options": {"num_ctx": context_length},
        }
        if tools:
            kwargs["tools"] = tools

        stream = await self._client.chat(**kwargs)
        async for chunk in stream:
            yield chunk
