"""Public HTTP API for the C2 English Writing Assistant.

The browser-facing frontend never receives the LLM credential.  This service
keeps the provider key on the server and exposes only the writing operations
needed by the web UI.
"""

from __future__ import annotations

import os
import time
from collections import defaultdict
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import prompts
from llm_client import LLMClient, LLMClientError, get_config_val


class GenerateRequest(BaseModel):
    mode: Literal["enhance", "synonyms", "polish"]
    text: str = Field(min_length=1, max_length=6000)
    style: str = Field(default=prompts.DEFAULT_STYLE, max_length=40)
    alternatives: int = Field(default=6, ge=3, le=8)


class SynonymResponse(BaseModel):
    term: str
    nuance: str
    example: str


class GenerateResponse(BaseModel):
    mode: str
    main_text: str = ""
    notes: str = ""
    synonyms: list[SynonymResponse] = Field(default_factory=list)
    provider: str
    model: str
    latency_seconds: float


app = FastAPI(
    title="C2 Writing Assistant API",
    version="1.0.0",
    docs_url="/docs" if os.getenv("ENABLE_API_DOCS", "false").lower() == "true" else None,
    redoc_url=None,
)


def _allowed_origins() -> list[str]:
    configured = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")
    return [origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


def _client() -> LLMClient:
    provider = get_config_val("LLM_PROVIDER", "groq")
    model = get_config_val("LLM_MODEL", "qwen/qwen3.8-27b")
    return LLMClient(provider=provider, model=model, timeout=45.0)


# Simple in-memory rate limiter (max 5 requests per minute per IP for public demo)
_RATE_LIMIT_WINDOW = 60
_RATE_LIMIT_MAX = 5
_ip_requests: dict[str, list[float]] = defaultdict(list)

def check_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    # clean up old requests
    _ip_requests[ip] = [req_time for req_time in _ip_requests[ip] if now - req_time < _RATE_LIMIT_WINDOW]
    if len(_ip_requests[ip]) >= _RATE_LIMIT_MAX:
        raise HTTPException(status_code=429, detail="Rate limit exceeded. Please wait a moment before trying again.")
    _ip_requests[ip].append(now)

@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "c2-writing-assistant-api"}


@app.get("/api/config")
def config() -> dict[str, object]:
    return {
        "styles": prompts.AVAILABLE_STYLES,
        "default_style": prompts.DEFAULT_STYLE,
        "provider": get_config_val("LLM_PROVIDER", "groq"),
        "configured": bool(get_config_val("LLM_API_KEY", "")),
    }


@app.post("/api/generate", response_model=GenerateResponse)
def generate(request: GenerateRequest, http_request: Request) -> GenerateResponse:
    check_rate_limit(http_request)

    text = request.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Please enter some text first.")

    style = request.style if request.style in prompts.AVAILABLE_STYLES else prompts.DEFAULT_STYLE
    if request.mode == "enhance":
        messages = prompts.build_enhance_prompt(text, style=style)
    elif request.mode == "synonyms":
        messages = prompts.build_synonyms_prompt(text, style=style, n=request.alternatives)
    else:
        messages = prompts.build_polish_prompt(text, style=style)

    client = _client()
    try:
        result = client.generate(messages=messages, max_tokens=768, temperature=0.7)
    except LLMClientError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail="The language provider is temporarily unavailable.") from exc

    if request.mode == "synonyms":
        parsed = prompts.parse_synonyms_response(result.text)
        return GenerateResponse(
            mode=request.mode,
            synonyms=[SynonymResponse(term=item.term, nuance=item.nuance, example=item.example) for item in parsed.items],
            notes=parsed.note,
            provider=result.provider,
            model=result.model,
            latency_seconds=round(result.latency_seconds, 3),
        )

    parsed = prompts.parse_enhance_or_polish_response(result.text, mode=request.mode)
    return GenerateResponse(
        mode=request.mode,
        main_text=parsed.main_text,
        notes=parsed.notes,
        provider=result.provider,
        model=result.model,
        latency_seconds=round(result.latency_seconds, 3),
    )
