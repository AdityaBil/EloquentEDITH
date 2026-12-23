const api = window.edithOrbDesktop;

const orbRoot = document.getElementById("orb-root");
const orbBtn = document.getElementById("orb-btn");
const orbBadge = document.getElementById("orb-badge");
const miniBar = document.getElementById("mini-bar");
const statusPill = document.getElementById("status-pill");
const noticeBanner = document.getElementById("notice-banner");
const inputText = document.getElementById("input-text");
const charCount = document.getElementById("char-count");
const latencyNote = document.getElementById("latency-note");
const outputCard = document.getElementById("output-card");
const outputSummary = document.getElementById("output-summary");
const changeCount = document.getElementById("change-count");
const outputPreview = document.getElementById("output-preview");
const changesList = document.getElementById("changes-list");
const btnCheck = document.getElementById("btn-check");
const btnCopy = document.getElementById("btn-copy");
const btnReplace = document.getElementById("btn-replace");
const btnMinimize = document.getElementById("btn-minimize");
const btnStudio = document.getElementById("btn-studio");
const btnSettings = document.getElementById("btn-settings");
const btnTempToggle = document.getElementById("btn-temp-toggle");
const tempDrawer = document.getElementById("temp-drawer");
const tempSlider = document.getElementById("temp-slider");
const tempReadout = document.getElementById("temp-readout");
const tempHint = document.getElementById("temp-hint");
const levelPills = Array.from(document.querySelectorAll(".level-pill"));

const STATUS_LABELS = {
  idle: "Ready",
  waking: "Waking API…",
  polishing: "Polishing…",
  clean: "All clean",
  issues: "Fixes ready",
  cooldown: "Rate limited",
  offline: "Offline",
};

let state = {
  level: "minimal",
  temperature: 0.0,
  maxTokens: 512,
  expanded: false,
  lastResult: null,
};

function setStatus(next) {
  const key = STATUS_LABELS[next] ? next : "idle";
  statusPill.dataset.state = key;
  statusPill.textContent = STATUS_LABELS[key];
}

function showNotice(msg) {
  if (!msg) {
    noticeBanner.textContent = "";
    noticeBanner.classList.add("hidden");
    return;
  }
  noticeBanner.textContent = msg;
  noticeBanner.classList.remove("hidden");
}

function describeTemp(val) {
  if (val <= 0.2) return "Focused";
  if (val <= 0.85) return "Balanced";
  return "Creative";
}

function renderTemp(val) {
  const safe = Math.max(0, Math.min(1.5, Number(val) || 0));
  state.temperature = Math.round(safe * 100) / 100;
  tempSlider.value = String(state.temperature);
  tempReadout.textContent = state.temperature.toFixed(2);
  tempHint.textContent = `${state.temperature.toFixed(2)} · ${describeTemp(state.temperature)}`;
}

function renderLevel(level) {
  state.level = ["minimal", "smooth", "polite"].includes(level) ? level : "minimal";
  for (const pill of levelPills) {
    pill.classList.toggle("active", pill.dataset.level === state.level);
  }
}

function renderExpanded(expanded) {
  state.expanded = Boolean(expanded);
  orbRoot.classList.toggle("hidden", state.expanded);
  miniBar.classList.toggle("hidden", !state.expanded);
  if (state.expanded) {
    api.wakeApi().catch(() => {});
  }
}

function updateCharCount() {
  charCount.textContent = `${inputText.value.length} / 2000`;
}

function renderResult(data) {
  state.lastResult = data;
  if (!data) {
    outputCard.classList.add("hidden");
    btnCopy.disabled = true;
    btnReplace.disabled = true;
    orbBadge.classList.add("hidden");
    return;
  }

  outputCard.classList.remove("hidden");
  outputPreview.textContent = data.corrected || data.original || "";
  btnCopy.disabled = false;
  btnReplace.disabled = false;

  const numChanges = Array.isArray(data.changes) ? data.changes.length : 0;
  if (data.is_clean || numChanges === 0) {
    outputSummary.textContent = "All clean — no issues found";
    changeCount.textContent = "0 changes";
    orbBadge.classList.add("hidden");
  } else {
    outputSummary.textContent = "Refined output";
    changeCount.textContent = `${numChanges} ${numChanges === 1 ? "fix" : "fixes"}`;
    orbBadge.textContent = numChanges > 3 ? "3+" : String(numChanges);
    orbBadge.classList.remove("hidden");
  }

  latencyNote.textContent = data.cached
    ? "Cached · 0ms"
    : `${Math.max(1, Math.round((data.latency_seconds || 0) * 1000))}ms`;

  changesList.innerHTML = "";
  for (const ch of (data.changes || []).slice(0, 8)) {
    const chip = document.createElement("span");
    chip.className = "change-chip";
    chip.title = ch.reason || ch.category || "";
    const del = document.createElement("del");
    del.textContent = ch.original;
    const ins = document.createElement("ins");
    ins.textContent = ch.replacement;
    chip.appendChild(del);
    chip.appendChild(ins);
    changesList.appendChild(chip);
  }
}

async function runCheck() {
  const text = inputText.value.trim();
  if (!text) {
    showNotice("Enter or select some text first.");
    return;
  }
  showNotice("");
  btnCheck.disabled = true;
  setStatus("polishing");

  const res = await api.checkGrammar({
    text,
    level: state.level,
    temperature: state.temperature,
    max_tokens: state.maxTokens,
  });

  btnCheck.disabled = false;
  if (!res || !res.ok) {
    if (res?.code !== "ABORTED") {
      showNotice(res?.error || "Quick Grammar failed.");
      setStatus(res?.status === 429 ? "cooldown" : "offline");
    }
    return;
  }
  renderResult(res.data);
  setStatus(res.data.is_clean ? "clean" : "issues");
}

// Smooth Orb Drag + Edge-Snap vs Click-to-Capture
let dragState = null;

orbBtn.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  dragState = {
    startScreenX: event.screenX,
    startScreenY: event.screenY,
    winStartX: window.screenX,
    winStartY: window.screenY,
    moved: false,
  };
  orbBtn.setPointerCapture(event.pointerId);
});

orbBtn.addEventListener("pointermove", (event) => {
  if (!dragState) return;
  const dx = event.screenX - dragState.startScreenX;
  const dy = event.screenY - dragState.startScreenY;
  if (Math.hypot(dx, dy) > 5) {
    dragState.moved = true;
    api.dragMove(dragState.winStartX + dx, dragState.winStartY + dy);
  }
});

orbBtn.addEventListener("pointerup", async (event) => {
  if (!dragState) return;
  const snapshot = dragState;
  dragState = null;
  try {
    orbBtn.releasePointerCapture(event.pointerId);
  } catch {
    // ignore
  }
  if (snapshot.moved) {
    const dx = event.screenX - snapshot.startScreenX;
    const dy = event.screenY - snapshot.startScreenY;
    await api.dragEnd(snapshot.winStartX + dx, snapshot.winStartY + dy);
  } else {
    await api.captureAndExpand();
  }
});

// Mini-bar controls
for (const pill of levelPills) {
  pill.addEventListener("click", () => {
    renderLevel(pill.dataset.level);
    api.updateSettings({ grammarLevel: state.level });
    if (inputText.value.trim()) runCheck();
  });
}

btnTempToggle.addEventListener("click", () => {
  const open = tempDrawer.classList.toggle("hidden") === false;
  btnTempToggle.setAttribute("aria-expanded", String(open));
});

tempSlider.addEventListener("input", () => {
  renderTemp(tempSlider.value);
});

tempSlider.addEventListener("change", () => {
  api.updateSettings({ grammarTemperature: state.temperature });
  if (inputText.value.trim()) runCheck();
});

inputText.addEventListener("mousedown", () => {
  api.setFocusable(true);
});

inputText.addEventListener("input", () => {
  updateCharCount();
});

inputText.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    runCheck();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.expanded) {
    event.preventDefault();
    api.setExpanded(false);
  }
});

btnCheck.addEventListener("click", () => runCheck());

btnCopy.addEventListener("click", async () => {
  const text = (outputPreview.textContent || state.lastResult?.corrected || "").trim();
  if (!text) return;
  await api.copyText(text);
  const prev = btnCopy.textContent;
  btnCopy.textContent = "Copied";
  setTimeout(() => {
    btnCopy.textContent = prev;
  }, 1200);
});

btnReplace.addEventListener("click", async () => {
  const text = (outputPreview.textContent || state.lastResult?.corrected || "").trim();
  if (!text) return;
  await api.applyReplace(text);
});

btnMinimize.addEventListener("click", () => api.setExpanded(false));
btnStudio.addEventListener("click", () => api.openStudio());
btnSettings.addEventListener("click", () => api.openSettings());

// IPC listeners
api.onSettingsChanged((settings) => {
  if (!settings) return;
  renderLevel(settings.grammarLevel);
  renderTemp(settings.grammarTemperature);
  state.maxTokens = settings.grammarMaxTokens || 512;
});

api.onExpandedChanged(({ expanded }) => {
  renderExpanded(expanded);
  if (expanded) {
    setTimeout(() => inputText.focus(), 40);
  }
});

api.onStatusChanged(({ status }) => {
  setStatus(status);
});

api.onCapturedText(({ text, blocked, reason, autoCheck }) => {
  showNotice(blocked ? reason : "");
  if (typeof text === "string" && text.length > 0) {
    inputText.value = text.slice(0, 2000);
    updateCharCount();
    renderResult(null);
    if (autoCheck) {
      runCheck();
    }
  } else if (!blocked) {
    inputText.focus();
  }
});

// Initial hydration
api.getSettings().then((settings) => {
  if (!settings) return;
  renderLevel(settings.grammarLevel);
  renderTemp(settings.grammarTemperature);
  state.maxTokens = settings.grammarMaxTokens || 512;
  updateCharCount();
});
