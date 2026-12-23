"""Backend check for the native shell CORS allow-list and error contracts.

Uses LLM_PROVIDER=demo (no network, no API key). Run from the repo root:
    python scripts/verify-api.py
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.environ["LLM_PROVIDER"] = "demo"
os.environ["WARMUP_LLM_PING"] = "false"
os.environ["FRONTEND_ORIGIN"] = "https://eloquentedith-web.onrender.com,capacitor://localhost,https://localhost"

sys.path.insert(0, str(ROOT))
try:
    from fastapi.testclient import TestClient
except Exception as exc:  # noqa: BLE001
    print("SKIP: fastapi.testclient/httpx unavailable:", exc)
    sys.exit(0)

import api  # noqa: E402

failures: list[str] = []


def check(condition: bool, label: str) -> None:
    if condition:
        print("PASS", label)
    else:
        failures.append(label)
        print("FAIL", label)


with TestClient(api.app) as client:
    res = client.get("/health?warm=1")
    body = res.json() if res.status_code == 200 else {}
    check(res.status_code == 200, "GET /health?warm=1 returns 200")
    check(body.get("status") == "ok" and body.get("engine") in {"cold", "warming", "ready"}, f"/health?warm=1 payload valid (engine={body.get('engine')})")

    for origin, label in (
        ("https://eloquentedith-web.onrender.com", "web origin"),
        ("https://localhost", "Android Capacitor origin"),
        ("capacitor://localhost", "iOS Capacitor origin"),
    ):
        pre = client.options(
            "/api/grammar",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        check(pre.status_code == 200 and pre.headers.get("access-control-allow-origin") == origin, f"CORS preflight allowed for {label}")
        post = client.post(
            "/api/grammar",
            headers={"Origin": origin, "Content-Type": "application/json"},
            json={"text": "She don't know where is the meeting room at", "level": "minimal"},
        )
        check(post.status_code == 200 and post.headers.get("access-control-allow-origin") == origin, f"CORS POST allowed for {label}")

    evil = client.options(
        "/api/grammar",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    check(evil.headers.get("access-control-allow-origin") != "https://evil.example", "unknown origin is not allowed (no wildcard)")

    bad_empty = client.post("/api/grammar", json={"text": "", "level": "minimal"})
    check(bad_empty.status_code == 422, "POST /api/grammar empty text -> 422")
    bad_mode = client.post("/api/generate", json={"mode": "bogus", "text": "hello"})
    check(bad_mode.status_code == 422, "POST /api/generate bad mode -> 422")

    grammar = client.post("/api/grammar", json={"text": "i didnt recieve the file yet, can u send it again", "level": "minimal"})
    gbody = grammar.json() if grammar.status_code == 200 else {}
    check(grammar.status_code == 200 and "changes" in gbody and "corrected" in gbody, "POST /api/grammar demo response shape valid")
    generate = client.post("/api/generate", json={"mode": "enhance", "text": "This is an ideal opportunity.", "style": "Natural C2"})
    check(generate.status_code == 200 and "main_text" in (generate.json() if generate.status_code == 200 else {}), "POST /api/generate demo response shape valid")

    limited = None
    for _ in range(21):
        limited = client.post("/api/warmup", headers={"Origin": "https://localhost"})
    check(limited is not None and limited.status_code == 429, "POST /api/warmup rate limit -> 429")
    if limited is not None:
        retry = limited.headers.get("retry-after")
        check(bool(retry) and retry.isdigit(), f"429 includes numeric Retry-After ({retry})")
        expose = limited.headers.get("access-control-expose-headers", "").lower()
        check("retry-after" in expose, f"429 exposes Retry-After via CORS ({expose})")

source = (ROOT / "api.py").read_text(encoding="utf-8")
check(not re.search(r"\bprint\s*\(|\blogging\.|\blogger\.", source), "api.py has no draft/request print or logging calls")
check('detail="The grammar engine is temporarily unavailable."' in source or "status_code=502" in source, "api.py maps upstream failure to 502")

print(f"\n{len(failures)} failed")
sys.exit(1 if failures else 0)
