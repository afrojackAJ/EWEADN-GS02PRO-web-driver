/**
 * Pure JS packet codec & safety validator for EWEADN GS02 PRO WebHID (0xFF01 / RID 0xF0).
 * Operates on 63-byte payloads P[0..62] (WebHID manages Report ID 0xF0 separately).
 * Desktop backup JSON helpers emit/accept 64-byte F0-prefixed hex matching GS02PRO.exe.
 */

import {
  ALLOWED_OPCODES,
  DEFAULT_MOUSE_KEYS,
  DPI_MAX,
  DPI_MIN,
  LIGHT_MODE_NAMES,
  PAYLOAD_LEN,
  REPORT_LEN,
  REPORT_RATES,
  SENSOR_LINE_CORRECTION_BIT,
  SENSOR_MOTION_SYNC_BIT,
  TARGET_REPORT_ID,
  makeKeyBinding,
  normalizeLightMode,
} from "./models.js";

const _KNOWN_SENSOR_MASK = SENSOR_LINE_CORRECTION_BIT | SENSOR_MOTION_SYNC_BIT;
const _RATE_HZ_BY_CODE = new Map(REPORT_RATES.map((r) => [r.code, r.hz]));

export function fmtHex(bytes) {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).toUpperCase().padStart(2, "0")).join(" ");
}

export function parseHex(text) {
  const cleaned = String(text || "")
    .replace(/,/g, " ")
    .replace(/0x/gi, "")
    .trim();
  if (!cleaned) return new Uint8Array(0);
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1 && parts[0].length > 2) {
    const hex = parts[0];
    if (hex.length % 2 !== 0) throw new Error("Odd-length hex string");
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
      const val = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      if (Number.isNaN(val)) throw new Error(`Invalid hex byte at offset ${i}`);
      out[i] = val;
    }
    return out;
  }
  const out = new Uint8Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const val = parseInt(parts[i], 16);
    if (Number.isNaN(val) || val < 0 || val > 255) {
      throw new Error(`Invalid hex byte: ${parts[i]}`);
    }
    out[i] = val;
  }
  return out;
}

export function calcChecksum(p63) {
  if (!p63 || p63.length < 4) {
    throw new Error(`Expected payload of at least 4 bytes, got ${p63 ? p63.length : 0}`);
  }
  const len = p63[3];
  if (len === 0) return 0;
  const end = Math.min(p63.length, 7 + len);
  let sum = 0;
  for (let i = 3; i < end; i++) sum += p63[i];
  return sum & 0xff;
}

export function verifyRxChecksum(p63) {
  if (!(p63 instanceof Uint8Array) || p63.length !== PAYLOAD_LEN) return false;
  return p63[2] === calcChecksum(p63);
}

export function validateTxPayload(p63) {
  if (!(p63 instanceof Uint8Array) || p63.length !== PAYLOAD_LEN) {
    throw new Error(
      `SAFETY BLOCK: expected ${PAYLOAD_LEN}-byte payload, got ${p63 ? p63.length : 0} bytes`
    );
  }
  const opcode = p63[0];
  if (!ALLOWED_OPCODES.has(opcode)) {
    const allowed = Array.from(ALLOWED_OPCODES)
      .sort((a, b) => a - b)
      .map((x) => `0x${x.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(", ");
    throw new Error(
      `SAFETY BLOCK: opcode 0x${opcode.toString(16).toUpperCase().padStart(2, "0")} is not in allowlist [${allowed}]`
    );
  }
}

export function makeCmd(opcode, length = 0) {
  const p = new Uint8Array(PAYLOAD_LEN);
  p[0] = opcode & 0xff;
  p[1] = 0x01;
  p[2] = 0x00;
  p[3] = length & 0xff;
  validateTxPayload(p);
  return p;
}

function _decodeAsciiField(bytes, start, end) {
  let out = "";
  const hi = Math.min(bytes.length, end);
  for (let i = start; i < hi; i++) {
    const b = bytes[i];
    if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
  }
  return out.trim();
}

export function decodeVersion(p63) {
  if (!p63 || p63.length < 47) throw new Error("Invalid 0x04 version payload");
  return _decodeAsciiField(p63, 7, 47);
}

export function decodeFwInfo(p63) {
  if (!p63 || p63.length < 9) throw new Error("Invalid 0x52 firmware info payload");
  const fwLen = p63[7];
  return _decodeAsciiField(p63, 8, 8 + fwLen);
}

export function decodeBattery(p63) {
  if (!p63 || p63.length < 9) throw new Error("Invalid 0x30 battery payload");
  const percent = Math.max(0, Math.min(100, p63[7]));
  const charging = p63[8] === 1;
  return { percent, charging };
}

export function decodeConfig(p63) {
  if (!p63 || p63.length !== PAYLOAD_LEN) {
    throw new Error(`Invalid 0x0E config payload length: ${p63 ? p63.length : 0}`);
  }
  const dpiValues = [];
  for (let i = 0; i < 6; i++) {
    const off = 12 + 2 * i;
    dpiValues.push(p63[off] | (p63[off + 1] << 8));
  }
  const dpiCount = Math.max(1, Math.min(6, p63[10]));
  const dpiIndex = Math.max(1, Math.min(dpiCount, p63[11]));
  const reportRateCode = Math.max(1, Math.min(4, p63[9]));
  const p53 = p63[53];
  return {
    lightMode: normalizeLightMode(p63[8]),
    moveLightFlag: p53 & 0x0f ? 1 : 0,
    reportRateCode,
    dpiCount,
    dpiIndex,
    dpiValues,
    scrollFlag: p63[47] ? 1 : 0,
    lodValue: p63[48] & 0xff,
    sensorFlag: p63[49] & 0xff,
    keyRespond: Math.max(0, Math.min(255, p63[50])),
    sleepLightMin: Math.max(0, Math.min(100, p63[51])),
    highspeedMode: p63[52] ? 1 : 0,
    wakeupFlag: (p53 >> 4) & 0x0f ? 1 : 0,
    rawRxBytes: new Uint8Array(p63),
  };
}

export function buildWriteFromRead(rx0e63) {
  if (!rx0e63 || rx0e63.length !== PAYLOAD_LEN) {
    throw new Error("Invalid 0x0E payload length");
  }
  const tx = new Uint8Array(rx0e63);
  tx[0] = 0x0f;
  tx[1] = 0x01;
  tx[2] = 0x00;
  tx[3] = 0x2f;
  tx[4] = 0x00;
  tx[5] = 0x00;
  tx[6] = 0x00;
  validateTxPayload(tx);
  return tx;
}

export function encodeConfigWrite(config, baseRx63) {
  if (!baseRx63 || baseRx63.length !== PAYLOAD_LEN) {
    throw new Error("Invalid baseRx63 length");
  }
  const tx = new Uint8Array(baseRx63);
  tx[0] = 0x0f;
  tx[1] = 0x01;
  tx[2] = 0x00;
  tx[3] = 0x2f;
  tx[4] = 0x00;
  tx[5] = 0x00;
  tx[6] = 0x00;

  tx[8] = normalizeLightMode(config.lightMode);
  tx[9] = Math.max(1, Math.min(4, Math.trunc(Number(config.reportRateCode) || 4)));
  const dpiCount = Math.max(1, Math.min(6, Math.trunc(Number(config.dpiCount) || 6)));
  tx[10] = dpiCount;
  tx[11] = Math.max(1, Math.min(dpiCount, Math.trunc(Number(config.dpiIndex) || 1)));

  const dpiList = Array.isArray(config.dpiValues) && config.dpiValues.length
    ? [...config.dpiValues]
    : [800];
  while (dpiList.length < 6) dpiList.push(dpiList[dpiList.length - 1]);
  for (let i = 0; i < 6; i++) {
    const val = Math.max(DPI_MIN, Math.min(DPI_MAX, Math.trunc(Number(dpiList[i]) || DPI_MIN)));
    tx[12 + 2 * i] = val & 0xff;
    tx[13 + 2 * i] = (val >> 8) & 0xff;
  }

  tx[47] = config.scrollFlag ? 1 : 0;
  tx[48] = Number(config.lodValue) & 0xff;
  tx[49] = (tx[49] & ~_KNOWN_SENSOR_MASK) | (Number(config.sensorFlag) & _KNOWN_SENSOR_MASK);
  tx[50] = Math.max(0, Math.min(255, Math.trunc(Number(config.keyRespond) || 0)));
  tx[51] = Math.max(0, Math.min(100, Math.trunc(Number(config.sleepLightMin) || 0)));
  tx[52] = config.highspeedMode ? 1 : 0;

  const wake = config.wakeupFlag ? 1 : 0;
  const moveLight = config.moveLightFlag ? 1 : 0;
  tx[53] = ((wake & 0x0f) << 4) | (moveLight & 0x0f);

  validateTxPayload(tx);
  return tx;
}

export function decodeMouseKeys(p63) {
  if (!p63 || p63.length !== PAYLOAD_LEN) {
    throw new Error("Invalid 0x08 keymap payload length");
  }
  const keys = [];
  for (let i = 0; i < 8; i++) {
    const off = 7 + 4 * i;
    keys.push(makeKeyBinding(p63[off], p63[off + 1], p63[off + 2], p63[off + 3]));
  }
  return keys;
}

export function encodeMouseKeysWrite(keys, baseRx63 = null) {
  const baseKeys =
    baseRx63 && baseRx63.length === PAYLOAD_LEN
      ? decodeMouseKeys(baseRx63)
      : DEFAULT_MOUSE_KEYS.map((k) => makeKeyBinding(k.type, k.code1, k.code2, k.code3));

  const finalKeys = DEFAULT_MOUSE_KEYS.map((k) => makeKeyBinding(k.type, k.code1, k.code2, k.code3));
  finalKeys[0] = makeKeyBinding(32, 1, 0, 0); // Left Click locked
  for (let i = 1; i < 5; i++) {
    finalKeys[i] = keys && i < keys.length
      ? makeKeyBinding(keys[i].type, keys[i].code1, keys[i].code2, keys[i].code3)
      : baseKeys[i];
  }
  for (let i = 5; i < 8; i++) {
    finalKeys[i] = baseKeys[i];
  }

  const tx = new Uint8Array(PAYLOAD_LEN);
  tx[0] = 0x09;
  tx[1] = 0x01;
  tx[2] = 0x00;
  tx[3] = 0x28;
  for (let i = 0; i < 8; i++) {
    const off = 7 + 4 * i;
    tx[off] = finalKeys[i].type;
    tx[off + 1] = finalKeys[i].code1;
    tx[off + 2] = finalKeys[i].code2;
    tx[off + 3] = finalKeys[i].code3;
  }
  validateTxPayload(tx);
  return tx;
}

export function decodeAsyncEvent(p63) {
  if (!p63 || p63.length < 10) return null;
  const op = p63[0];
  if (op === 0xfa && p63[8] !== 0xd0) {
    return {
      name: "dpi_rate",
      data: {
        dpiIdx: p63[8] - 1,
        dpiStage: p63[8],
        reportRateIdx: p63[9] - 1,
        reportRateCode: p63[9],
        rawHex: fmtHex(p63),
      },
    };
  }
  if (op === 0xed) {
    return {
      name: "mouse_status",
      data: {
        status: p63[7],
        online: p63[7] === 2,
        rawHex: fmtHex(p63),
      },
    };
  }
  if (op === 0x30) {
    const { percent, charging } = decodeBattery(p63);
    return {
      name: "battery",
      data: {
        batteryPercent: percent,
        charging,
        rawHex: fmtHex(p63),
      },
    };
  }
  return null;
}

function _withReportId(p63) {
  const out = new Uint8Array(REPORT_LEN);
  out[0] = TARGET_REPORT_ID;
  out.set(p63, 1);
  return out;
}

function _stripReportId(bytes) {
  if (bytes.length === REPORT_LEN && bytes[0] === TARGET_REPORT_ID) {
    return bytes.slice(1);
  }
  if (bytes.length === PAYLOAD_LEN) {
    return bytes;
  }
  throw new Error(`Expected 63-byte payload or 64-byte 0xF0 report, got ${bytes.length} bytes`);
}

export function buildBackupJson(rx0e63, deviceInfo = {}) {
  if (!rx0e63 || rx0e63.length !== PAYLOAD_LEN) {
    throw new Error("Invalid 0x0E payload length for backup");
  }
  const restoreTx63 = buildWriteFromRead(rx0e63);
  const rx64 = _withReportId(rx0e63);
  const tx64 = _withReportId(restoreTx63);
  const cfg = decodeConfig(rx0e63);
  const expectedCk = calcChecksum(rx0e63);
  const lm = rx0e63[8];
  const rr = rx0e63[9];
  const p53 = rx0e63[53];
  return {
    timestamp: new Date().toISOString(),
    device: {
      vid: deviceInfo.vid || 0,
      pid: deviceInfo.pid || 0,
      transport: deviceInfo.transport || "unknown",
      product: deviceInfo.product || "EWEADN GS02 PRO",
      version_str: deviceInfo.versionStr || "",
      firmware_str: deviceInfo.firmwareStr || "",
    },
    raw_rx_hex: fmtHex(rx64),
    restore_tx_hex: fmtHex(tx64),
    decoded: {
      opcode: `0x${rx0e63[0].toString(16).toUpperCase().padStart(2, "0")}`,
      p2_checksum: `0x${rx0e63[2].toString(16).toUpperCase().padStart(2, "0")}`,
      expected_checksum: `0x${expectedCk.toString(16).toUpperCase().padStart(2, "0")}`,
      checksum_ok: rx0e63[3] === 0 || rx0e63[2] === expectedCk,
      p3_length: rx0e63[3],
      light_mode: lm,
      light_mode_name: LIGHT_MODE_NAMES[lm] || `unknown_${lm}`,
      report_rate_code: rr,
      report_rate_hz: _RATE_HZ_BY_CODE.get(rr) || null,
      dpi_count: cfg.dpiCount,
      dpi_index: cfg.dpiIndex,
      dpi_values: cfg.dpiValues,
      reserved_24_46_hex: fmtHex(rx0e63.slice(24, 47)),
      scroll_flag: cfg.scrollFlag,
      lod_value: cfg.lodValue,
      sensor_flag: cfg.sensorFlag,
      key_respond: cfg.keyRespond,
      sleep_light_min: cfg.sleepLightMin,
      highspeed_mode: cfg.highspeedMode,
      wakeup_flag: cfg.wakeupFlag,
      move_light_flag: cfg.moveLightFlag,
      raw_p53: `0x${p53.toString(16).toUpperCase().padStart(2, "0")}`,
      trailing_54_62_hex: fmtHex(rx0e63.slice(54, 63)),
      raw_rx_hex: fmtHex(rx64),
    },
  };
}

export function parseBackupRestorePayload(jsonObj) {
  if (!jsonObj || typeof jsonObj !== "object") {
    throw new Error("Backup file must be a JSON object");
  }
  if (typeof jsonObj.restore_tx_hex === "string") {
    const raw = parseHex(jsonObj.restore_tx_hex);
    const tx = _stripReportId(raw);
    if (tx[0] !== 0x0f) {
      throw new Error(`Backup restore opcode must be 0x0F, got 0x${tx[0].toString(16).toUpperCase()}`);
    }
    validateTxPayload(tx);
    return tx;
  }
  if (typeof jsonObj.raw_rx_hex === "string") {
    const rx = _stripReportId(parseHex(jsonObj.raw_rx_hex));
    return buildWriteFromRead(rx);
  }
  throw new Error("Backup JSON missing restore_tx_hex and raw_rx_hex");
}
