/**
 * Main UI controller for EWEADN GS02 PRO WebHID Web Driver.
 */

import { GS02WebDeviceManager } from "./hid.js";
import { MockWebDeviceManager } from "./mock.js";
import {
  DPI_MAX,
  DPI_MIN,
  DPI_PRESETS,
  DPI_STAGE_COLORS,
  DPI_STEP,
  HID_KEY_CODES,
  KEY_PRESET_CATEGORIES,
  KEY_SLOT_LABELS,
  LIGHT_MODE_LABELS,
  LIGHT_MODE_META,
  LOD_OPTIONS,
  REPORT_RATES,
  SENSOR_LINE_CORRECTION_BIT,
  SENSOR_MOTION_SYNC_BIT,
  WEB_CODE_TO_HID,
  cloneConfig,
  configsEqual,
  defaultMouseKeysClone,
  describeKeyBinding,
  factoryDefaultConfig,
  makeKeyBinding,
  normalizeConfigConstraints,
  normalizeLightMode,
} from "./models.js";
import { parseBackupRestorePayload } from "./protocol.js";

const BATTERY_POLL_MS = 6000;
const DEBOUNCE_WRITE_MS = 450;

const TRANSPORT_SVGS = {
  wired: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v12"/><path d="M7 5l3-3 3 3"/><path d="M10 10L6 8V6"/><path d="M10 12l4-2V8"/><circle cx="10" cy="16" r="2" fill="currentColor"/></svg>`,
  dongle: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="8" height="11" rx="2"/><rect x="7.8" y="2.5" width="4.4" height="4.5" rx="0.8"/><path d="M3.5 9.5a8.5 8.5 0 0 1 0 5"/><path d="M16.5 9.5a8.5 8.5 0 0 0 0 5"/></svg>`,
  mock: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l3 2"/></svg>`,
  disconnected: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="M7.5 7.5l5 5M12.5 7.5l-5 5"/></svg>`,
};

const TRANSPORT_LABELS = {
  wired: "Wired",
  dongle: "2.4G",
  mock: "Demo",
  disconnected: "Disconnected",
};

const $ = (id) => document.getElementById(id);

let demoMode = false;
let realManager = new GS02WebDeviceManager();
let manager = realManager;
let currentConfig = factoryDefaultConfig();
let currentKeys = defaultMouseKeysClone();
let selectedDpiStage = 1; // 0-based
let selectedKeySlot = 1; // 1..4 (slot 0 locked)
let selectedKeyCategory = "Mouse & DPI";
let customMods = 0;
let capturingKey = false;
let debounceTimer = null;
let lastCommittedConfig = null;
let batteryTimer = null;
let unsubEvents = [];

function toast(msg, kind = "info") {
  const stack = $("toastStack");
  const el = document.createElement("div");
  el.className = `toast${kind === "ok" ? " is-ok" : kind === "err" ? " is-err" : ""}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function setSaveStatus(text, kind = "") {
  const el = $("saveStatus");
  el.textContent = text;
  el.className = `save-indicator${kind ? ` is-${kind}` : ""}`;
}

function isEditable() {
  return manager.isConnected();
}

function updateMouseGlow() {
  const glow = $("mouseGlow");
  if (!manager.isConnected()) {
    glow.className = "mouse-glow is-off";
    return;
  }
  const mode = normalizeLightMode(currentConfig.lightMode);
  if (mode === 6) {
    glow.className = "mouse-glow is-off";
  } else {
    glow.className = "mouse-glow is-cycle";
  }
}

function updateHeader(info) {
  const connected = Boolean(info.connected);
  const tpKey = connected ? info.transport : "disconnected";
  const pill = $("transportPill");
  pill.className = `status-pill transport-pill is-${tpKey}`;
  $("transportIcon").innerHTML = TRANSPORT_SVGS[tpKey] || TRANSPORT_SVGS.disconnected;
  $("transportLabel").textContent = TRANSPORT_LABELS[tpKey] || "Disconnected";

  // Battery icon + %
  const batPill = $("batteryPill");
  const batPct = $("batteryPct");
  const batFill = $("batteryFill");
  const batBolt = $("batteryBolt");
  if (connected && typeof info.batteryPercent === "number") {
    const pct = Math.max(0, Math.min(100, info.batteryPercent));
    batPct.textContent = `${pct}%`;
    batFill.setAttribute("width", String(Math.round((pct / 100) * 17)));
    batBolt.style.display = info.charging ? "block" : "none";
    batPill.className = `status-pill battery-pill ${pct >= 50 ? "is-good" : pct >= 20 ? "is-mid" : "is-low"}`;
  } else {
    batPct.textContent = "--";
    batFill.setAttribute("width", "0");
    batBolt.style.display = "none";
    batPill.className = "status-pill battery-pill";
  }

  const auth = typeof manager.getAuthorizedTransports === "function"
    ? manager.getAuthorizedTransports()
    : { wired: false, dongle: false };

  const showWiredBtn = demoMode || !auth.wired;
  const showDongleBtn = demoMode || !auth.dongle;
  const btnWired = $("btnConnectWired");
  const btnDongle = $("btnConnectDongle");
  btnWired.classList.toggle("hidden", !showWiredBtn);
  btnDongle.classList.toggle("hidden", !showDongleBtn);
  btnWired.classList.toggle(
    "btn-primary",
    !connected || (info.transport === "dongle" && !auth.wired)
  );
  btnWired.classList.toggle(
    "btn-secondary",
    connected && !(info.transport === "dongle" && !auth.wired)
  );

  $("wiredHintBanner").classList.toggle(
    "hidden",
    demoMode || !connected || info.transport !== "dongle" || auth.wired
  );

  $("connectCallout").classList.toggle("hidden", connected);
  $("btnDisconnect").classList.toggle("hidden", !connected);
  $("btnToggleDemo").textContent = demoMode ? "Exit Demo Mode" : "Enable Demo Mode";

  $("infoTransport").textContent = TRANSPORT_LABELS[tpKey] || "Disconnected";
  $("infoVidPid").textContent =
    connected && info.vid
      ? `${info.vid.toString(16).toUpperCase().padStart(4, "0")}:${info.pid.toString(16).toUpperCase().padStart(4, "0")}`
      : "—";
  $("infoVersion").textContent = (connected && info.versionStr) || "—";
  $("infoFirmware").textContent = (connected && info.firmwareStr) || "—";

  setControlsDisabled(!connected);
  updateMouseGlow();
}

function setControlsDisabled(disabled) {
  document
    .querySelectorAll(
      "#tab-lighting button, #tab-lighting input, " +
        "#tab-performance button, #tab-performance input, " +
        "#tab-keys button, #tab-keys select, " +
        "#btnExportBackup, #inputImportBackup, #btnFactoryReset"
    )
    .forEach((el) => {
      if (el.id === "btnToggleDemo" || el.id === "btnDisconnect") return;
      if (el.classList.contains("is-locked")) {
        el.disabled = true;
      } else {
        el.disabled = disabled;
      }
    });
}

function renderLighting() {
  const grid = $("lightModeGrid");
  grid.innerHTML = "";
  const activeMode = normalizeLightMode(currentConfig.lightMode);
  const disabled = !isEditable();

  for (const m of LIGHT_MODE_META) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mode-card${activeMode === m.id ? " is-selected" : ""}`;
    btn.disabled = disabled;
    btn.innerHTML = `
      <div class="mode-card-title">${m.label}</div>
      <div class="mode-card-desc">${m.desc}</div>
    `;
    btn.addEventListener("click", () => {
      if (!isEditable()) return;
      currentConfig.lightMode = m.id;
      renderLighting();
      updateMouseGlow();
      commitConfigNow(`Saved · ${m.label}`);
    });
    grid.appendChild(btn);
  }

  $("toggleMoveLight").checked = currentConfig.moveLightFlag === 0;
  updateMouseGlow();
}

function renderPerformance() {
  const disabled = !isEditable();

  // DPI stage count pills (1..6)
  const countGroup = $("dpiCountGroup");
  countGroup.innerHTML = "";
  for (let c = 1; c <= 6; c++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill${currentConfig.dpiCount === c ? " is-active" : ""}`;
    btn.textContent = String(c);
    btn.disabled = disabled;
    btn.addEventListener("click", () => {
      currentConfig.dpiCount = c;
      if (currentConfig.dpiIndex > c) currentConfig.dpiIndex = c;
      if (selectedDpiStage >= c) selectedDpiStage = c - 1;
      renderPerformance();
      commitConfigNow("Saved · DPI stages");
    });
    countGroup.appendChild(btn);
  }

  // 6 DPI stage cards
  const dpiGrid = $("dpiGrid");
  dpiGrid.innerHTML = "";
  for (let i = 0; i < 6; i++) {
    const color = DPI_STAGE_COLORS[i];
    const inactive = i >= currentConfig.dpiCount;
    const selected = i === selectedDpiStage;
    const card = document.createElement("button");
    card.type = "button";
    card.className = `dpi-card${selected ? " is-selected" : ""}${inactive ? " is-inactive" : ""}`;
    card.disabled = disabled;
    card.innerHTML = `
      <div class="dpi-card-top">
        <span class="stage-dot" style="background:${color.hex}"></span>
        <span>Stage ${i + 1}${currentConfig.dpiIndex === i + 1 ? " · Active" : ""}</span>
      </div>
      <div class="dpi-card-val">${currentConfig.dpiValues[i]} DPI</div>
    `;
    card.addEventListener("click", () => {
      selectedDpiStage = i;
      if (i < currentConfig.dpiCount) {
        currentConfig.dpiIndex = i + 1;
        commitConfigNow(`Saved · Stage ${i + 1} active`);
      }
      renderPerformance();
    });
    dpiGrid.appendChild(card);
  }

  // Stage stepper editor
  const stageColor = DPI_STAGE_COLORS[selectedDpiStage];
  $("editorStageDot").style.background = stageColor.hex;
  $("editorStageLabel").textContent = `Stage ${selectedDpiStage + 1}`;
  $("inputDpiValue").value = String(currentConfig.dpiValues[selectedDpiStage]);

  // Preset chips
  const chips = $("dpiPresetChips");
  chips.innerHTML = "";
  const curDpi = currentConfig.dpiValues[selectedDpiStage];
  for (const val of DPI_PRESETS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `pill${curDpi === val ? " is-active" : ""}`;
    chip.textContent = String(val);
    chip.disabled = disabled;
    chip.addEventListener("click", () => setStageDpi(val, true));
    chips.appendChild(chip);
  }

  // Report Rate pills
  const rrGroup = $("reportRateGroup");
  rrGroup.innerHTML = "";
  for (const r of REPORT_RATES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill${currentConfig.reportRateCode === r.code ? " is-active" : ""}`;
    btn.textContent = `${r.hz} Hz`;
    btn.disabled = disabled;
    btn.addEventListener("click", () => {
      currentConfig.reportRateCode = r.code;
      renderPerformance();
      commitConfigNow(`Saved · ${r.hz} Hz`);
    });
    rrGroup.appendChild(btn);
  }

  // LOD pills
  const lodGroup = $("lodGroup");
  lodGroup.innerHTML = "";
  for (const opt of LOD_OPTIONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill${currentConfig.lodValue === opt.value ? " is-active" : ""}`;
    btn.textContent = opt.label;
    btn.disabled = disabled;
    btn.addEventListener("click", () => {
      currentConfig.lodValue = opt.value;
      renderPerformance();
      commitConfigNow(`Saved · LOD ${opt.label}`);
    });
    lodGroup.appendChild(btn);
  }

  $("inputSleepMin").value = String(currentConfig.sleepLightMin);
  $("inputKeyRespond").value = String(currentConfig.keyRespond);
  $("toggleWakeup").checked = Boolean(currentConfig.wakeupFlag);
  $("toggleScroll").checked = Boolean(currentConfig.scrollFlag);
  $("toggleLineCorrection").checked = Boolean(currentConfig.sensorFlag & SENSOR_LINE_CORRECTION_BIT);
  $("toggleMotionSync").checked = Boolean(currentConfig.sensorFlag & SENSOR_MOTION_SYNC_BIT);
}

function setStageDpi(rawVal, immediate = false) {
  const rounded = Math.round((Number(rawVal) || DPI_MIN) / DPI_STEP) * DPI_STEP;
  const clamped = Math.max(DPI_MIN, Math.min(DPI_MAX, rounded));
  currentConfig.dpiValues[selectedDpiStage] = clamped;
  renderPerformance();
  if (immediate) {
    commitConfigNow(`Saved · ${clamped} DPI`);
  } else {
    scheduleConfigCommit();
  }
}

function renderKeys() {
  const disabled = !isEditable();
  const slotList = $("keySlotList");
  slotList.innerHTML = "";

  for (let i = 0; i < 5; i++) {
    const locked = i === 0;
    const item = document.createElement("button");
    item.type = "button";
    item.className = `slot-item${selectedKeySlot === i ? " is-selected" : ""}${locked ? " is-locked" : ""}`;
    item.disabled = locked || disabled;
    const desc = describeKeyBinding(currentKeys[i] || makeKeyBinding(32, 0, 0, 0));
    item.innerHTML = `
      <span class="slot-name">
        <span>${KEY_SLOT_LABELS[i]}</span>
        ${locked ? `<span class="muted-label">Locked</span>` : ""}
      </span>
      <span class="slot-val">${desc}</span>
    `;
    item.addEventListener("click", () => {
      if (locked) return;
      stopKeyCapture();
      selectedKeySlot = i;
      const kb = currentKeys[i];
      if (kb && kb.type === 16 && kb.code2) {
        customMods = kb.code1 & 0x0f;
        $("selectHidKey").value = String(kb.code2);
      }
      renderKeys();
    });
    slotList.appendChild(item);
  }

  $("keyEditorTitle").textContent = KEY_SLOT_LABELS[selectedKeySlot];
  $("keyEditorCurrent").textContent = describeKeyBinding(currentKeys[selectedKeySlot]);

  // Categories
  const catTabs = $("keyCategoryTabs");
  catTabs.innerHTML = "";
  const categories = [...Object.keys(KEY_PRESET_CATEGORIES), "Keyboard"];
  for (const cat of categories) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `pill${selectedKeyCategory === cat ? " is-active" : ""}`;
    btn.textContent = cat;
    btn.disabled = disabled;
    btn.addEventListener("click", () => {
      stopKeyCapture();
      selectedKeyCategory = cat;
      renderKeys();
    });
    catTabs.appendChild(btn);
  }

  const presetGrid = $("keyPresetGrid");
  const customPanel = $("customKeyPanel");

  if (selectedKeyCategory === "Keyboard") {
    presetGrid.classList.add("hidden");
    customPanel.classList.remove("hidden");
    document.querySelectorAll("#keyModRow .pill").forEach((pill) => {
      const bit = Number(pill.dataset.mod);
      pill.classList.toggle("is-active", Boolean(customMods & bit));
      pill.disabled = disabled;
    });
  } else {
    customPanel.classList.add("hidden");
    presetGrid.classList.remove("hidden");
    presetGrid.innerHTML = "";
    const cur = currentKeys[selectedKeySlot];
    for (const preset of KEY_PRESET_CATEGORIES[selectedKeyCategory] || []) {
      const [t, c1, c2, c3] = preset.tuple;
      const active =
        cur && cur.type === t && cur.code1 === c1 && cur.code2 === c2 && cur.code3 === c3;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-btn${active ? " is-active" : ""}`;
      btn.textContent = preset.label;
      btn.disabled = disabled;
      btn.addEventListener("click", () => applyKeyBinding(makeKeyBinding(t, c1, c2, c3), preset.label));
      presetGrid.appendChild(btn);
    }
  }
}

function populateHidDropdown() {
  const sel = $("selectHidKey");
  sel.innerHTML = "";
  for (const { name, code } of HID_KEY_CODES) {
    const opt = document.createElement("option");
    opt.value = String(code);
    opt.textContent = name;
    sel.appendChild(opt);
  }
}

function stopKeyCapture() {
  if (!capturingKey) return;
  capturingKey = false;
  window.removeEventListener("keydown", onCaptureKeyDown, true);
  $("btnCaptureKey").textContent = "Press Any Key";
  $("captureHint").textContent = "Select modifiers + key, or click Press Any Key to capture.";
}

function onCaptureKeyDown(ev) {
  if (!capturingKey) return;
  ev.preventDefault();
  ev.stopPropagation();

  // Ignore standalone modifier presses
  if (
    ev.code.startsWith("Control") ||
    ev.code.startsWith("Shift") ||
    ev.code.startsWith("Alt") ||
    ev.code.startsWith("Meta")
  ) {
    return;
  }

  const hid = WEB_CODE_TO_HID[ev.code];
  if (!hid) {
    toast(`Key "${ev.key}" is not mapped`, "err");
    stopKeyCapture();
    return;
  }

  let mods = 0;
  if (ev.ctrlKey) mods |= 1;
  if (ev.shiftKey) mods |= 2;
  if (ev.altKey) mods |= 4;
  if (ev.metaKey) mods |= 8;

  customMods = mods;
  $("selectHidKey").value = String(hid);
  stopKeyCapture();
  renderKeys();
  const kb = makeKeyBinding(16, mods, hid, 0);
  applyKeyBinding(kb, describeKeyBinding(kb));
}

async function applyKeyBinding(binding, label) {
  if (!isEditable() || selectedKeySlot === 0) return;
  const nextKeys = currentKeys.map((k) => ({ ...k }));
  nextKeys[selectedKeySlot] = binding;
  setSaveStatus("Saving key...", "busy");
  try {
    currentKeys = await manager.writeKeys(nextKeys);
    setSaveStatus("Key saved", "ok");
    toast(`Saved ${KEY_SLOT_LABELS[selectedKeySlot]} → ${label}`, "ok");
  } catch (err) {
    setSaveStatus("Error", "err");
    toast(String(err?.message || err), "err");
  }
  renderKeys();
}

function scheduleConfigCommit() {
  if (debounceTimer) clearTimeout(debounceTimer);
  setSaveStatus("Pending...", "busy");
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    commitConfigNow("Saved");
  }, DEBOUNCE_WRITE_MS);
}

async function commitConfigNow(successText = "Saved") {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (!isEditable()) return;
  const normalized = normalizeConfigConstraints(currentConfig);
  if (lastCommittedConfig && configsEqual(normalized, lastCommittedConfig)) {
    setSaveStatus("Synced", "ok");
    return;
  }
  setSaveStatus("Saving...", "busy");
  try {
    const verified = await manager.writeConfig(normalized);
    currentConfig = cloneConfig(verified);
    lastCommittedConfig = cloneConfig(verified);
    setSaveStatus(successText, "ok");
    renderLighting();
    renderPerformance();
  } catch (err) {
    setSaveStatus("Error", "err");
    toast(String(err?.message || err), "err");
  }
}

async function syncFromDevice() {
  const info = manager.getInfo();
  updateHeader(info);
  if (!info.connected) {
    setSaveStatus("Disconnected");
    renderLighting();
    renderPerformance();
    renderKeys();
    return;
  }
  setSaveStatus("Syncing...", "busy");
  try {
    const cfg = await manager.readConfig();
    currentConfig = cloneConfig(cfg);
    lastCommittedConfig = cloneConfig(cfg);
    try {
      currentKeys = await manager.readKeys();
    } catch (_err) {
      // Non-fatal
    }
    try {
      const bat = await manager.readBattery();
      info.batteryPercent = bat.percent;
      info.charging = bat.charging;
    } catch (_err) {
      // Non-fatal
    }
    updateHeader(manager.getInfo());
    renderLighting();
    renderPerformance();
    renderKeys();
    setSaveStatus("Synced", "ok");
  } catch (err) {
    setSaveStatus("Sync failed", "err");
    toast(String(err?.message || err), "err");
  }
}

function bindManagerEvents(mgr) {
  for (const off of unsubEvents) off();
  unsubEvents = [
    mgr.on("connected", () => {
      syncFromDevice();
      const info = mgr.getInfo();
      toast(`Connected (${TRANSPORT_LABELS[info.transport] || info.transport})`, "ok");
    }),
    mgr.on("transport_changed", ({ toTransport }) => {
      syncFromDevice();
      toast(`Switched to ${TRANSPORT_LABELS[toTransport] || toTransport}`, "ok");
    }),
    mgr.on("disconnected", () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      stopKeyCapture();
      updateHeader(mgr.getInfo());
      renderLighting();
      renderPerformance();
      renderKeys();
      setSaveStatus("Disconnected");
    }),
    mgr.on("battery", () => {
      updateHeader(mgr.getInfo());
    }),
    mgr.on("dpi_rate", ({ dpiStage, reportRateCode }) => {
      if (dpiStage >= 1 && dpiStage <= 6) currentConfig.dpiIndex = dpiStage;
      if (reportRateCode >= 1 && reportRateCode <= 4) currentConfig.reportRateCode = reportRateCode;
      renderPerformance();
    }),
    mgr.on("error", ({ message }) => {
      if (message) toast(message, "err");
    }),
  ];
}

async function setDemoMode(enable) {
  stopKeyCapture();
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  demoMode = Boolean(enable);
  if (demoMode) {
    manager = new MockWebDeviceManager();
    bindManagerEvents(manager);
    await manager.init();
    toast("Demo Mode enabled (no hardware writes)", "ok");
  } else {
    manager = realManager;
    bindManagerEvents(manager);
    await syncFromDevice();
  }
}

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function wireUI() {
  populateHidDropdown();

  // Tabs
  document.querySelectorAll(".nav-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      stopKeyCapture();
      const target = tab.dataset.tab;
      document.querySelectorAll(".nav-tab").forEach((t) => {
        const active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("is-active", panel.id === `tab-${target}`);
      });
    });
  });

  // Connect / Pair buttons (explicit per-transport filters)
  const doConnect = async (transport) => {
    if (demoMode) await setDemoMode(false);
    try {
      const info = await manager.requestDevice(transport);
      await syncFromDevice();
      if (info && info.connected) {
        toast(`Connected (${TRANSPORT_LABELS[info.transport] || info.transport})`, "ok");
      }
    } catch (err) {
      if (err && err.name === "NotFoundError") {
        toast("Pairing canceled — no device selected", "info");
        return;
      }
      toast(String(err?.message || err), "err");
    }
  };
  $("btnConnectWired").addEventListener("click", () => doConnect("wired"));
  $("btnConnectDongle").addEventListener("click", () => doConnect("dongle"));
  $("btnConnectWiredCallout").addEventListener("click", () => doConnect("wired"));
  $("btnConnectDongleCallout").addEventListener("click", () => doConnect("dongle"));
  $("btnPairWiredFromBanner").addEventListener("click", () => doConnect("wired"));
  $("btnPairWiredBackup").addEventListener("click", () => doConnect("wired"));
  $("btnPairDongleBackup").addEventListener("click", () => doConnect("dongle"));
  $("btnRefresh").addEventListener("click", syncFromDevice);

  // Demo buttons
  $("btnDemoFromBanner").addEventListener("click", () => setDemoMode(true));
  $("btnDemoCallout").addEventListener("click", () => setDemoMode(true));
  $("btnToggleDemo").addEventListener("click", () => setDemoMode(!demoMode));
  $("btnDisconnect").addEventListener("click", () => manager.disconnect());

  // Lighting toggle
  $("toggleMoveLight").addEventListener("change", (ev) => {
    currentConfig.moveLightFlag = ev.target.checked ? 0 : 1;
    commitConfigNow(
      ev.target.checked ? "Saved · Light stays on" : "Saved · Light off while moving"
    );
  });

  // DPI stepper
  $("btnDpiMinus").addEventListener("click", () =>
    setStageDpi(currentConfig.dpiValues[selectedDpiStage] - DPI_STEP, false)
  );
  $("btnDpiPlus").addEventListener("click", () =>
    setStageDpi(currentConfig.dpiValues[selectedDpiStage] + DPI_STEP, false)
  );
  $("inputDpiValue").addEventListener("change", (ev) => setStageDpi(ev.target.value, true));

  // Performance inputs
  $("inputSleepMin").addEventListener("change", (ev) => {
    currentConfig.sleepLightMin = Math.max(0, Math.min(100, parseInt(ev.target.value, 10) || 0));
    ev.target.value = String(currentConfig.sleepLightMin);
    commitConfigNow("Saved · Sleep timer");
  });
  $("inputKeyRespond").addEventListener("change", (ev) => {
    currentConfig.keyRespond = Math.max(0, Math.min(255, parseInt(ev.target.value, 10) || 0));
    ev.target.value = String(currentConfig.keyRespond);
    commitConfigNow("Saved · Debounce");
  });
  $("toggleWakeup").addEventListener("change", (ev) => {
    currentConfig.wakeupFlag = ev.target.checked ? 1 : 0;
    commitConfigNow("Saved · Wake mode");
  });
  $("toggleScroll").addEventListener("change", (ev) => {
    currentConfig.scrollFlag = ev.target.checked ? 1 : 0;
    commitConfigNow("Saved · Scroll direction");
  });
  $("toggleLineCorrection").addEventListener("change", (ev) => {
    if (ev.target.checked) currentConfig.sensorFlag |= SENSOR_LINE_CORRECTION_BIT;
    else currentConfig.sensorFlag &= ~SENSOR_LINE_CORRECTION_BIT;
    commitConfigNow("Saved · Angle snapping");
  });
  $("toggleMotionSync").addEventListener("change", (ev) => {
    if (ev.target.checked) currentConfig.sensorFlag |= SENSOR_MOTION_SYNC_BIT;
    else currentConfig.sensorFlag &= ~SENSOR_MOTION_SYNC_BIT;
    commitConfigNow("Saved · Motion sync");
  });

  // Key remapping
  document.querySelectorAll("#keyModRow .pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const bit = Number(pill.dataset.mod);
      customMods ^= bit;
      pill.classList.toggle("is-active", Boolean(customMods & bit));
    });
  });

  $("btnCaptureKey").addEventListener("click", () => {
    if (capturingKey) {
      stopKeyCapture();
      return;
    }
    capturingKey = true;
    $("btnCaptureKey").textContent = "Listening...";
    $("captureHint").textContent = "Press any key combination now (Escape to bind Esc).";
    window.addEventListener("keydown", onCaptureKeyDown, true);
  });

  $("btnApplyCustomKey").addEventListener("click", () => {
    const code2 = parseInt($("selectHidKey").value, 10) || 0;
    const kb = makeKeyBinding(16, customMods, code2, 0);
    applyKeyBinding(kb, describeKeyBinding(kb));
  });

  $("btnResetKeys").addEventListener("click", async () => {
    if (!isEditable()) return;
    setSaveStatus("Resetting keys...", "busy");
    try {
      currentKeys = await manager.resetKeys();
      renderKeys();
      setSaveStatus("Keys reset", "ok");
      toast("All mouse buttons reset to default", "ok");
    } catch (err) {
      setSaveStatus("Error", "err");
      toast(String(err?.message || err), "err");
    }
  });

  // Backup & Restore
  $("btnExportBackup").addEventListener("click", async () => {
    if (!isEditable()) return;
    try {
      const json = await manager.exportBackupJson();
      const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "_");
      downloadJson(json, `gs02pro_backup_${stamp}.json`);
      toast("Backup downloaded", "ok");
    } catch (err) {
      toast(String(err?.message || err), "err");
    }
  });

  $("inputImportBackup").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file || !isEditable()) return;
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      const tx63 = parseBackupRestorePayload(obj);
      setSaveStatus("Restoring backup...", "busy");
      const verified = await manager.restoreBackupPayload(tx63);
      currentConfig = cloneConfig(verified);
      lastCommittedConfig = cloneConfig(verified);
      renderLighting();
      renderPerformance();
      const modeName = LIGHT_MODE_LABELS[normalizeLightMode(verified.lightMode)] || "Updated";
      setSaveStatus(`Restored · ${modeName}`, "ok");
      toast("Backup restored to mouse", "ok");
    } catch (err) {
      setSaveStatus("Restore failed", "err");
      toast(String(err?.message || err), "err");
    }
  });

  $("btnFactoryReset").addEventListener("click", async () => {
    if (!isEditable()) return;
    if (!window.confirm("Restore factory default settings (Wave, 1000 Hz, 400–3200 DPI)?")) {
      return;
    }
    setSaveStatus("Restoring defaults...", "busy");
    try {
      const verified = await manager.restoreFactoryDefaults();
      currentConfig = cloneConfig(verified);
      lastCommittedConfig = cloneConfig(verified);
      renderLighting();
      renderPerformance();
      setSaveStatus("Factory defaults restored", "ok");
      toast("Factory defaults restored", "ok");
    } catch (err) {
      setSaveStatus("Error", "err");
      toast(String(err?.message || err), "err");
    }
  });

  // Periodic battery polling (skips when tab hidden)
  batteryTimer = setInterval(async () => {
    if (document.hidden || demoMode || !manager.isConnected()) return;
    try {
      await manager.readBattery();
      updateHeader(manager.getInfo());
    } catch (_err) {
      // Transient polling error
    }
  }, BATTERY_POLL_MS);
}

async function boot() {
  wireUI();
  bindManagerEvents(manager);
  renderLighting();
  renderPerformance();
  renderKeys();
  updateHeader(manager.getInfo());

  if (!realManager.isSupported()) {
    $("unsupportedBanner").classList.remove("hidden");
    return;
  }

  try {
    await realManager.init();
    if (realManager.isConnected()) {
      await syncFromDevice();
    }
  } catch (err) {
    toast(String(err?.message || err), "err");
  }
}

boot();
