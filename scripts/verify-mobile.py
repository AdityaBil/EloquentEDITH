"""Static verification for the Android/iOS native shell and the web build.

Run from the repo root after `cd frontend && npm run build && npx cap sync`:
    python scripts/verify-mobile.py
This does not replace a real Gradle/Xcode build; it catches broken XML/plists,
draft-persistence regressions, missing files, and web bundle budget problems.
"""
from __future__ import annotations

import gzip
import json
import plistlib
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FE = ROOT / "frontend"
errors: list[str] = []
checks: list[str] = []


def ok(msg: str) -> None:
    checks.append("PASS " + msg)


def fail(msg: str) -> None:
    errors.append("FAIL " + msg)


def parse_xml(path: Path) -> None:
    try:
        ET.parse(path)
    except Exception as exc:  # noqa: BLE001
        fail(f"XML parse {path.relative_to(ROOT)}: {exc}")


def parse_plist(path: Path) -> None:
    try:
        with path.open("rb") as fh:
            plistlib.load(fh)
    except Exception as exc:  # noqa: BLE001
        fail(f"plist parse {path.relative_to(ROOT)}: {exc}")


def strip_code(text: str) -> str:
    """Remove comments and string literals without breaking on https:// or \\(...)."""
    out: list[str] = []
    i = 0
    n = len(text)
    state = None  # None | "line" | "block" | "str" | "triple"
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state is None:
            if ch == "/" and nxt == "/":
                state = "line"
                i += 2
                continue
            if ch == "/" and nxt == "*":
                state = "block"
                i += 2
                continue
            if text.startswith('"""', i):
                state = "triple"
                i += 3
                continue
            if ch == '"':
                state = "str"
                i += 1
                continue
            out.append(ch)
            i += 1
        elif state == "line":
            if ch == "\n":
                state = None
                out.append("\n")
            i += 1
        elif state == "block":
            if ch == "*" and nxt == "/":
                state = None
                i += 2
            else:
                i += 1
        elif state == "triple":
            if text.startswith('"""', i):
                state = None
                i += 3
            else:
                i += 1
        elif state == "str":
            if ch == "\\":
                i += 2
            elif ch == '"':
                state = None
                i += 1
            else:
                i += 1
    return "".join(out)


def check_braces(path: Path) -> None:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    code = strip_code(raw)
    for opening, closing, label in (("{", "}", "braces"), ("(", ")", "parens")):
        if code.count(opening) != code.count(closing):
            fail(f"{label} unbalanced in {path.relative_to(ROOT)}: {code.count(opening)} vs {code.count(closing)}")
            return


# ------------------------------------------------------------------ native sources
android_src = FE / "android/app/src/main"
ios_app = FE / "ios/App"

required_android = [
    "java/com/adityab/eloquentedith/MainActivity.kt",
    "java/com/adityab/eloquentedith/orb/EdithOrbService.kt",
    "java/com/adityab/eloquentedith/orb/EdithPopoverView.kt",
    "java/com/adityab/eloquentedith/orb/EdithApiClient.kt",
    "java/com/adityab/eloquentedith/orb/EdithAccessibilityService.kt",
    "java/com/adityab/eloquentedith/orb/EdithOrbPlugin.kt",
    "java/com/adityab/eloquentedith/orb/EdithTileService.kt",
    "java/com/adityab/eloquentedith/orb/EdithProcessTextActivity.kt",
    "java/com/adityab/eloquentedith/orb/EdithShareActivity.kt",
    "java/com/adityab/eloquentedith/orb/OrbView.kt",
    "java/com/adityab/eloquentedith/orb/OrbConfig.kt",
    "java/com/adityab/eloquentedith/orb/PendingShareStore.kt",
    "assets/cefr_lexicon.json",
    "res/xml/edith_accessibility_config.xml",
    "res/xml/edith_data_extraction_rules.xml",
    "res/drawable/ic_stat_edith.xml",
    "res/drawable/ic_tile_orb.xml",
]
for rel in required_android:
    if not (android_src / rel).exists():
        fail(f"missing Android file {rel}")
if not any(e.startswith("missing Android") for e in errors):
    ok(f"{len(required_android)} required Android files exist")

required_ios = [
    "App/EdithCore/EdithTheme.swift",
    "App/EdithCore/EdithConfig.swift",
    "App/EdithCore/EdithAPIClient.swift",
    "App/EdithCore/EdithEphemeralBuffer.swift",
    "App/EdithCore/EdithCEFR.swift",
    "App/EdithCore/EdithOrbButton.swift",
    "App/EdithCore/cefr_lexicon.json",
    "App/EdithOrbPlugin.swift",
    "App/EdithBridgeViewController.swift",
    "App/EdithIntents.swift",
    "App/App.entitlements",
    "EdithKeyboard/KeyboardViewController.swift",
    "EdithKeyboard/Info.plist",
    "EdithKeyboard/EdithKeyboard.entitlements",
    "EdithShareExtension/ShareViewController.swift",
    "EdithShareExtension/Info.plist",
    "EdithShareExtension/EdithShareExtension.entitlements",
    "project.yml",
]
for rel in required_ios:
    if not (ios_app / rel).exists():
        fail(f"missing iOS file {rel}")
if not any(e.startswith("missing iOS") for e in errors):
    ok(f"{len(required_ios)} required iOS files exist")

# XML + plist validity
xml_files = list(android_src.rglob("*.xml")) + list(ios_app.glob("App/Base.lproj/*.storyboard"))
for path in xml_files:
    parse_xml(path)
ok(f"{len(xml_files)} Android XML / storyboard files parse")

plist_files = [
    ios_app / "App/Info.plist",
    ios_app / "App/App.entitlements",
    ios_app / "EdithKeyboard/Info.plist",
    ios_app / "EdithKeyboard/EdithKeyboard.entitlements",
    ios_app / "EdithShareExtension/Info.plist",
    ios_app / "EdithShareExtension/EdithShareExtension.entitlements",
]
for path in plist_files:
    parse_plist(path)
ok(f"{len(plist_files)} plists parse")

# Brace balance in Kotlin + Swift
native_code = list((android_src / "java").rglob("*.kt")) + list(ios_app.rglob("*.swift"))
for path in native_code:
    check_braces(path)
if not any(e.startswith("FAIL braces") or e.startswith("FAIL parens") for e in errors):
    ok(f"{len(native_code)} Kotlin/Swift files have balanced braces and parens")

# No logging of draft text / no debug logging in native code
log_re = re.compile(r"\b(Log\.[dviwe]|NSLog|os_log|print)\s*\(")
logging_hits = []
for path in native_code:
    for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if log_re.search(line):
            logging_hits.append(f"{path.relative_to(ROOT)}:{i}")
if logging_hits:
    fail("native logging calls found: " + ", ".join(logging_hits))
else:
    ok("no native logging calls (draft text cannot be logged)")

# Manifest declarations
manifest = ET.parse(android_src / "AndroidManifest.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
perms = {el.get(ns + "name") for el in manifest.findall("uses-permission")}
needed_perms = {
    "android.permission.INTERNET",
    "android.permission.SYSTEM_ALERT_WINDOW",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
    "android.permission.POST_NOTIFICATIONS",
}
if needed_perms - perms:
    fail(f"missing manifest permissions: {sorted(needed_perms - perms)}")
else:
    ok("Android manifest permissions present (no QUERY_ALL_PACKAGES)")
if "android.permission.QUERY_ALL_PACKAGES" in perms:
    fail("QUERY_ALL_PACKAGES must not be requested")

components = {el.get(ns + "name") for el in manifest.iter() if el.get(ns + "name")}
for comp in [
    ".orb.EdithProcessTextActivity",
    ".orb.EdithShareActivity",
    ".orb.EdithOrbService",
    ".orb.EdithAccessibilityService",
    ".orb.EdithTileService",
]:
    if comp not in components:
        fail(f"manifest missing component {comp}")
ok("Orb service, accessibility service, tile, process-text and share components declared")
app_el = manifest.find("application")
if app_el is not None and app_el.get(ns + "allowBackup") != "false":
    fail("android:allowBackup must be false")
else:
    ok("Android allowBackup=false")

# Settings-only persistence in native code
for path in native_code:
    raw = path.read_text(encoding="utf-8")
    if "SQLite" in raw or "Room" in raw or "FileOutputStream" in raw or "writeText(" in raw:
        fail(f"possible disk writer in {path.relative_to(ROOT)}")
ok("native code contains no SQLite/Room/file draft writers")

# CEFR JSON copies match
ladders = []
for rel in [
    FE / "android/app/src/main/assets/cefr_lexicon.json",
    ios_app / "App/EdithCore/cefr_lexicon.json",
    ios_app / "EdithShareExtension/cefr_lexicon.json",
]:
    data = json.loads(rel.read_text(encoding="utf-8"))
    ladders.append(data["ladders"])
if ladders[0] == ladders[1] == ladders[2] and len(ladders[0]) == 16 and sum(len(l["entries"]) for l in ladders[0]) == 96:
    ok("CEFR lexicon copies match (16 ladders, 96 words)")
else:
    fail("CEFR lexicon copies differ or have wrong counts")

# ------------------------------------------------------------------ web build
dist = FE / "dist"
index_html = (dist / "index.html").read_text(encoding="utf-8")
if 'rel="prefetch"' in index_html or "VITE_ANDROID_APK_URL" in index_html or ".apk" in index_html:
    fail("dist/index.html contains prefetch or APK reference")
else:
    ok("dist/index.html has no prefetch and no APK reference")
for lazy in ("nativeBridge-", "EdithOrb-", "MobileOrbSettings-"):
    if lazy in index_html:
        fail(f"lazy chunk {lazy} referenced from initial HTML")
    if not list((dist / "assets").glob(lazy + "*.js")):
        fail(f"missing lazy chunk {lazy}*.js")
ok("nativeBridge / EdithOrb / MobileOrbSettings are lazy chunks only")

index_js = list((dist / "assets").glob("index-*.js"))
if not index_js:
    fail("initial index-*.js missing")
else:
    raw = index_js[0].read_bytes()
    gz = gzip.compress(raw, compresslevel=9)
    if len(gz) >= 110 * 1024:
        fail(f"initial JS gzip too large: {len(gz)} bytes")
    else:
        ok(f"initial JS gzip = {len(gz)} bytes (< 110 kB)")
    body = raw.decode("utf-8", errors="ignore")
    if "EdithOrb" in body and "registerPlugin" in body:
        fail("native bridge code leaked into initial index chunk")
    else:
        ok("no Capacitor bridge code in initial index chunk")

for rel in ("manifest.webmanifest", "sw.js", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"):
    if not (dist / rel).exists():
        fail(f"missing dist/{rel}")
manifest_json = json.loads((dist / "manifest.webmanifest").read_text(encoding="utf-8"))
if len(manifest_json.get("shortcuts", [])) != 4:
    fail("manifest must keep 4 shortcuts")
else:
    ok("manifest.webmanifest keeps 4 shortcuts")
if {s["url"] for s in manifest_json["shortcuts"]} != {"/?mode=grammar", "/?mode=enhance", "/?mode=synonyms", "/?mode=polish"}:
    fail("manifest shortcut URLs changed")
sw_text = (dist / "sw.js").read_text(encoding="utf-8")
if "CACHE_APP_SHELL" in sw_text and "caches.open" in sw_text and 'self.addEventListener("install", () => {' in sw_text:
    ok("sw.js remains zero-precache pass-through until CACHE_APP_SHELL")
else:
    fail("sw.js pass-through behavior changed")

# Storage APIs in web source
storage_re = re.compile(r"\b(localStorage|sessionStorage|indexedDB)\b")
storage_hits = []
for path in (FE / "src").rglob("*"):
    if path.suffix not in {".js", ".jsx"}:
        continue
    for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if storage_re.search(line) and not line.strip().startswith("//"):
            storage_hits.append(f"{path.relative_to(ROOT)}:{i}: {line.strip()[:80]}")
if storage_hits:
    fail("storage API usage in web src: " + " | ".join(storage_hits))
else:
    ok("no localStorage / sessionStorage / indexedDB calls in frontend/src")

# Secrets must not be in native config
secret_re = re.compile(r"(gsk_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|LLM_API_KEY\s*=)")
for path in list((FE / "android").rglob("*")) + list((FE / "ios").rglob("*")):
    if path.is_file() and path.suffix in {".kt", ".swift", ".plist", ".json", ".xml", ".gradle", ".yml", ".properties"}:
        if path.stat().st_size > 600_000:
            continue
        if secret_re.search(path.read_text(encoding="utf-8", errors="ignore")):
            fail(f"possible secret in {path.relative_to(ROOT)}")
ok("no LLM provider keys in native sources")

# Render CORS config includes both native origins, never "*"
render = (ROOT / "render.yaml").read_text(encoding="utf-8")
if "capacitor://localhost" in render and "https://localhost" in render and 'value: "*"' not in render:
    ok("render.yaml FRONTEND_ORIGIN includes capacitor://localhost and https://localhost")
else:
    fail("render.yaml CORS allow-list missing native origins")

# ------------------------------------------------------------------ report
for line in checks:
    print(line)
for line in errors:
    print(line)
print(f"\n{len(checks)} passed, {len(errors)} failed")
sys.exit(1 if errors else 0)
