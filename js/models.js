/**
 * Shared protocol constants, data models, and keycode catalog for EWEADN GS02 PRO WebHID.
 * Ported directly from src/gs02_rgb/models.py (verified on E7V2-3311 firmware).
 */

export const ALLOWED_VIDS = Object.freeze({
  0xa8a4: "wired",
  0xa8a5: "dongle",
});
export const ALLOWED_PID = 0x2255;
export const TARGET_USAGE_PAGE = 0xff01;
export const TARGET_USAGE = 0x0010;
export const TARGET_REPORT_ID = 0xf0;
export const PAYLOAD_LEN = 63;
export const REPORT_LEN = 64;

export const READ_ONLY_OPCODES = new Set([0x04, 0x08, 0x0e, 0x30, 0x52]);
export const WRITE_OPCODES = new Set([0x09, 0x0f]);
export const ALLOWED_OPCODES = new Set([...READ_ONLY_OPCODES, ...WRITE_OPCODES]);

export const DPI_STAGE_COLORS = Object.freeze([
  { hex: "#FF3B30", name: "Red" },
  { hex: "#34C759", name: "Green" },
  { hex: "#0A84FF", name: "Blue" },
  { hex: "#32D2E6", name: "Cyan" },
  { hex: "#FFD60A", name: "Yellow" },
  { hex: "#BF5AF2", name: "Purple" },
]);

export const DPI_MIN = 200;
export const DPI_MAX = 24000;
export const DPI_STEP = 50;
export const DPI_STAGE_COUNT_MAX = 6;
export const DPI_PRESETS = Object.freeze([400, 800, 1200, 1600, 2400, 3200, 6400, 12000]);

export const REPORT_RATES = Object.freeze([
  { code: 1, hz: 125 },
  { code: 2, hz: 250 },
  { code: 3, hz: 500 },
  { code: 4, hz: 1000 },
]);

export const LOD_OPTIONS = Object.freeze([
  { value: 0, label: "Default" },
  { value: 3, label: "0.7 mm" },
  { value: 1, label: "1.0 mm" },
  { value: 2, label: "2.0 mm" },
]);

export const SENSOR_LINE_CORRECTION_BIT = 0x10;
export const SENSOR_MOTION_SYNC_BIT = 0x20;

export const LightMode = Object.freeze({
  WAVE: 0,
  NEON: 1,
  TOURING_FLASH: 2,
  YOYO_BALL: 3,
  UNIDIRECTIONAL: 4,
  CIRCULAR_BREATHING: 5,
  OFF: 6,
});

export const LIGHT_MODE_META = Object.freeze([
  { id: LightMode.OFF, label: "Off", desc: "Strip disabled" },
  { id: LightMode.WAVE, label: "Wave", desc: "Animated wave / breathing effect" },
  { id: LightMode.NEON, label: "Neon Cycle", desc: "7-color breathing / color cycle" },
  { id: LightMode.TOURING_FLASH, label: "Touring Flash", desc: "Left-right 7-color scan" },
  { id: LightMode.YOYO_BALL, label: "Yo-Yo Multicolor", desc: "Multiple colors lit simultaneously" },
  { id: LightMode.UNIDIRECTIONAL, label: "Unidirectional Scan", desc: "Right-to-left 7-color scan" },
  { id: LightMode.CIRCULAR_BREATHING, label: "Circular Breathing", desc: "Slow single-color breathing cycle" },
]);

export const LIGHT_MODE_LABELS = Object.freeze(
  Object.fromEntries(LIGHT_MODE_META.map((m) => [m.id, m.label]))
);

export const LIGHT_MODE_NAMES = Object.freeze({
  0: "wave",
  1: "neonLight",
  2: "touringFlash",
  3: "yoyoBall",
  4: "unidirectionalFlashing",
  5: "circularBreathing",
  6: "off",
  7: "red",
  8: "green",
  9: "blue",
  10: "yellow",
  11: "cyan",
  12: "purple",
  13: "white",
});

export function normalizeLightMode(mode) {
  const m = Number.isFinite(Number(mode)) ? Math.trunc(Number(mode)) : 0;
  if (m < 0) return LightMode.WAVE;
  if (m >= 6) return LightMode.OFF;
  return m;
}

export function factoryDefaultConfig() {
  return {
    lightMode: 0,
    moveLightFlag: 1,
    reportRateCode: 4,
    dpiCount: 6,
    dpiIndex: 2,
    dpiValues: [400, 800, 1200, 1600, 2400, 3200],
    scrollFlag: 0,
    lodValue: 0,
    sensorFlag: 0,
    keyRespond: 0,
    sleepLightMin: 15,
    highspeedMode: 0,
    wakeupFlag: 1,
    rawRxBytes: null,
  };
}

export function cloneConfig(cfg) {
  return {
    lightMode: cfg.lightMode,
    moveLightFlag: cfg.moveLightFlag,
    reportRateCode: cfg.reportRateCode,
    dpiCount: cfg.dpiCount,
    dpiIndex: cfg.dpiIndex,
    dpiValues: [...cfg.dpiValues],
    scrollFlag: cfg.scrollFlag,
    lodValue: cfg.lodValue,
    sensorFlag: cfg.sensorFlag,
    keyRespond: cfg.keyRespond,
    sleepLightMin: cfg.sleepLightMin,
    highspeedMode: cfg.highspeedMode,
    wakeupFlag: cfg.wakeupFlag,
    rawRxBytes: cfg.rawRxBytes ? new Uint8Array(cfg.rawRxBytes) : null,
  };
}

export function normalizeConfigConstraints(cfg) {
  const next = cloneConfig(cfg);
  next.lightMode = normalizeLightMode(next.lightMode);
  next.moveLightFlag = next.moveLightFlag ? 1 : 0;
  next.reportRateCode = Math.max(1, Math.min(4, Math.trunc(Number(next.reportRateCode) || 4)));
  next.dpiCount = Math.max(1, Math.min(6, Math.trunc(Number(next.dpiCount) || 6)));
  next.dpiIndex = Math.max(1, Math.min(next.dpiCount, Math.trunc(Number(next.dpiIndex) || 1)));
  const vals = Array.isArray(next.dpiValues) && next.dpiValues.length ? [...next.dpiValues] : [800];
  while (vals.length < 6) vals.push(vals[vals.length - 1]);
  next.dpiValues = vals.slice(0, 6).map((v) => {
    const n = Math.round((Number(v) || DPI_MIN) / DPI_STEP) * DPI_STEP;
    return Math.max(DPI_MIN, Math.min(DPI_MAX, n));
  });
  next.scrollFlag = next.scrollFlag ? 1 : 0;
  next.lodValue = Number(next.lodValue) & 0xff;
  next.sensorFlag = Number(next.sensorFlag) & 0xff;
  next.keyRespond = Math.max(0, Math.min(255, Math.trunc(Number(next.keyRespond) || 0)));
  next.sleepLightMin = Math.max(0, Math.min(100, Math.trunc(Number(next.sleepLightMin) || 0)));
  next.highspeedMode = next.highspeedMode ? 1 : 0;
  next.wakeupFlag = next.wakeupFlag ? 1 : 0;
  return next;
}

export function configsEqual(a, b) {
  if (!a || !b) return false;
  if (
    a.lightMode !== b.lightMode ||
    a.moveLightFlag !== b.moveLightFlag ||
    a.reportRateCode !== b.reportRateCode ||
    a.dpiCount !== b.dpiCount ||
    a.dpiIndex !== b.dpiIndex ||
    a.scrollFlag !== b.scrollFlag ||
    a.lodValue !== b.lodValue ||
    a.sensorFlag !== b.sensorFlag ||
    a.keyRespond !== b.keyRespond ||
    a.sleepLightMin !== b.sleepLightMin ||
    a.highspeedMode !== b.highspeedMode ||
    a.wakeupFlag !== b.wakeupFlag
  ) {
    return false;
  }
  if (!Array.isArray(a.dpiValues) || !Array.isArray(b.dpiValues)) return false;
  for (let i = 0; i < 6; i++) {
    if (a.dpiValues[i] !== b.dpiValues[i]) return false;
  }
  return true;
}

// ----------------------------------------------------------------------
// Key Remapping Models & E-HUB Verified Keycode Catalog (0x08 / 0x09)
// ----------------------------------------------------------------------

export const KEY_SLOT_LABELS = Object.freeze([
  "Left Click",
  "Right Click",
  "Middle Click",
  "Back (Side 4)",
  "Forward (Side 5)",
]);

export function makeKeyBinding(type = 32, code1 = 0, code2 = 0, code3 = 0) {
  return {
    type: type & 0xff,
    code1: code1 & 0xff,
    code2: code2 & 0xff,
    code3: code3 & 0xff,
  };
}

export function cloneKeyBinding(kb) {
  return makeKeyBinding(kb.type, kb.code1, kb.code2, kb.code3);
}

export function keyBindingsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].type !== b[i].type ||
      a[i].code1 !== b[i].code1 ||
      a[i].code2 !== b[i].code2 ||
      a[i].code3 !== b[i].code3
    ) {
      return false;
    }
  }
  return true;
}

export const DEFAULT_MOUSE_KEYS = Object.freeze([
  Object.freeze({ type: 32, code1: 1, code2: 0, code3: 0 }),    // 0: Left Click (locked)
  Object.freeze({ type: 32, code1: 2, code2: 0, code3: 0 }),    // 1: Right Click
  Object.freeze({ type: 32, code1: 4, code2: 0, code3: 0 }),    // 2: Middle Click
  Object.freeze({ type: 32, code1: 8, code2: 0, code3: 0 }),    // 3: Back
  Object.freeze({ type: 32, code1: 16, code2: 0, code3: 0 }),   // 4: Forward
  Object.freeze({ type: 33, code1: 85, code2: 0, code3: 0 }),   // 5: DPI Cycle (preserved)
  Object.freeze({ type: 33, code1: 56, code2: 1, code3: 0 }),   // 6: Scroll Up (preserved)
  Object.freeze({ type: 33, code1: 56, code2: 255, code3: 0 }), // 7: Scroll Down (preserved)
]);

export function defaultMouseKeysClone() {
  return DEFAULT_MOUSE_KEYS.map((k) => cloneKeyBinding(k));
}

export const HID_KEY_CODES = Object.freeze([
  ...Array.from({ length: 26 }, (_, i) => ({
    name: String.fromCharCode(65 + i),
    code: 4 + i,
  })),
  { name: "1", code: 30 }, { name: "2", code: 31 }, { name: "3", code: 32 },
  { name: "4", code: 33 }, { name: "5", code: 34 }, { name: "6", code: 35 },
  { name: "7", code: 36 }, { name: "8", code: 37 }, { name: "9", code: 38 },
  { name: "0", code: 39 },
  { name: "Enter", code: 40 }, { name: "Esc", code: 41 }, { name: "Backspace", code: 42 },
  { name: "Tab", code: 43 }, { name: "Space", code: 44 },
  { name: "-", code: 45 }, { name: "=", code: 46 }, { name: "[", code: 47 },
  { name: "]", code: 48 }, { name: "\\", code: 49 }, { name: ";", code: 51 },
  { name: "'", code: 52 }, { name: "`", code: 53 }, { name: ",", code: 54 },
  { name: ".", code: 55 }, { name: "/", code: 56 },
  ...Array.from({ length: 12 }, (_, i) => ({ name: `F${i + 1}`, code: 58 + i })),
  { name: "PrintScreen", code: 70 }, { name: "Pause", code: 72 }, { name: "Insert", code: 73 },
  { name: "Home", code: 74 }, { name: "PageUp", code: 75 }, { name: "Delete", code: 76 },
  { name: "End", code: 77 }, { name: "PageDown", code: 78 },
  { name: "Right", code: 79 }, { name: "Left", code: 80 }, { name: "Down", code: 81 },
  { name: "Up", code: 82 },
]);

const _HID_NAME_BY_CODE = new Map(HID_KEY_CODES.map((k) => [k.code, k.name]));

export const WEB_CODE_TO_HID = Object.freeze({
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`Key${String.fromCharCode(65 + i)}`, 4 + i])),
  Digit1: 30, Digit2: 31, Digit3: 32, Digit4: 33, Digit5: 34,
  Digit6: 35, Digit7: 36, Digit8: 37, Digit9: 38, Digit0: 39,
  Enter: 40, NumpadEnter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44,
  Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49,
  Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 58 + i])),
  PrintScreen: 70, Pause: 72, Insert: 73, Home: 74, PageUp: 75, Delete: 76,
  End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
});

export const KEY_PRESET_CATEGORIES = Object.freeze({
  "Mouse & DPI": [
    { label: "Right Click", tuple: [32, 2, 0, 0] },
    { label: "Middle Click", tuple: [32, 4, 0, 0] },
    { label: "Back", tuple: [32, 8, 0, 0] },
    { label: "Forward", tuple: [32, 16, 0, 0] },
    { label: "Scroll Up", tuple: [33, 56, 1, 0] },
    { label: "Scroll Down", tuple: [33, 56, 255, 0] },
    { label: "DPI Cycle", tuple: [33, 85, 0, 0] },
    { label: "Fire Key", tuple: [33, 97, 0, 0] },
    { label: "Disabled", tuple: [16, 0, 0, 0] },
  ],
  "Media & System": [
    { label: "Play / Pause", tuple: [48, 205, 0, 0] },
    { label: "Mute", tuple: [48, 226, 0, 0] },
    { label: "Volume Up", tuple: [48, 233, 0, 0] },
    { label: "Volume Down", tuple: [48, 234, 0, 0] },
    { label: "Next Track", tuple: [48, 181, 0, 0] },
    { label: "Prev Track", tuple: [48, 182, 0, 0] },
    { label: "Stop", tuple: [48, 183, 0, 0] },
    { label: "Browser Back", tuple: [48, 36, 2, 0] },
    { label: "Browser Fwd", tuple: [48, 37, 2, 0] },
    { label: "Refresh", tuple: [48, 39, 2, 0] },
    { label: "Browser Home", tuple: [48, 35, 2, 0] },
    { label: "Bright +", tuple: [48, 111, 0, 0] },
    { label: "Bright -", tuple: [48, 112, 0, 0] },
    { label: "Calculator", tuple: [48, 146, 1, 0] },
    { label: "Explorer", tuple: [48, 148, 1, 0] },
  ],
  Shortcuts: [
    { label: "Cut", tuple: [16, 1, 27, 0] },
    { label: "Copy", tuple: [16, 1, 6, 0] },
    { label: "Paste", tuple: [16, 1, 25, 0] },
    { label: "Undo", tuple: [16, 1, 29, 0] },
    { label: "Redo", tuple: [16, 1, 28, 0] },
    { label: "Select All", tuple: [16, 1, 4, 0] },
    { label: "Save", tuple: [16, 1, 22, 0] },
    { label: "Close Tab", tuple: [16, 1, 26, 0] },
    { label: "Reopen Tab", tuple: [16, 3, 23, 0] },
    { label: "Alt + Tab", tuple: [16, 4, 43, 0] },
    { label: "Show Desktop", tuple: [16, 8, 7, 0] },
  ],
});

const _PRESET_NAME_LOOKUP = new Map([["32,1,0,0", "Left Click"]]);
for (const items of Object.values(KEY_PRESET_CATEGORIES)) {
  for (const { label, tuple } of items) {
    const key = tuple.join(",");
    if (!_PRESET_NAME_LOOKUP.has(key)) _PRESET_NAME_LOOKUP.set(key, label);
  }
}

export function describeKeyBinding(kb) {
  const t = kb.type & 0xff;
  const c1 = kb.code1 & 0xff;
  const c2 = kb.code2 & 0xff;
  const c3 = kb.code3 & 0xff;
  const key = `${t},${c1},${c2},${c3}`;
  if (_PRESET_NAME_LOOKUP.has(key)) return _PRESET_NAME_LOOKUP.get(key);
  if (t === 16) {
    const mods = [];
    if (c1 & 0x01 || c1 & 0x10) mods.push("Ctrl");
    if (c1 & 0x02 || c1 & 0x20) mods.push("Shift");
    if (c1 & 0x04 || c1 & 0x40) mods.push("Alt");
    if (c1 & 0x08 || c1 & 0x80) mods.push("Win");
    const keyName = _HID_NAME_BY_CODE.get(c2) || (c2 ? `HID ${c2}` : "");
    if (mods.length && keyName) return [...mods, keyName].join(" + ");
    if (keyName) return keyName;
    if (mods.length) return mods.join(" + ");
    return "Disabled";
  }
  return `Custom (${t}, ${c1}, ${c2})`;
}
