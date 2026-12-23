"""Public HTTP API for the C2 English Writing Assistant.

The browser-facing frontend never receives the LLM credential.  This service
keeps the provider key on the server and exposes only the writing operations
needed by the web UI.
"""

from __future__ import annotations

import math
import os
import re
import threading
import time
from collections import OrderedDict, defaultdict
from contextlib import asynccontextmanager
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
    temperature: float = Field(default=0.7, ge=0.0, le=1.5)
    max_tokens: int = Field(default=768, ge=128, le=2048)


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
    cached: bool = False


GRAMMAR_MAX_CHARS = 2000


class GrammarRequest(BaseModel):
    text: str = Field(min_length=1, max_length=GRAMMAR_MAX_CHARS)
    level: Literal["minimal", "smooth", "polite"] = "minimal"
    temperature: float = Field(default=0.0, ge=0.0, le=1.5)
    max_tokens: int | None = Field(default=None, ge=128, le=2048)


class GrammarChangeResponse(BaseModel):
    original: str
    replacement: str
    category: Literal["spelling", "grammar", "punctuation", "phrasing", "clarity"]
    reason: str


class GrammarResponse(BaseModel):
    original: str
    corrected: str
    is_clean: bool
    changes: list[GrammarChangeResponse] = Field(default_factory=list)
    level: str
    provider: str
    model: str
    latency_seconds: float
    cached: bool = False


_WARMUP_COOLDOWN = 45.0
_WARMUP_RETRY_COOLDOWN = 10.0
_WARMUP_PING_COOLDOWN = 120.0
_warmup_lock = threading.Lock()
_warmup_state = "cold"  # "cold" | "warming" | "ready"
_warmup_last_started = 0.0
_warmup_last_ping = 0.0
_warmup_in_flight = False


def _warm_provider_background(allow_ping: bool = False) -> None:
    """Best-effort non-blocking TLS keep-alive warmup for both API clients."""
    global _warmup_state, _warmup_in_flight, _warmup_last_ping
    try:
        provider = get_config_val("LLM_PROVIDER", "groq").lower().strip()
        if provider == "demo":
            with _warmup_lock:
                _warmup_state = "ready"
            return

        gen_client = _client(provider=provider)
        gram_client = _grammar_client(provider=provider)

        # Warm the primary generate client and grammar client in parallel
        ping_enabled = (
            allow_ping
            and os.getenv("WARMUP_LLM_PING", "false").lower().strip() == "true"
        )
        should_ping = False
        if ping_enabled:
            now = time.monotonic()
            with _warmup_lock:
                if now - _warmup_last_ping >= _WARMUP_PING_COOLDOWN:
                    _warmup_last_ping = now
                    should_ping = True

        results = [False, False]

        def _warm_one(idx: int, target: LLMClient, ping: bool) -> None:
            results[idx] = target.warm_connection(ping_llm=ping)

        t1 = threading.Thread(target=_warm_one, args=(0, gen_client, should_ping), daemon=True)
        t2 = threading.Thread(target=_warm_one, args=(1, gram_client, False), daemon=True)
        t1.start()
        t2.start()
        t1.join(timeout=10.0)
        t2.join(timeout=10.0)

        with _warmup_lock:
            _warmup_state = "ready" if any(results) else "cold"
    except Exception:  # noqa: BLE001
        with _warmup_lock:
            _warmup_state = "cold"
    finally:
        with _warmup_lock:
            _warmup_in_flight = False


def _trigger_warmup(allow_ping: bool = True) -> str:
    """Schedule a debounced non-blocking background warmup; returns current engine state."""
    global _warmup_state, _warmup_last_started, _warmup_in_flight
    now = time.monotonic()
    should_start = False
    with _warmup_lock:
        if _warmup_in_flight:
            return _warmup_state
        if _warmup_state == "ready" and (now - _warmup_last_started) < _WARMUP_COOLDOWN:
            return _warmup_state
        if _warmup_state == "cold" and _warmup_last_started > 0.0 and (now - _warmup_last_started) < _WARMUP_RETRY_COOLDOWN:
            return _warmup_state
        if (now - _warmup_last_started) >= _WARMUP_COOLDOWN or _warmup_state == "cold":
            _warmup_last_started = now
            _warmup_in_flight = True
            _warmup_state = "warming"
            should_start = True
        state = _warmup_state
    if should_start:
        threading.Thread(
            target=_warm_provider_background,
            args=(allow_ping,),
            daemon=True,
        ).start()
    return state


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    _trigger_warmup(allow_ping=True)
    yield


app = FastAPI(
    title="C2 Writing Assistant API",
    version="1.0.0",
    docs_url="/docs" if os.getenv("ENABLE_API_DOCS", "false").lower() == "true" else None,
    redoc_url=None,
    lifespan=_lifespan,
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
    expose_headers=["Retry-After"],
    max_age=86400,
)


def _client(provider: str | None = None, model: str | None = None) -> LLMClient:
    resolved_provider = provider or get_config_val("LLM_PROVIDER", "groq")
    resolved_model = model or get_config_val("LLM_MODEL", "qwen/qwen3.8-27b")
    return LLMClient(provider=resolved_provider, model=resolved_model, timeout=35.0, max_retries=1)


def _grammar_model() -> str:
    return os.getenv("GRAMMAR_LLM_MODEL", "").strip() or get_config_val("LLM_MODEL", "qwen/qwen3.8-27b")


def _grammar_client(provider: str | None = None, model: str | None = None) -> LLMClient:
    resolved_provider = provider or get_config_val("LLM_PROVIDER", "groq")
    resolved_model = model or _grammar_model()
    return LLMClient(provider=resolved_provider, model=resolved_model, timeout=12.0, max_retries=1)


def _grammar_rate_limit_max() -> int:
    raw = os.getenv("GRAMMAR_RATE_LIMIT_MAX", "").strip()
    if not raw:
        return 40
    try:
        parsed = int(raw)
        return max(1, min(1000, parsed))
    except ValueError:
        return 40


# Simple in-memory rate limiter with separate buckets per endpoint
_RATE_LIMIT_WINDOW = 60
_RATE_LIMIT_MAX = 5
_rate_limit_lock = threading.Lock()
_ip_requests: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))


def check_rate_limit(
    request: Request,
    bucket: str = "generate",
    max_requests: int = _RATE_LIMIT_MAX,
) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    with _rate_limit_lock:
        bucket_map = _ip_requests[bucket]
        recent = [req_time for req_time in bucket_map.get(ip, []) if now - req_time < _RATE_LIMIT_WINDOW]
        if len(recent) >= max_requests:
            bucket_map[ip] = recent
            retry_after = max(1, int(math.ceil(_RATE_LIMIT_WINDOW - (now - recent[0]))))
            detail = (
                f"Too many grammar checks. Please pause for {retry_after}s and try again."
                if bucket == "grammar"
                else "Rate limit exceeded. Please wait a moment before trying again."
            )
            raise HTTPException(
                status_code=429,
                detail=detail,
                headers={"Retry-After": str(retry_after)},
            )
        recent.append(now)
        bucket_map[ip] = recent

        # Opportunistically prune stale IP entries so memory stays bounded
        if len(bucket_map) > 512:
            stale_ips = [
                candidate
                for candidate, times in bucket_map.items()
                if not times or (now - times[-1] >= _RATE_LIMIT_WINDOW)
            ]
            for stale_ip in stale_ips:
                bucket_map.pop(stale_ip, None)


# Short-TTL bounded in-memory LRU caches (no disk persistence or logging)
_GRAMMAR_CACHE_MAX = 256
_GRAMMAR_CACHE_TTL = 120.0
_grammar_cache_lock = threading.Lock()
_grammar_cache: OrderedDict[tuple[object, ...], tuple[float, GrammarResponse]] = OrderedDict()

_GENERATE_CACHE_MAX = 128
_GENERATE_CACHE_TTL = 120.0
_generate_cache_lock = threading.Lock()
_generate_cache: OrderedDict[tuple[object, ...], tuple[float, GenerateResponse]] = OrderedDict()

_NON_PROSE_STRIP_RE = re.compile(r"(https?://\S+|www\.\S+|`[^`]*`|@[\w.-]+|#[\w-]+)")
_UNICODE_LETTER_RE = re.compile(r"[^\W\d_]", re.UNICODE)


def _is_non_prose_input(text: str) -> bool:
    """Return True when input has no prose letters (only emojis, URLs, code, mentions, numbers, punctuation)."""
    stripped = _NON_PROSE_STRIP_RE.sub("", text)
    return _UNICODE_LETTER_RE.search(stripped) is None


def _cache_get(key: tuple[object, ...]) -> GrammarResponse | None:
    now = time.monotonic()
    with _grammar_cache_lock:
        entry = _grammar_cache.get(key)
        if entry is None:
            return None
        expires_at, response = entry
        if now >= expires_at:
            _grammar_cache.pop(key, None)
            return None
        _grammar_cache.move_to_end(key)
        return response


def _cache_set(key: tuple[object, ...], response: GrammarResponse) -> None:
    now = time.monotonic()
    with _grammar_cache_lock:
        _grammar_cache[key] = (now + _GRAMMAR_CACHE_TTL, response)
        _grammar_cache.move_to_end(key)
        while len(_grammar_cache) > _GRAMMAR_CACHE_MAX:
            _grammar_cache.popitem(last=False)


def _generate_cache_get(key: tuple[object, ...]) -> GenerateResponse | None:
    now = time.monotonic()
    with _generate_cache_lock:
        entry = _generate_cache.get(key)
        if entry is None:
            return None
        expires_at, response = entry
        if now >= expires_at:
            _generate_cache.pop(key, None)
            return None
        _generate_cache.move_to_end(key)
        return response


def _generate_cache_set(key: tuple[object, ...], response: GenerateResponse) -> None:
    now = time.monotonic()
    with _generate_cache_lock:
        _generate_cache[key] = (now + _GENERATE_CACHE_TTL, response)
        _generate_cache.move_to_end(key)
        while len(_generate_cache) > _GENERATE_CACHE_MAX:
            _generate_cache.popitem(last=False)


@app.get("/health")
def health(warm: int = 0) -> dict[str, str]:
    engine_state = _trigger_warmup(allow_ping=True) if warm else _warmup_state
    return {
        "status": "ok",
        "service": "c2-writing-assistant-api",
        "engine": engine_state,
    }


@app.post("/api/warmup")
def warmup(http_request: Request) -> dict[str, str]:
    check_rate_limit(http_request, bucket="warmup", max_requests=20)
    engine_state = _trigger_warmup(allow_ping=True)
    return {"status": "ok", "engine": engine_state}


@app.get("/api/config")
def config() -> dict[str, object]:
    return {
        "styles": prompts.AVAILABLE_STYLES,
        "default_style": prompts.DEFAULT_STYLE,
        "provider": get_config_val("LLM_PROVIDER", "groq"),
        "configured": bool(get_config_val("LLM_API_KEY", "")),
        "grammar_levels": prompts.GRAMMAR_LEVELS,
        "default_grammar_level": prompts.DEFAULT_GRAMMAR_LEVEL,
        "grammar_max_chars": GRAMMAR_MAX_CHARS,
    }


@app.post("/api/grammar", response_model=GrammarResponse)
def check_grammar(request: GrammarRequest, http_request: Request) -> GrammarResponse:
    check_rate_limit(
        http_request,
        bucket="grammar",
        max_requests=_grammar_rate_limit_max(),
    )

    start_time = time.perf_counter()
    text = request.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Please enter some text first.")

    provider = get_config_val("LLM_PROVIDER", "groq").lower().strip()
    model = _grammar_model()

    # Fast-path guard for emoji/URL/number/punctuation/code-only input
    if _is_non_prose_input(text):
        return GrammarResponse(
            original=text,
            corrected=text,
            is_clean=True,
            changes=[],
            level=request.level,
            provider=provider,
            model="c2-demo-engine" if provider == "demo" else model,
            latency_seconds=round(time.perf_counter() - start_time, 4),
            cached=False,
        )

    temperature = round(float(request.temperature), 2)
    effective_max_tokens = (
        int(request.max_tokens)
        if request.max_tokens is not None
        else min(512, max(128, int(len(text) * 0.6) + 128))
    )
    cache_key = (provider, model, request.level, temperature, request.max_tokens, text)
    cached_response = _cache_get(cache_key)
    if cached_response is not None:
        return cached_response.model_copy(
            update={
                "cached": True,
                "latency_seconds": round(time.perf_counter() - start_time, 4),
            }
        )

    messages = prompts.build_grammar_prompt(text, level=request.level)
    client = _grammar_client(provider=provider, model=model)
    try:
        result = client.generate(
            messages=messages,
            temperature=temperature,
            max_tokens=effective_max_tokens,
            response_format={"type": "json_object"},
            demo_hint="grammar",
        )
    except LLMClientError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail="The grammar engine is temporarily unavailable.") from exc

    parsed = prompts.parse_grammar_response(result.text, text)
    response = GrammarResponse(
        original=text,
        corrected=parsed.corrected,
        is_clean=parsed.is_clean,
        changes=[
            GrammarChangeResponse(
                original=change.original,
                replacement=change.replacement,
                category=change.category,
                reason=change.reason,
            )
            for change in parsed.changes
        ],
        level=request.level,
        provider=result.provider,
        model=result.model,
        latency_seconds=round(result.latency_seconds, 3),
        cached=False,
    )
    _cache_set(cache_key, response)
    return response


@app.post("/api/generate", response_model=GenerateResponse)
def generate(request: GenerateRequest, http_request: Request) -> GenerateResponse:
    check_rate_limit(http_request)

    start_time = time.perf_counter()
    text = request.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Please enter some text first.")

    style = request.style if request.style in prompts.AVAILABLE_STYLES else prompts.DEFAULT_STYLE
    temperature = round(float(request.temperature), 2)
    max_tokens = int(request.max_tokens)
    provider = get_config_val("LLM_PROVIDER", "groq").lower().strip()
    model = get_config_val("LLM_MODEL", "qwen/qwen3.8-27b")

    cache_key = (provider, model, request.mode, style, request.alternatives, temperature, max_tokens, text)
    cached_response = _generate_cache_get(cache_key)
    if cached_response is not None:
        return cached_response.model_copy(
            update={
                "cached": True,
                "latency_seconds": round(time.perf_counter() - start_time, 4),
            }
        )

    if request.mode == "enhance":
        messages = prompts.build_enhance_prompt(text, style=style)
    elif request.mode == "synonyms":
        messages = prompts.build_synonyms_prompt(text, style=style, n=request.alternatives)
    else:
        messages = prompts.build_polish_prompt(text, style=style)

    client = _client(provider=provider, model=model)
    try:
        result = client.generate(messages=messages, max_tokens=max_tokens, temperature=temperature)
    except LLMClientError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail="The language provider is temporarily unavailable.") from exc

    if request.mode == "synonyms":
        parsed = prompts.parse_synonyms_response(result.text)
        response = GenerateResponse(
            mode=request.mode,
            synonyms=[SynonymResponse(term=item.term, nuance=item.nuance, example=item.example) for item in parsed.items],
            notes=parsed.note,
            provider=result.provider,
            model=result.model,
            latency_seconds=round(result.latency_seconds, 3),
            cached=False,
        )
    else:
        parsed = prompts.parse_enhance_or_polish_response(result.text, mode=request.mode)
        response = GenerateResponse(
            mode=request.mode,
            main_text=parsed.main_text,
            notes=parsed.notes,
            provider=result.provider,
            model=result.model,
            latency_seconds=round(result.latency_seconds, 3),
            cached=False,
        )

    _generate_cache_set(cache_key, response)
    return response
