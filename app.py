"""
app.py
======

Streamlit user interface for the Elite C1/C2 English Writing Assistant.
Powered by external LLM APIs (Groq, OpenAI, OpenRouter, Custom).

Zero local GPU or heavy ML dependencies required.
"""

from __future__ import annotations

import difflib
import html
import os
import re
from collections import OrderedDict
import streamlit as st

import llm_client
from llm_client import (
    AuthenticationError,
    GenerationResult,
    LLMClient,
    LLMClientError,
    MissingAPIKeyError,
    ModelNotFoundError,
    NetworkTimeoutError,
    RateLimitError,
)
import prompts
from prompts import AVAILABLE_STYLES, DEFAULT_STYLE

# --------------------------------------------------------------------------- #
# Page Configuration
# --------------------------------------------------------------------------- #

st.set_page_config(
    page_title="C2 English Writing Assistant",
    page_icon="✍️",
    layout="centered",
    initial_sidebar_state="expanded",
)

# --------------------------------------------------------------------------- #
# Custom Styling (Modern, Clean, Responsive)
# --------------------------------------------------------------------------- #

CUSTOM_CSS = """
<style>
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap');

html, body, [class*="css"] {
    font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
}

.block-container {
    padding-top: 1.8rem;
    padding-bottom: 3.5rem;
    max-width: 860px;
}

.main-header {
    background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 50%, #db2777 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    font-size: 2.3rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    margin-bottom: 0.15rem;
}

.sub-header {
    font-size: 0.95rem;
    color: #818cf8;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    margin-bottom: 1.2rem;
}

.c2-card {
    background: rgba(99, 102, 241, 0.06);
    border: 1px solid rgba(99, 102, 241, 0.3);
    border-left: 5px solid #6366f1;
    border-radius: 12px;
    padding: 1.3rem 1.45rem;
    font-size: 1.15rem;
    line-height: 1.75;
    margin: 1rem 0;
    box-shadow: 0 4px 20px -2px rgba(99, 102, 241, 0.08);
}

.syn-card {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(128, 128, 128, 0.22);
    border-radius: 10px;
    padding: 1.1rem 1.25rem;
    margin-bottom: 0.85rem;
    transition: all 0.2s ease;
}

.syn-card:hover {
    border-color: rgba(99, 102, 241, 0.6);
    background: rgba(99, 102, 241, 0.04);
}

.syn-term {
    font-weight: 800;
    letter-spacing: 0.05em;
    font-size: 1.15rem;
    color: #6366f1;
    display: inline-block;
    margin-bottom: 0.3rem;
}

.syn-badge {
    background: rgba(99, 102, 241, 0.15);
    color: #818cf8;
    border-radius: 4px;
    padding: 0.15rem 0.45rem;
    font-size: 0.75rem;
    font-weight: 700;
    margin-left: 0.5rem;
    text-transform: uppercase;
}

.syn-example {
    background: rgba(128, 128, 128, 0.08);
    border-left: 3px solid rgba(99, 102, 241, 0.7);
    padding: 0.5rem 0.85rem;
    border-radius: 6px;
    font-style: italic;
    margin-top: 0.55rem;
    font-size: 0.96rem;
    line-height: 1.55;
}

.note-box {
    background: rgba(245, 158, 11, 0.07);
    border: 1px solid rgba(245, 158, 11, 0.3);
    border-left: 4px solid #f59e0b;
    border-radius: 10px;
    padding: 1rem 1.25rem;
    margin: 1rem 0;
    font-size: 0.95rem;
    line-height: 1.6;
}

.insight-box {
    background: rgba(16, 185, 129, 0.06);
    border: 1px solid rgba(16, 185, 129, 0.25);
    border-left: 4px solid #10b981;
    border-radius: 10px;
    padding: 1rem 1.25rem;
    margin: 1rem 0;
    font-size: 0.95rem;
    line-height: 1.6;
}

.stats-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    background: rgba(128, 128, 128, 0.1);
    border: 1px solid rgba(128, 128, 128, 0.2);
    border-radius: 20px;
    padding: 0.2rem 0.75rem;
    font-size: 0.8rem;
    font-weight: 500;
    margin-right: 0.5rem;
    margin-bottom: 0.5rem;
}

.chip-btn {
    font-size: 0.8rem !important;
    padding: 0.25rem 0.5rem !important;
}

.grammar-preview {
    background: rgba(15, 23, 42, 0.04);
    border: 1px solid rgba(128, 128, 128, 0.25);
    border-radius: 10px;
    padding: 1rem 1.15rem;
    font-size: 1.05rem;
    line-height: 1.75;
    margin: 0.75rem 0 1rem;
    white-space: pre-wrap;
    word-break: break-word;
}

.g-span {
    border-radius: 3px;
    padding: 0.04rem 0.15rem;
    text-decoration-line: underline;
    text-decoration-style: wavy;
    text-decoration-thickness: 1.6px;
    text-underline-offset: 4px;
}

.g-spelling {
    text-decoration-color: #e07a6b;
    background: rgba(224, 122, 107, 0.14);
}

.g-grammar, .g-punctuation {
    text-decoration-color: #f59e0b;
    background: rgba(245, 158, 11, 0.14);
}

.g-phrasing, .g-clarity {
    text-decoration-color: #10b981;
    background: rgba(16, 185, 129, 0.13);
}

.grammar-clean-banner {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.38);
    color: #10b981;
    border-radius: 999px;
    padding: 0.35rem 0.9rem;
    font-size: 0.92rem;
    font-weight: 700;
    margin: 0.5rem 0 0.75rem;
}

.grammar-issue {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(128, 128, 128, 0.24);
    border-left: 4px solid #f59e0b;
    border-radius: 8px;
    padding: 0.7rem 0.95rem;
    margin-bottom: 0.45rem;
}

.grammar-issue-spelling { border-left-color: #e07a6b; }
.grammar-issue-grammar, .grammar-issue-punctuation { border-left-color: #f59e0b; }
.grammar-issue-phrasing, .grammar-issue-clarity { border-left-color: #10b981; }

.g-pill {
    display: inline-block;
    border-radius: 4px;
    padding: 0.1rem 0.42rem;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    margin-right: 0.5rem;
}

.g-pill-spelling { background: rgba(224, 122, 107, 0.18); color: #e07a6b; }
.g-pill-grammar, .g-pill-punctuation { background: rgba(245, 158, 11, 0.18); color: #d97706; }
.g-pill-phrasing, .g-pill-clarity { background: rgba(16, 185, 129, 0.18); color: #10b981; }

.g-orig { text-decoration: line-through; color: #e07a6b; margin-right: 0.35rem; }
.g-repl { font-weight: 700; color: #10b981; margin-left: 0.35rem; }
.g-reason { font-size: 0.85rem; opacity: 0.78; margin-top: 0.25rem; }
.g-diff-removed { background: rgba(224, 122, 107, 0.18); color: #e07a6b; text-decoration: line-through; border-radius: 3px; padding: 0 2px; }
.g-diff-added { background: rgba(16, 185, 129, 0.18); color: #10b981; border-radius: 3px; padding: 0 2px; }
</style>
"""
st.markdown(CUSTOM_CSS, unsafe_allow_html=True)


# --------------------------------------------------------------------------- #
# Sidebar: Provider & Model Configuration
# --------------------------------------------------------------------------- #

with st.sidebar:
    st.markdown("### ⚡ LLM API Engine")

    # Provider Selection
    env_provider = llm_client.get_config_val("LLM_PROVIDER", "groq").lower()
    provider_options = ["Groq (Ultra Fast)", "OpenAI", "OpenRouter", "Custom Endpoint", "🧪 Offline Demo Mode"]
    provider_mapping = {
        "Groq (Ultra Fast)": "groq",
        "OpenAI": "openai",
        "OpenRouter": "openrouter",
        "Custom Endpoint": "custom",
        "🧪 Offline Demo Mode": "demo",
    }

    # Determine default provider index
    default_idx = 0
    if env_provider == "openai":
        default_idx = 1
    elif env_provider == "openrouter":
        default_idx = 2
    elif env_provider == "custom":
        default_idx = 3
    elif env_provider == "demo":
        default_idx = 4

    selected_provider_label = st.selectbox(
        "API Provider",
        options=provider_options,
        index=default_idx,
        help="Select the external LLM provider. Groq offers ultra-low latency inference with Llama 3 models."
    )
    provider_key = provider_mapping[selected_provider_label]

    # Model Selection / Input
    default_model = llm_client.get_config_val("LLM_MODEL", llm_client.DEFAULT_MODELS.get(provider_key, "qwen/qwen3.8-27b"))

    if provider_key == "groq":
        model_options = ["qwen/qwen3.8-27b", "groq/compound-mini", "groq/compound", "openai/gpt-oss-20b", "openai/gpt-oss-120b", "Custom Groq Model..."]
        model_idx = model_options.index(default_model) if (provider_key == env_provider and default_model in model_options) else 0
        model_choice = st.selectbox("Model", options=model_options, index=model_idx)
        if model_choice == "Custom Groq Model...":
            custom_default = default_model if (provider_key == env_provider and default_model not in model_options) else "qwen/qwen3.8-27b"
            active_model = st.text_input("Custom Model ID", value=custom_default)
        else:
            active_model = model_choice
    elif provider_key == "openai":
        model_options = ["gpt-4o-mini", "gpt-4o", "Custom OpenAI Model..."]
        model_idx = model_options.index(default_model) if (provider_key == env_provider and default_model in model_options) else 0
        model_choice = st.selectbox("Model", options=model_options, index=model_idx)
        if model_choice == "Custom OpenAI Model...":
            custom_default = default_model if (provider_key == env_provider and default_model not in model_options) else "gpt-4o-mini"
            active_model = st.text_input("Custom Model ID", value=custom_default)
        else:
            active_model = model_choice
    elif provider_key == "openrouter":
        active_model = st.text_input("OpenRouter Model", value=llm_client.get_config_val("LLM_MODEL", "meta-llama/llama-3.3-70b-instruct"))
    elif provider_key == "demo":
        active_model = "c2-demo-engine"
        st.caption("🧪 Demo engine returns realistic C2 samples instantly.")
    else:
        active_model = st.text_input("Custom Model ID", value=default_model)

    # Custom Base URL (if applicable)
    custom_base_url = None
    if provider_key == "custom":
        custom_base_url = st.text_input(
            "API Base URL",
            value=llm_client.get_config_val("LLM_BASE_URL", "http://localhost:11434/v1"),
            help="E.g., http://localhost:11434/v1 for Ollama, https://api.together.xyz/v1, etc."
        )

    # API Key Handling (Keep server secrets strictly server-side; never pre-fill into browser widget state)
    provider_secret_keys = {
        "groq": "GROQ_API_KEY",
        "openai": "OPENAI_API_KEY",
        "openrouter": "OPENROUTER_API_KEY",
    }
    server_api_key = ""
    if provider_key in provider_secret_keys:
        server_api_key = llm_client.get_config_val(provider_secret_keys[provider_key], "")
    if not server_api_key and (provider_key == env_provider or not env_provider):
        server_api_key = llm_client.get_config_val("LLM_API_KEY", "")

    if provider_key != "demo":
        api_key_override = st.text_input(
            f"{provider_key.upper()} API Key",
            value="",
            type="password",
            placeholder="Using configured server secret..." if server_api_key else "Paste API key...",
            help="Leave blank to use the configured server secret, or paste your own key to override it for this session.",
        )
        effective_api_key = api_key_override.strip() or server_api_key
        if server_api_key and not api_key_override.strip():
            st.caption("🔐 Server API key configured.")
    else:
        effective_api_key = "demo-mode"

    # Test Connection Button
    col_conn1, col_conn2 = st.columns([1, 1])
    with col_conn1:
        if st.button("🔌 Test API", use_container_width=True):
            if not effective_api_key:
                st.sidebar.error("Please provide an API key.")
            else:
                test_client = LLMClient(
                    provider=provider_key,
                    api_key=effective_api_key,
                    model=active_model,
                    base_url=custom_base_url,
                    timeout=10.0,
                )
                with st.spinner("Testing..."):
                    ok, msg = test_client.test_connection()
                if ok:
                    st.sidebar.success(msg)
                else:
                    st.sidebar.error(f"Failed: {msg}")

    with col_conn2:
        if st.button("🔄 Reset", use_container_width=True):
            st.session_state.clear()
            st.rerun()

    st.divider()

    # Generation Parameters
    st.markdown("### 🎛️ Hyperparameters")
    temperature = st.slider(
        "Temperature",
        min_value=0.0,
        max_value=1.5,
        value=float(llm_client.get_config_val("LLM_TEMPERATURE", "0.7")),
        step=0.05,
        help="Lower values yield more focused, deterministic phrasing; higher values encourage creative flair."
    )
    max_tokens = st.slider(
        "Max Output Tokens",
        min_value=128,
        max_value=2048,
        value=int(llm_client.get_config_val("LLM_MAX_TOKENS", "768")),
        step=64,
        help="Maximum length of the generated response."
    )

    st.divider()
    st.markdown(
        """
        <div style='font-size: 0.8rem; opacity: 0.7; line-height: 1.4;'>
        <b>🔒 Lightweight Architecture</b><br>
        • Zero local GPU requirement<br>
        • Inference via high-speed API<br>
        • Context-aware C1/C2 mastery
        </div>
        """,
        unsafe_allow_html=True,
    )


# --------------------------------------------------------------------------- #
# Header
# --------------------------------------------------------------------------- #

st.markdown('<div class="main-header">✍️ C2 English Writing Assistant</div>', unsafe_allow_html=True)
st.markdown('<div class="sub-header">Precision • Elegance • Nuance • Vocabulary</div>', unsafe_allow_html=True)

# Check API Key Readiness
if not effective_api_key:
    st.info(
        "👋 **Welcome!** To get started, provide your API key in the sidebar or configure Streamlit Secrets / `.env`.\n\n"
        "💡 *Tip: Groq offers free, ultra-fast API keys at [console.groq.com](https://console.groq.com/keys).*"
    )


# --------------------------------------------------------------------------- #
# Generation Execution Helper
# --------------------------------------------------------------------------- #

def execute_llm_request(messages: list) -> GenerationResult | None:
    """Execute LLM request with structured error handling and visual feedback."""
    if not effective_api_key:
        st.error("⚠️ **Missing API Key**: Please enter your API key in the sidebar or configure Secrets / `.env`.")
        return None

    client = LLMClient(
        provider=provider_key,
        api_key=effective_api_key,
        model=active_model,
        base_url=custom_base_url,
    )

    try:
        with st.spinner("Generating with C2 precision…"):
            result = client.generate(
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )
            return result

    except MissingAPIKeyError as exc:
        st.error(f"🔑 **Missing API Key**: {exc}")
    except AuthenticationError as exc:
        st.error(f"🚫 **Authentication Error**: {exc}")
    except RateLimitError as exc:
        st.warning(f"⏳ **Rate Limit Hit**: {exc}")
    except ModelNotFoundError as exc:
        st.error(f"🔍 **Model Not Found**: {exc}")
    except NetworkTimeoutError as exc:
        st.error(f"⏱️ **Timeout**: {exc}")
    except LLMClientError as exc:
        st.error(f"❌ **API Failure**: {exc}")
    except Exception as exc:  # noqa: BLE001
        st.error(f"Unexpected error occurred: {type(exc).__name__}: {exc}")

    return None


# --------------------------------------------------------------------------- #
# Quick Grammar Helpers (Streamlit UI)
# --------------------------------------------------------------------------- #

_GRAMMAR_MAX_CHARS = 2000
_GRAMMAR_CACHE_MAX = 50
_NON_PROSE_STRIP_RE = re.compile(r"(https?://\S+|www\.\S+|`[^`]*`|@[\w.-]+|#[\w-]+)")
_UNICODE_LETTER_RE = re.compile(r"[^\W\d_]", re.UNICODE)
_WORD_CHAR_RE = re.compile(r"[A-Za-z0-9_]")
_GRAMMAR_LEVEL_LABELS = {
    "minimal": "Minimal — errors only",
    "smooth": "Smooth — natural flow",
    "polite": "Polite — friendly tone",
}


def _is_non_prose_input(text: str) -> bool:
    stripped = _NON_PROSE_STRIP_RE.sub("", text)
    return _UNICODE_LETTER_RE.search(stripped) is None


def _is_word_boundary(text: str, start: int, end: int) -> bool:
    needs_left = start > 0 and bool(_WORD_CHAR_RE.match(text[start]))
    needs_right = end < len(text) and bool(_WORD_CHAR_RE.match(text[end - 1]))
    left_ok = not needs_left or not _WORD_CHAR_RE.match(text[start - 1])
    right_ok = not needs_right or not _WORD_CHAR_RE.match(text[end])
    return left_ok and right_ok


def _overlaps_claimed(start: int, end: int, claimed: list[tuple[int, int]]) -> bool:
    return any(start < c_end and end > c_start for c_start, c_end in claimed)


def _find_occurrence(
    text: str,
    needle: str,
    from_index: int,
    claimed: list[tuple[int, int]],
    require_boundary: bool,
) -> int:
    if not needle:
        return -1
    pos = max(0, from_index)
    limit = len(text) - len(needle)
    while pos <= limit:
        idx = text.find(needle, pos)
        if idx == -1:
            return -1
        end = idx + len(needle)
        if not _overlaps_claimed(idx, end, claimed) and (
            not require_boundary or _is_word_boundary(text, idx, end)
        ):
            return idx
        pos = idx + 1
    return -1


def _locate_span(
    text: str,
    needle: str,
    cursor: int,
    claimed: list[tuple[int, int]],
) -> int:
    for start_pos, require_boundary in (
        (cursor, True),
        (0, True),
        (cursor, False),
        (0, False),
    ):
        found = _find_occurrence(text, needle, start_pos, claimed, require_boundary)
        if found != -1:
            return found
    return -1


def _grammar_change_key(change: prompts.GrammarChange, occurrence: int = 0) -> str:
    return f"{occurrence}::{change.original}::{change.replacement}"


def _tag_grammar_changes(changes: list[prompts.GrammarChange]) -> list[dict]:
    counts: dict[str, int] = {}
    tagged: list[dict] = []
    for ch in changes:
        pair = f"{ch.original}::{ch.replacement}"
        occ = counts.get(pair, 0)
        counts[pair] = occ + 1
        tagged.append({"key": _grammar_change_key(ch, occ), "change": ch})
    return tagged


def _build_grammar_annotation(
    original_text: str,
    tagged_changes: list[dict],
    ignored_keys: set[str],
) -> tuple[str, list[dict]]:
    """Build safe HTML-escaped inline annotations and ordered active issue list."""
    claimed: list[tuple[int, int]] = []
    active_spans: list[tuple[int, int, dict]] = []
    active_items: list[dict] = []
    cursor = 0

    for idx, entry in enumerate(tagged_changes):
        ch: prompts.GrammarChange = entry["change"]
        key: str = entry["key"]
        if not ch.original:
            continue
        start = _locate_span(original_text, ch.original, cursor, claimed)
        if start != -1:
            end = start + len(ch.original)
            claimed.append((start, end))
            if start >= cursor:
                cursor = end
            if key not in ignored_keys:
                active_spans.append((start, end, entry))
                active_items.append({"idx": idx, "key": key, "change": ch, "start": start, "end": end})
        elif key not in ignored_keys:
            active_items.append({"idx": idx, "key": key, "change": ch, "start": None, "end": None})

    active_spans.sort(key=lambda item: item[0])
    parts: list[str] = []
    pos = 0
    for start, end, entry in active_spans:
        if start > pos:
            parts.append(html.escape(original_text[pos:start]))
        cat = entry["change"].category
        if cat not in prompts.VALID_GRAMMAR_CATEGORIES:
            cat = "grammar"
        reason_attr = html.escape(entry["change"].reason or "Suggested fix", quote=True)
        parts.append(
            f'<span class="g-span g-{cat}" title="{reason_attr}">'
            f"{html.escape(original_text[start:end])}</span>"
        )
        pos = end
    if pos < len(original_text):
        parts.append(html.escape(original_text[pos:]))
    return "".join(parts), active_items


def _apply_single_grammar_change(
    text: str,
    change: prompts.GrammarChange,
    start_hint: int | None = None,
    end_hint: int | None = None,
) -> str:
    if not change.original:
        return text
    if (
        start_hint is not None
        and end_hint is not None
        and 0 <= start_hint <= end_hint <= len(text)
        and text[start_hint:end_hint] == change.original
    ):
        return text[:start_hint] + change.replacement + text[end_hint:]
    idx = _find_occurrence(text, change.original, 0, [], True)
    if idx == -1:
        idx = text.find(change.original)
    if idx == -1:
        return text
    return text[:idx] + change.replacement + text[idx + len(change.original) :]


def _render_fallback_diff_html(original_text: str, corrected_text: str) -> str:
    a = re.findall(r"\S+|\s+", original_text)
    b = re.findall(r"\S+|\s+", corrected_text)
    matcher = difflib.SequenceMatcher(a=a, b=b)
    parts: list[str] = []
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            parts.append(html.escape("".join(a[i1:i2])))
        elif tag == "delete":
            parts.append(f'<span class="g-diff-removed">{html.escape("".join(a[i1:i2]))}</span>')
        elif tag == "insert":
            parts.append(f'<span class="g-diff-added">{html.escape("".join(b[j1:j2]))}</span>')
        elif tag == "replace":
            parts.append(f'<span class="g-diff-removed">{html.escape("".join(a[i1:i2]))}</span>')
            parts.append(f'<span class="g-diff-added">{html.escape("".join(b[j1:j2]))}</span>')
    return "".join(parts)


def execute_grammar_request(text: str, level: str) -> dict | None:
    """Run a fast, low-temperature JSON grammar check with ephemeral session caching."""
    normalized = text.strip()
    if not normalized:
        return None

    env_grammar_model = (
        os.getenv("GRAMMAR_LLM_MODEL", "").strip()
        if provider_key == env_provider
        else ""
    )
    grammar_model = env_grammar_model or active_model

    if _is_non_prose_input(normalized):
        return {
            "original": normalized,
            "corrected": normalized,
            "is_clean": True,
            "tagged_changes": [],
            "level": level,
            "provider": provider_key,
            "model": "c2-demo-engine" if provider_key == "demo" else grammar_model,
            "latency_seconds": 0.0,
            "cached": False,
        }

    cache: OrderedDict = st.session_state.setdefault("grammar_cache", OrderedDict())
    cache_key = (provider_key, grammar_model, level, normalized)
    if cache_key in cache:
        cache.move_to_end(cache_key)
        hit = dict(cache[cache_key])
        hit["cached"] = True
        hit["latency_seconds"] = 0.0
        return hit

    if not effective_api_key:
        st.error("⚠️ **Missing API Key**: Please enter your API key in the sidebar or configure Secrets / `.env`.")
        return None

    client = LLMClient(
        provider=provider_key,
        api_key=effective_api_key,
        model=grammar_model,
        base_url=custom_base_url,
        timeout=12.0,
        max_retries=1,
    )
    messages = prompts.build_grammar_prompt(normalized, level=level)
    tight_max_tokens = min(512, max(128, int(len(normalized) * 0.6) + 128))

    try:
        with st.spinner("Checking spelling & grammar…"):
            res = client.generate(
                messages=messages,
                temperature=0.0,
                max_tokens=tight_max_tokens,
                response_format={"type": "json_object"},
                demo_hint="grammar",
            )
    except MissingAPIKeyError as exc:
        st.error(f"🔑 **Missing API Key**: {exc}")
        return None
    except AuthenticationError as exc:
        st.error(f"🚫 **Authentication Error**: {exc}")
        return None
    except RateLimitError as exc:
        st.warning(f"⏳ **Rate Limit Hit**: {exc}")
        return None
    except ModelNotFoundError as exc:
        st.error(f"🔍 **Model Not Found**: {exc}")
        return None
    except NetworkTimeoutError as exc:
        st.error(f"⏱️ **Timeout**: {exc}")
        return None
    except LLMClientError as exc:
        st.error(f"❌ **API Failure**: {exc}")
        return None
    except Exception as exc:  # noqa: BLE001
        st.error(f"Unexpected error occurred: {type(exc).__name__}: {exc}")
        return None

    parsed = prompts.parse_grammar_response(res.text, normalized)
    payload = {
        "original": normalized,
        "corrected": parsed.corrected,
        "is_clean": parsed.is_clean,
        "tagged_changes": _tag_grammar_changes(parsed.changes),
        "level": level,
        "provider": res.provider,
        "model": res.model,
        "latency_seconds": res.latency_seconds,
        "cached": False,
    }
    cache[cache_key] = payload
    cache.move_to_end(cache_key)
    while len(cache) > _GRAMMAR_CACHE_MAX:
        cache.popitem(last=False)
    return dict(payload)


def _apply_one_grammar_callback(item_idx: int, start_hint: int | None, end_hint: int | None) -> None:
    payload = st.session_state.get("grammar_result")
    current_text = st.session_state.get("grammar_text_area", "")
    if not payload:
        return
    tagged = payload.get("tagged_changes", [])
    if not (0 <= item_idx < len(tagged)):
        return
    change = tagged[item_idx]["change"]
    updated_text = _apply_single_grammar_change(current_text, change, start_hint, end_hint)
    if updated_text == current_text:
        return
    remaining = [entry for idx, entry in enumerate(tagged) if idx != item_idx]
    updated_trimmed = updated_text.strip()
    next_payload = dict(payload)
    next_payload["original"] = updated_trimmed
    next_payload["tagged_changes"] = remaining
    next_payload["is_clean"] = len(remaining) == 0
    if not remaining:
        next_payload["corrected"] = updated_trimmed
    st.session_state["grammar_text_area"] = updated_text
    st.session_state["grammar_result"] = next_payload


def _accept_all_grammar_callback(target_text: str) -> None:
    payload = st.session_state.get("grammar_result")
    if not payload:
        return
    trimmed = target_text.strip()
    next_payload = dict(payload)
    next_payload["original"] = trimmed
    next_payload["corrected"] = trimmed
    next_payload["tagged_changes"] = []
    next_payload["is_clean"] = True
    st.session_state["grammar_text_area"] = target_text
    st.session_state["grammar_result"] = next_payload
    st.session_state["grammar_ignored_keys"] = set()


def _ignore_grammar_callback(key: str) -> None:
    ignored = set(st.session_state.get("grammar_ignored_keys", set()))
    ignored.add(key)
    st.session_state["grammar_ignored_keys"] = ignored


def _restore_ignored_callback() -> None:
    st.session_state["grammar_ignored_keys"] = set()


def _clear_grammar_callback() -> None:
    st.session_state["grammar_text_area"] = ""
    st.session_state["grammar_result"] = None
    st.session_state["grammar_ignored_keys"] = set()


def _set_grammar_sample_callback(sample_text: str) -> None:
    st.session_state["grammar_text_area"] = sample_text
    st.session_state["grammar_ignored_keys"] = set()
    st.session_state["grammar_pending_check"] = True


def _handoff_grammar_callback(target_mode: str, handoff_text: str) -> None:
    if target_mode == "enhance":
        st.session_state["enhance_text_area"] = handoff_text
        st.session_state["enhance_result"] = None
        st.toast("Sent to Enhance Phrase tab.")
    else:
        st.session_state["polish_text_area"] = handoff_text
        st.session_state["polish_result"] = None
        st.toast("Sent to Polish Voice tab.")


# --------------------------------------------------------------------------- #
# Mode Tabs
# --------------------------------------------------------------------------- #

tab_enhance, tab_synonyms, tab_polish, tab_grammar, tab_about = st.tabs([
    "✨ Enhance Phrase",
    "📚 C2 Synonyms",
    "🖋️ Polish Voice",
    "✅ Quick Grammar",
    "ℹ️ Architecture & Guide",
])


# =========================================================================== #
# TAB 1: ENHANCE PHRASE
# =========================================================================== #

with tab_enhance:
    st.markdown("#### Elevate phrases and sentences into sophisticated C1/C2 English")
    st.caption("Rewrites ordinary prose for precision, elegance, and natural educated native register.")

    # Style selector & Sample Prompts
    col_style, col_chips = st.columns([1, 2])
    with col_style:
        selected_style_enh = st.selectbox(
            "Style Register",
            options=AVAILABLE_STYLES,
            index=0,
            key="enhance_style_select",
        )

    with col_chips:
        st.markdown("<div style='font-size: 0.8rem; font-weight: 600; opacity: 0.8; margin-bottom: 0.2rem;'>💡 Sample Prompts:</div>", unsafe_allow_html=True)
        c1, c2, c3 = st.columns(3)
        if c1.button("Opportunity", key="enh_chip1", use_container_width=True):
            st.session_state["enhance_text_area"] = "This is an ideal opportunity."
            st.rerun()
        if c2.button("Complexity", key="enh_chip2", use_container_width=True):
            st.session_state["enhance_text_area"] = "I don't understand this problem."
            st.rerun()
        if c3.button("Strategy Pivot", key="enh_chip3", use_container_width=True):
            st.session_state["enhance_text_area"] = "We need to change how we work because the old way is too slow and hard to maintain."
            st.rerun()

    enhance_input = st.text_area(
        "Enter sentence or passage:",
        height=120,
        placeholder="E.g., This is an ideal opportunity.",
        key="enhance_text_area",
    )

    # Input Metrics
    char_count = len(enhance_input)
    word_count = len(enhance_input.split()) if enhance_input.strip() else 0
    st.markdown(
        f"<div style='font-size: 0.75rem; opacity: 0.65; margin-top: -0.5rem; margin-bottom: 0.8rem;'>"
        f"Words: {word_count} | Characters: {char_count}</div>",
        unsafe_allow_html=True,
    )

    col_btn1, col_btn2, _ = st.columns([1.2, 1, 2])
    with col_btn1:
        generate_enh = st.button("✨ Enhance to C2", type="primary", use_container_width=True, key="btn_enhance")
    with col_btn2:
        if st.button("🗑️ Clear", use_container_width=True, key="btn_enh_clear"):
            st.session_state["enhance_text_area"] = ""
            st.session_state["enhance_result"] = None
            st.rerun()

    if generate_enh:
        if not enhance_input.strip():
            st.warning("Please enter some text to enhance.")
        else:
            messages = prompts.build_enhance_prompt(enhance_input, style=selected_style_enh)
            res = execute_llm_request(messages)
            if res:
                st.session_state["enhance_result"] = res

    # Display Result
    if st.session_state.get("enhance_result"):
        res: GenerationResult = st.session_state["enhance_result"]
        parsed = prompts.parse_enhance_or_polish_response(res.text, mode="enhance")

        st.markdown("---")
        st.markdown("### 🎯 C2 Elevated Version")
        st.markdown(f'<div class="c2-card">{parsed.main_text}</div>', unsafe_allow_html=True)

        # Quick Copy Box
        st.code(parsed.main_text, language=None)

        # Lexical Insights
        if parsed.notes:
            st.markdown(
                f'<div class="insight-box"><b>🔍 Lexical & Syntactic Upgrades</b><br>{parsed.notes}</div>',
                unsafe_allow_html=True,
            )

        # Metadata Badge
        st.markdown(
            f'<div class="stats-pill">⚡ {res.latency_seconds:.2f}s</div>'
            f'<div class="stats-pill">🤖 {res.provider.upper()} / {res.model}</div>'
            f'<div class="stats-pill">🎨 {selected_style_enh}</div>',
            unsafe_allow_html=True,
        )


# =========================================================================== #
# TAB 2: C2 SYNONYMS
# =========================================================================== #

with tab_synonyms:
    st.markdown("#### Discover nuanced C1/C2 alternatives with contextual precision")
    st.caption("Synonyms are context-dependent. Learn exact register, subtle connotation, and why words are not interchangeable.")

    col_syn_style, col_syn_chips = st.columns([1, 2])
    with col_syn_style:
        selected_style_syn = st.selectbox(
            "Target Style Context",
            options=AVAILABLE_STYLES,
            index=0,
            key="syn_style_select",
        )

    with col_syn_chips:
        st.markdown("<div style='font-size: 0.8rem; font-weight: 600; opacity: 0.8; margin-bottom: 0.2rem;'>💡 Sample Words:</div>", unsafe_allow_html=True)
        w1, w2, w3, w4 = st.columns(4)
        if w1.button("ideal", key="syn_chip1", use_container_width=True):
            st.session_state["syn_text_input"] = "ideal"
            st.rerun()
        if w2.button("unreachable", key="syn_chip2", use_container_width=True):
            st.session_state["syn_text_input"] = "unreachable"
            st.rerun()
        if w3.button("important", key="syn_chip3", use_container_width=True):
            st.session_state["syn_text_input"] = "important"
            st.rerun()
        if w4.button("ephemeral", key="syn_chip4", use_container_width=True):
            st.session_state["syn_text_input"] = "ephemeral"
            st.rerun()

    syn_word = st.text_input(
        "Enter a word or short phrase:",
        placeholder="E.g., ideal, unreachable, clear, difficult",
        key="syn_text_input",
    )

    col_syn_btn1, col_syn_btn2, _ = st.columns([1.2, 1, 2])
    with col_syn_btn1:
        generate_syn = st.button("📚 Find C2 Synonyms", type="primary", use_container_width=True, key="btn_syn")
    with col_syn_btn2:
        if st.button("🗑️ Clear", use_container_width=True, key="btn_syn_clear"):
            st.session_state["syn_text_input"] = ""
            st.session_state["syn_result"] = None
            st.rerun()

    if generate_syn:
        if not syn_word.strip():
            st.warning("Please enter a word to look up.")
        else:
            messages = prompts.build_synonyms_prompt(syn_word, style=selected_style_syn, n=6)
            res = execute_llm_request(messages)
            if res:
                st.session_state["syn_result"] = res

    # Display Synonyms Result
    if st.session_state.get("syn_result"):
        res: GenerationResult = st.session_state["syn_result"]
        parsed_syn = prompts.parse_synonyms_response(res.text)

        st.markdown("---")
        st.markdown(f"### 📚 C2 Alternatives for *'{syn_word}'*")

        if parsed_syn.items:
            for idx, item in enumerate(parsed_syn.items, 1):
                st.markdown(
                    f"""
                    <div class="syn-card">
                        <div>
                            <span class="syn-term">{idx}. {item.term}</span>
                            <span class="syn-badge">C2 Level</span>
                        </div>
                        <div style="font-size: 0.96rem; margin-top: 0.35rem;">
                            <b>Nuance & Context:</b> {item.nuance}
                        </div>
                        <div class="syn-example">
                            <b>Example:</b> "{item.example}"
                        </div>
                    </div>
                    """,
                    unsafe_allow_html=True,
                )
        else:
            # Fallback raw markdown display if custom parsing was partial
            st.markdown(res.text)

        # Interchangeability Note Box
        if parsed_syn.note:
            st.markdown(
                f'<div class="note-box"><b>⚠️ Contextual Interchangeability Note</b><br>{parsed_syn.note}</div>',
                unsafe_allow_html=True,
            )

        # Performance badge
        st.markdown(
            f'<div class="stats-pill">⚡ {res.latency_seconds:.2f}s</div>'
            f'<div class="stats-pill">🤖 {res.provider.upper()} / {res.model}</div>',
            unsafe_allow_html=True,
        )


# =========================================================================== #
# TAB 3: POLISH (Preserve Voice)
# =========================================================================== #

with tab_polish:
    st.markdown("#### Polish and refine while strictly preserving your authentic voice")
    st.caption("Eliminates awkward phrasing, sharpens rhythm, and heightens elegance without changing who you sound like.")

    col_pol_style, col_pol_chips = st.columns([1, 2])
    with col_pol_style:
        selected_style_pol = st.selectbox(
            "Style Nuance",
            options=AVAILABLE_STYLES,
            index=0,
            key="polish_style_select",
        )

    with col_pol_chips:
        st.markdown("<div style='font-size: 0.8rem; font-weight: 600; opacity: 0.8; margin-bottom: 0.2rem;'>💡 Sample Drafts:</div>", unsafe_allow_html=True)
        p1, p2 = st.columns(2)
        if p1.button("Boredom Philosophy", key="pol_chip1", use_container_width=True):
            st.session_state["polish_text_area"] = "Even though I disagree with this philosophy, studying it taught me how to embrace boredom."
            st.rerun()
        if p2.button("Project Reflections", key="pol_chip2", use_container_width=True):
            st.session_state["polish_text_area"] = "I realized that making software is not just about writing code, but about knowing why we make it."
            st.rerun()

    polish_input = st.text_area(
        "Enter your draft prose:",
        height=130,
        placeholder="Paste your paragraph or essay excerpt here...",
        key="polish_text_area",
    )

    col_pol_btn1, col_pol_btn2, _ = st.columns([1.2, 1, 2])
    with col_pol_btn1:
        generate_pol = st.button("🖋️ Polish Prose", type="primary", use_container_width=True, key="btn_polish")
    with col_pol_btn2:
        if st.button("🗑️ Clear", use_container_width=True, key="btn_pol_clear"):
            st.session_state["polish_text_area"] = ""
            st.session_state["polish_result"] = None
            st.rerun()

    if generate_pol:
        if not polish_input.strip():
            st.warning("Please enter text to polish.")
        else:
            messages = prompts.build_polish_prompt(polish_input, style=selected_style_pol)
            res = execute_llm_request(messages)
            if res:
                st.session_state["polish_result"] = res

    # Display Polish Result
    if st.session_state.get("polish_result"):
        res: GenerationResult = st.session_state["polish_result"]
        parsed_pol = prompts.parse_enhance_or_polish_response(res.text, mode="polish")

        st.markdown("---")
        st.markdown("### 🖋️ Polished Version (Authentic Voice Preserved)")
        st.markdown(f'<div class="c2-card">{parsed_pol.main_text}</div>', unsafe_allow_html=True)

        st.code(parsed_pol.main_text, language=None)

        if parsed_pol.notes:
            st.markdown(
                f'<div class="insight-box"><b>✨ Refinement Highlights</b><br>{parsed_pol.notes}</div>',
                unsafe_allow_html=True,
            )

        st.markdown(
            f'<div class="stats-pill">⚡ {res.latency_seconds:.2f}s</div>'
            f'<div class="stats-pill">🤖 {res.provider.upper()} / {res.model}</div>'
            f'<div class="stats-pill">🎨 {selected_style_pol}</div>',
            unsafe_allow_html=True,
        )


# =========================================================================== #
# TAB 4: QUICK GRAMMAR (Conversational & Voice-Preserving)
# =========================================================================== #

with tab_grammar:
    st.markdown("#### Catch typos, grammar slips, and punctuation without losing your casual voice")
    st.caption("Built for Slack, DMs, email, and live chat — minimal fixes, never literary C2 bloat.")

    col_g_level, col_g_chips = st.columns([1.05, 1.95])
    with col_g_level:
        grammar_level = st.selectbox(
            "Fix Level",
            options=prompts.GRAMMAR_LEVELS,
            index=0,
            format_func=lambda lvl: _GRAMMAR_LEVEL_LABELS.get(lvl, lvl.title()),
            key="grammar_level_select",
        )

    with col_g_chips:
        st.markdown(
            "<div style='font-size: 0.8rem; font-weight: 600; opacity: 0.8; margin-bottom: 0.2rem;'>💡 Sample Messages:</div>",
            unsafe_allow_html=True,
        )
        gc1, gc2, gc3 = st.columns(3)
        gc1.button(
            "Typo & casual",
            key="gram_chip1",
            use_container_width=True,
            on_click=_set_grammar_sample_callback,
            args=("i didnt recieve the file yet, can u send it again",),
        )
        gc2.button(
            "Word order",
            key="gram_chip2",
            use_container_width=True,
            on_click=_set_grammar_sample_callback,
            args=("She don't know where is the meeting room at",),
        )
        gc3.button(
            "Already clean",
            key="gram_chip3",
            use_container_width=True,
            on_click=_set_grammar_sample_callback,
            args=("Thanks for the help, I really appreciate it!",),
        )

    grammar_input = st.text_area(
        "Paste or type a message:",
        height=120,
        max_chars=_GRAMMAR_MAX_CHARS,
        placeholder="E.g., i didnt recieve the file yet, can u send it again",
        key="grammar_text_area",
    )

    st.markdown(
        f"<div style='font-size: 0.75rem; opacity: 0.65; margin-top: -0.5rem; margin-bottom: 0.7rem;'>"
        f"Characters: {len(grammar_input):,} / {_GRAMMAR_MAX_CHARS:,}</div>",
        unsafe_allow_html=True,
    )

    col_gb1, col_gb2, _ = st.columns([1.2, 1, 2])
    with col_gb1:
        check_grammar_clicked = st.button(
            "✅ Check Grammar",
            type="primary",
            use_container_width=True,
            key="btn_check_grammar",
        )
    with col_gb2:
        st.button(
            "🗑️ Clear",
            use_container_width=True,
            key="btn_grammar_clear",
            on_click=_clear_grammar_callback,
        )

    pending_sample_check = st.session_state.pop("grammar_pending_check", False)
    if check_grammar_clicked or pending_sample_check:
        if not grammar_input.strip():
            st.warning("Please enter a message to check.")
        else:
            st.session_state["grammar_ignored_keys"] = set()
            g_res = execute_grammar_request(grammar_input, grammar_level)
            if g_res is not None:
                st.session_state["grammar_result"] = g_res

    grammar_result = st.session_state.get("grammar_result")
    if grammar_result:
        st.markdown("---")
        trimmed_current = grammar_input.strip()
        is_stale = bool(trimmed_current) and grammar_result["original"] != trimmed_current
        if is_stale:
            st.caption("Message edited — click **Check Grammar** to refresh fixes.")

        tagged_changes = grammar_result.get("tagged_changes", [])
        ignored_keys: set[str] = set(st.session_state.get("grammar_ignored_keys", set()))
        has_changes = len(tagged_changes) > 0
        ignored_count = sum(1 for entry in tagged_changes if entry["key"] in ignored_keys)

        annotated_html, active_items = _build_grammar_annotation(
            grammar_result["original"],
            tagged_changes,
            ignored_keys,
        )
        show_fallback_diff = (
            not has_changes
            and not grammar_result["is_clean"]
            and grammar_result["corrected"] != grammar_result["original"]
        )
        all_dismissed = has_changes and len(active_items) == 0 and ignored_count > 0

        if show_fallback_diff:
            accepted_target = grammar_result["corrected"]
        elif has_changes and ignored_count == 0 and not is_stale:
            accepted_target = grammar_result["corrected"]
        elif has_changes and active_items:
            accepted_target = grammar_input
            for item in sorted(
                (i for i in active_items if i["start"] is not None),
                key=lambda i: i["start"],
                reverse=True,
            ):
                accepted_target = _apply_single_grammar_change(
                    accepted_target,
                    item["change"],
                    item["start"],
                    item["end"],
                )
            for item in active_items:
                if item["start"] is None:
                    accepted_target = _apply_single_grammar_change(accepted_target, item["change"])
        else:
            accepted_target = grammar_input or grammar_result["original"]

        if active_items or show_fallback_diff:
            st.markdown("### 📝 Suggested Fixes")
            col_acc, col_rest, _ = st.columns([1.2, 1.2, 1.6])
            with col_acc:
                st.button(
                    f"✅ Accept all ({len(active_items)})" if active_items else "✅ Accept rewrite",
                    type="primary",
                    use_container_width=True,
                    key="btn_grammar_accept_all",
                    on_click=_accept_all_grammar_callback,
                    args=(accepted_target,),
                )
            with col_rest:
                if ignored_count > 0:
                    st.button(
                        f"↩️ Restore ignored ({ignored_count})",
                        use_container_width=True,
                        key="btn_grammar_restore",
                        on_click=_restore_ignored_callback,
                    )

            if show_fallback_diff:
                diff_html = _render_fallback_diff_html(
                    grammar_result["original"],
                    grammar_result["corrected"],
                )
                st.markdown(f'<div class="grammar-preview">{diff_html}</div>', unsafe_allow_html=True)
            else:
                st.markdown(
                    f'<div class="grammar-preview">{annotated_html}</div>',
                    unsafe_allow_html=True,
                )
                for item in active_items:
                    ch: prompts.GrammarChange = item["change"]
                    cat = ch.category if ch.category in prompts.VALID_GRAMMAR_CATEGORIES else "grammar"
                    repl_display = "(remove)" if ch.replacement == "" else html.escape(ch.replacement)
                    reason_html = (
                        f'<div class="g-reason">{html.escape(ch.reason)}</div>'
                        if ch.reason
                        else ""
                    )
                    c_card, c_apply, c_ignore = st.columns([3.4, 0.8, 0.8])
                    with c_card:
                        st.markdown(
                            f'<div class="grammar-issue grammar-issue-{cat}">'
                            f'<div><span class="g-pill g-pill-{cat}">{html.escape(cat)}</span>'
                            f'<span class="g-orig">{html.escape(ch.original)}</span>→'
                            f'<span class="g-repl">{repl_display}</span></div>'
                            f"{reason_html}</div>",
                            unsafe_allow_html=True,
                        )
                    with c_apply:
                        st.write("")
                        if ch.original and ch.original in grammar_input:
                            st.button(
                                "Apply",
                                key=f"g_apply_{item['key']}",
                                use_container_width=True,
                                on_click=_apply_one_grammar_callback,
                                args=(item["idx"], item["start"], item["end"]),
                            )
                        else:
                            st.button(
                                "Accept all",
                                key=f"g_apply_all_{item['key']}",
                                use_container_width=True,
                                on_click=_accept_all_grammar_callback,
                                args=(accepted_target,),
                            )
                    with c_ignore:
                        st.write("")
                        st.button(
                            "Ignore",
                            key=f"g_ignore_{item['key']}",
                            use_container_width=True,
                            on_click=_ignore_grammar_callback,
                            args=(item["key"],),
                        )

            st.caption("Quick copy (corrected message):")
            st.code(accepted_target, language=None)
        elif all_dismissed:
            st.markdown(
                f'<div class="grammar-clean-banner">✓ All {ignored_count} suggestion(s) ignored for this draft</div>',
                unsafe_allow_html=True,
            )
            st.button(
                "↩️ Restore ignored",
                key="btn_grammar_restore_all",
                on_click=_restore_ignored_callback,
            )
            st.code(grammar_input or grammar_result["original"], language=None)
        else:
            st.markdown(
                '<div class="grammar-clean-banner">✅ Clean — ready to send</div>',
                unsafe_allow_html=True,
            )
            st.code(grammar_result["original"], language=None)

        latency_ms = max(1, round(grammar_result["latency_seconds"] * 1000))
        latency_label = "cached · 0ms" if grammar_result.get("cached") else f"{latency_ms}ms"
        st.markdown(
            f'<div class="stats-pill">⚡ {html.escape(latency_label)}</div>'
            f'<div class="stats-pill">🤖 {html.escape(grammar_result["provider"].upper())} / {html.escape(grammar_result["model"])}</div>'
            f'<div class="stats-pill">🎚️ {html.escape(grammar_result["level"].title())}</div>',
            unsafe_allow_html=True,
        )

        handoff_text = (
            grammar_result["corrected"]
            if (show_fallback_diff or (active_items and ignored_count == 0 and not is_stale))
            else (grammar_input or grammar_result["original"])
        )
        col_h1, col_h2, _ = st.columns([1.3, 1.3, 1.8])
        with col_h1:
            st.button(
                "✨ Elevate in Enhance",
                key="btn_grammar_handoff_enh",
                use_container_width=True,
                on_click=_handoff_grammar_callback,
                args=("enhance", handoff_text),
            )
        with col_h2:
            st.button(
                "🖋️ Refine in Polish",
                key="btn_grammar_handoff_pol",
                use_container_width=True,
                on_click=_handoff_grammar_callback,
                args=("polish", handoff_text),
            )


# =========================================================================== #
# TAB 5: ARCHITECTURE & GUIDE
# =========================================================================== #

with tab_about:
    st.markdown("### 🏛️ Architecture & Philosophy")
    st.markdown(
        """
        The **C2 English Writing Assistant** is engineered for writers, academics, researchers, and professionals
        who seek to elevate their English expression to the highest tier of nuance, precision, and elegance.

        #### ⚡ Key Architectural Features
        1. **Zero Local GPU Requirement**: Inference is delegated to state-of-the-art LLM APIs (e.g. Groq running Llama-3.3-70B in milliseconds), eliminating large model downloads and GPU requirements.
        2. **Provider Agnostic**: Seamlessly toggle between Groq, OpenAI, OpenRouter, or local/remote OpenAI-compatible endpoints.
        3. **Nuance-Driven System Instructions**: Avoids dictionary-dump obscurity; enforces natural native elegance, collocational accuracy, and stylistic register.

        #### 🎛️ Four Specialized Modes
        - **Enhance Phrase**: Elevates ordinary sentences to C1/C2 mastery while strictly preserving meaning and intent.
        - **C2 Synonyms**: Explores context-dependent alternatives with subtle connotations, register notes, and interchangeability warnings.
        - **Polish**: Refines and polishes prose while meticulously preserving your authentic personal voice.
        - **Quick Grammar**: Fast, voice-preserving spelling, grammar, and punctuation checks for live chat, Slack, DMs, and email.
        """
    )
