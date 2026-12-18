"""Ollama HTTP/SDK client wrapper for dynamic model discovery and chat streaming."""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any, Optional

import httpx
import ollama

from app.recommender import OllamaModelInfo


def parse_modelfile_num_ctx(show_payload: dict[str, Any]) -> Optional[int]:
    """Extract explicit `num_ctx` from Ollama `/api/show` `parameters` or `modelfile`."""
    for field in ("parameters", "modelfile"):
        raw = show_payload.get(field)
        if not isinstance(raw, str):
            continue
        match = re.search(r"(?:^|\n)\s*(?:PARAMETER\s+)?num_ctx\s+(\d+)", raw, re.IGNORECASE)
        if match:
            try:
                val = int(match.group(1))
                if val > 0:
                    return val
            except ValueError:
                pass
    return None


def parse_supports_tools(show_payload: dict[str, Any]) -> bool:
    """Detect whether an Ollama model supports tool calling from `/api/show` payload."""
    caps = show_payload.get("capabilities")
    if isinstance(caps, list) and len(caps) > 0:
        return any(str(c).strip().lower() == "tools" for c in caps)

    for field in ("template", "modelfile"):
        raw = show_payload.get(field)
        if isinstance(raw, str):
            lower = raw.lower()
            if "tools" in lower or "tool_calls" in lower:
                return True
    return False


class OllamaClient:
    """Thin async wrapper around Ollama REST discovery and official SDK streaming."""

    def __init__(self, host: str = "http://localhost:11434") -> None:
        self.host = host.rstrip("/")
        self._client = ollama.AsyncClient(host=self.host, timeout=180.0)

    async def aclose(self) -> None:
        """Close the underlying Ollama SDK client."""
        close = getattr(self._client, "close", None)
        if close is not None:
            result = close()
            if asyncio.iscoroutine(result):
                await result

    async def check_health(self) -> dict[str, Any]:
        """Return Ollama connectivity status, server version, and installed models."""
        async with httpx.AsyncClient(timeout=httpx.Timeout(3.0, connect=1.0), follow_redirects=False) as http:
            version_resp = await http.get(f"{self.host}/api/version")
            version_resp.raise_for_status()
            version_data = version_resp.json()

        models = await self.list_models(include_show=False)
        return {
            "connected": True,
            "url": self.host,
            "version": version_data.get("version", "unknown"),
            "models": [
                {
                    "name": m.name,
                    "size_bytes": m.size_bytes,
                    "size_gb": round(m.size_bytes / (1024**3), 2) if m.size_bytes else 0.0,
                    "parameter_size": m.parameter_size,
                    "family": m.family,
                    "quantization": m.quantization,
                    "modified_at": m.modified_at,
                    "supports_tools": m.supports_tools,
                }
                for m in models
            ],
        }

    async def get_model_show_details(
        self,
        model_name: str,
        http: Optional[httpx.AsyncClient] = None,
    ) -> tuple[Optional[int], Optional[bool]]:
        """Fetch `(num_ctx, supports_tools)` from Ollama `/api/show`."""
        try:
            if http is not None:
                resp = await http.post(f"{self.host}/api/show", json={"model": model_name}, timeout=5.0)
            else:
                async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as client:
                    resp = await client.post(f"{self.host}/api/show", json={"model": model_name})
            if resp.status_code != 200:
                return None, None
            payload = resp.json()
            return parse_modelfile_num_ctx(payload), parse_supports_tools(payload)
        except Exception:
            return None, None

    async def check_model_supports_tools(
        self,
        model_name: str,
        http: Optional[httpx.AsyncClient] = None,
    ) -> bool:
        """Check via `POST /api/show` whether a model supports tool calling."""
        _, supports = await self.get_model_show_details(model_name, http=http)
        return bool(supports) if supports is not None else False

    async def get_model_num_ctx(
        self,
        model_name: str,
        http: Optional[httpx.AsyncClient] = None,
    ) -> Optional[int]:
        """Fetch `num_ctx` configured in the model's Modelfile via `/api/show`."""
        ctx, _ = await self.get_model_show_details(model_name, http=http)
        return ctx

    async def list_models(self, include_show: bool = True) -> list[OllamaModelInfo]:
        """Dynamically fetch all locally installed models from Ollama `/api/tags`."""
        async with httpx.AsyncClient(timeout=8.0) as http:
            resp = await http.get(f"{self.host}/api/tags")
            resp.raise_for_status()
            payload = resp.json()
            raw_models = payload.get("models") or []

            parsed: list[OllamaModelInfo] = []
            for m in raw_models:
                details = m.get("details") or {}
                caps = m.get("capabilities")
                tag_supports_tools = (
                    any(str(c).strip().lower() == "tools" for c in caps)
                    if isinstance(caps, list) and len(caps) > 0
                    else True
                )
                parsed.append(
                    OllamaModelInfo(
                        name=m.get("name") or m.get("model") or "",
                        size_bytes=int(m.get("size") or 0),
                        family=details.get("family"),
                        parameter_size=details.get("parameter_size"),
                        quantization=details.get("quantization_level"),
                        modified_at=m.get("modified_at"),
                        supports_tools=tag_supports_tools,
                    )
                )

            if include_show and parsed:
                show_results = await asyncio.gather(
                    *(self.get_model_show_details(item.name, http=http) for item in parsed),
                    return_exceptions=True,
                )
                for item, res in zip(parsed, show_results):
                    if isinstance(res, tuple):
                        ctx, supports = res
                        if isinstance(ctx, int):
                            item.modelfile_num_ctx = ctx
                        if isinstance(supports, bool):
                            item.supports_tools = supports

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
