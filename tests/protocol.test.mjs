import assert from "node:assert/strict";
import test from "node:test";

import { GS02WebDeviceManager } from "../js/hid.js";
import {
  PAYLOAD_LEN,
  TARGET_REPORT_ID,
  TARGET_USAGE,
  TARGET_USAGE_PAGE,
  makeKeyBinding,
} from "../js/models.js";
import {
  buildBackupJson,
  buildWriteFromRead,
  calcChecksum,
  decodeAsyncEvent,
  decodeBattery,
  decodeConfig,
  decodeFwInfo,
  decodeMouseKeys,
  decodeVersion,
  encodeConfigWrite,
  encodeMouseKeysWrite,
  parseBackupRestorePayload,
  parseHex,
  validateTxPayload,
  verifyRxChecksum,
} from "../js/protocol.js";

// Recorded live 63-byte payloads (excluding Report ID 0xF0) from A8A5:2255
const RX_04 = parseHex(
  "04 01 D4 22 00 00 00 59 2E 4A 2E 58 2E 2D 2E 32 2E 30 2E 32 2E 36 2E " +
    "30 2E 33 2E 32 2E 30 2E 56 2E 32 2E 32 2E 30 2E 31 00 00 00 00 00 00 00 " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
);
const RX_30 = parseHex(
  "30 01 00 00 00 00 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
);
const RX_52 = parseHex(
  "52 01 1F 1A 00 00 00 19 32 30 32 36 30 33 32 34 31 36 35 37 30 30 2D 45 " +
    "37 56 32 2D 33 33 31 31 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
);
const RX_08 = parseHex(
  "08 01 07 20 00 00 00 20 01 00 00 20 02 00 00 20 04 00 00 20 08 00 00 20 " +
    "10 00 00 21 55 00 00 21 38 01 00 21 38 FF 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
);
const RX_0E = parseHex(
  "0E 01 EC 2E 00 00 00 00 00 04 06 02 90 01 20 03 B0 04 40 06 60 09 80 0C " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 0F 00 11 00 00 00 00 00 00 00 00 00"
);
const TX_0F_EXPECTED = parseHex(
  "0F 01 00 2F 00 00 00 00 00 04 06 02 90 01 20 03 B0 04 40 06 60 09 80 0C " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 0F 00 11 00 00 00 00 00 00 00 00 00"
);
const RX_0F_ACK = parseHex(
  "0F 01 FE 2F 00 00 00 00 00 04 06 02 90 01 20 03 B0 04 40 06 60 09 80 0C " +
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
    "00 00 00 0F 00 11 00 00 00 00 00 00 00 00 00"
);

test("recorded checksums and decoders match live baseline", () => {
  assert.equal(calcChecksum(RX_04), 0xd4);
  assert.equal(calcChecksum(RX_30), 0x00);
  assert.equal(calcChecksum(RX_52), 0x1f);
  assert.equal(calcChecksum(RX_08), 0x07);
  assert.equal(calcChecksum(RX_0E), 0xec);
  assert.equal(calcChecksum(RX_0F_ACK), 0xfe);

  assert.equal(verifyRxChecksum(RX_0E), true);
  assert.equal(verifyRxChecksum(RX_0F_ACK), true);

  assert.equal(decodeVersion(RX_04), "Y.J.X.-.2.0.2.6.0.3.2.0.V.2.2.0.1");
  assert.equal(decodeFwInfo(RX_52), "20260324165700-E7V2-3311");
  assert.deepEqual(decodeBattery(RX_30), { percent: 100, charging: false });

  const cfg = decodeConfig(RX_0E);
  assert.equal(cfg.lightMode, 0);
  assert.equal(cfg.reportRateCode, 4);
  assert.equal(cfg.dpiCount, 6);
  assert.equal(cfg.dpiIndex, 2);
  assert.deepEqual(cfg.dpiValues, [400, 800, 1200, 1600, 2400, 3200]);
  assert.equal(cfg.sleepLightMin, 15);
  assert.equal(cfg.wakeupFlag, 1);
  assert.equal(cfg.moveLightFlag, 1);

  assert.deepEqual(buildWriteFromRead(RX_0E), TX_0F_EXPECTED);
});

test("safety allowlist blocks dangerous opcodes and bad lengths", () => {
  for (const badOp of [0xab, 0x0d, 0x10, 0x91, 0xa0, 0x20, 0x90]) {
    const p = new Uint8Array(PAYLOAD_LEN);
    p[0] = badOp;
    p[1] = 0x01;
    assert.throws(() => validateTxPayload(p), /SAFETY BLOCK/);
  }
  assert.throws(() => validateTxPayload(new Uint8Array(62)), /SAFETY BLOCK/);
  assert.throws(() => validateTxPayload(new Uint8Array(64)), /SAFETY BLOCK/);
});

test("encodeConfigWrite preserves P[7], P[24..46], P[54..62], and unknown P[49] bits", () => {
  const base = new Uint8Array(RX_0E);
  base[7] = 0xaa;
  for (let i = 24; i <= 46; i++) base[i] = i;
  base[49] = 0xc5; // unknown bits outside 0x30 mask
  for (let i = 54; i <= 62; i++) base[i] = 0xa0 + (i - 54);

  const cfg = decodeConfig(base);
  cfg.lightMode = 4;
  cfg.moveLightFlag = 0;
  cfg.sensorFlag = 0x30;
  cfg.dpiValues = [100, 800, 1600, 3200, 50000, 6400];

  const tx = encodeConfigWrite(cfg, base);
  validateTxPayload(tx);
  assert.equal(tx[0], 0x0f);
  assert.equal(tx[7], 0xaa);
  assert.deepEqual(tx.slice(24, 47), base.slice(24, 47));
  assert.deepEqual(tx.slice(54, 63), base.slice(54, 63));
  assert.equal(tx[49], (0xc5 & ~0x30) | 0x30);
  assert.equal(tx[8], 4);
  assert.equal(tx[53], 0x10);
  assert.deepEqual(decodeConfig(tx).dpiValues, [200, 800, 1600, 3200, 24000, 6400]);
});

test("encodeMouseKeysWrite locks Left Click slot 0 and preserves slots 5..7", () => {
  const keys = decodeMouseKeys(RX_08);
  assert.equal(keys.length, 8);
  keys[0] = makeKeyBinding(16, 1, 6, 0); // Attempt to overwrite Left Click
  keys[3] = makeKeyBinding(16, 1, 6, 0); // Remap Back -> Copy

  const tx = encodeMouseKeysWrite(keys, RX_08);
  validateTxPayload(tx);
  const out = decodeMouseKeys(tx);
  assert.deepEqual(out[0], makeKeyBinding(32, 1, 0, 0)); // Locked!
  assert.deepEqual(out[3], makeKeyBinding(16, 1, 6, 0)); // Copy
  assert.deepEqual(out[5], makeKeyBinding(33, 85, 0, 0)); // DPI Cycle preserved
  assert.deepEqual(out[6], makeKeyBinding(33, 56, 1, 0)); // Scroll Up preserved
  assert.deepEqual(out[7], makeKeyBinding(33, 56, 255, 0)); // Scroll Down preserved
});

test("decodeAsyncEvent decodes recorded 0xED online/offline and 0xFA packets", () => {
  const edOn = new Uint8Array(PAYLOAD_LEN);
  edOn.set([0xed, 0x00, 0x06, 0x03, 0x00, 0x00, 0x00, 0x02, 0x01]);
  const evOn = decodeAsyncEvent(edOn);
  assert.equal(evOn?.name, "mouse_status");
  assert.equal(evOn?.data.status, 2);
  assert.equal(evOn?.data.online, true);

  const edOff = new Uint8Array(PAYLOAD_LEN);
  edOff.set([0xed, 0x00, 0x05, 0x03, 0x00, 0x00, 0x00, 0x01, 0x01]);
  const evOff = decodeAsyncEvent(edOff);
  assert.equal(evOff?.name, "mouse_status");
  assert.equal(evOff?.data.status, 1);
  assert.equal(evOff?.data.online, false);

  const fa = new Uint8Array(PAYLOAD_LEN);
  fa[0] = 0xfa;
  fa[8] = 3;
  fa[9] = 4;
  assert.deepEqual(decodeAsyncEvent(fa)?.data.dpiStage, 3);
  fa[8] = 0xd0;
  assert.equal(decodeAsyncEvent(fa), null);
});

test("backup JSON export and import roundtrip is 64-byte desktop compatible", () => {
  const json = buildBackupJson(RX_0E, {
    vid: 0xa8a4,
    pid: 0x2255,
    transport: "wired",
    product: "EWEADN GS02 PRO",
  });
  assert.ok(json.raw_rx_hex.startsWith("F0 0E "));
  assert.ok(json.restore_tx_hex.startsWith("F0 0F "));
  assert.equal(parseHex(json.raw_rx_hex).length, 64);

  const tx63 = parseBackupRestorePayload(json);
  assert.deepEqual(tx63, TX_0F_EXPECTED);
});

class FakeHIDDevice {
  constructor(vendorId, productId = 0x2255) {
    this.vendorId = vendorId;
    this.productId = productId;
    this.productName = "EWEADN GS02 PRO";
    this.opened = false;
    this.collections = [{ usagePage: TARGET_USAGE_PAGE, usage: TARGET_USAGE }];
    this._listeners = new Map();
    this.current0e = new Uint8Array(RX_0E);
  }
  addEventListener(name, fn) {
    if (!this._listeners.has(name)) this._listeners.set(name, new Set());
    this._listeners.get(name).add(fn);
  }
  removeEventListener(name, fn) {
    this._listeners.get(name)?.delete(fn);
  }
  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }
  emitReport(p63) {
    const data = new DataView(p63.buffer, p63.byteOffset, p63.byteLength);
    for (const fn of this._listeners.get("inputreport") || []) {
      fn({ reportId: TARGET_REPORT_ID, data });
    }
  }
  async sendReport(reportId, data) {
    assert.equal(reportId, TARGET_REPORT_ID);
    const op = data[0];
    let rx = new Uint8Array(PAYLOAD_LEN);
    if (op === 0x04) rx = new Uint8Array(RX_04);
    else if (op === 0x52) rx = new Uint8Array(RX_52);
    else if (op === 0x30) rx = new Uint8Array(RX_30);
    else if (op === 0x0e) rx = new Uint8Array(this.current0e);
    else if (op === 0x0f) {
      rx = new Uint8Array(data);
      rx[2] = calcChecksum(rx);
      this.current0e = new Uint8Array(rx);
      this.current0e[0] = 0x0e;
      this.current0e[3] = 0x2e;
      this.current0e[2] = calcChecksum(this.current0e);
    }
    queueMicrotask(() => this.emitReport(rx));
  }
}

class FakeHIDApi {
  constructor(initial = []) {
    this._devices = [...initial];
    this._listeners = new Map();
  }
  addEventListener(name, fn) {
    if (!this._listeners.has(name)) this._listeners.set(name, new Set());
    this._listeners.get(name).add(fn);
  }
  async getDevices() {
    return [...this._devices];
  }
  async requestDevice() {
    return [...this._devices];
  }
  emitDisconnect(device) {
    this._devices = this._devices.filter((d) => d !== device);
    for (const fn of this._listeners.get("disconnect") || []) {
      fn({ device });
    }
  }
}

test("GS02WebDeviceManager handles wired unplug -> disconnected -> 0xED online/offline", async () => {
  const wired = new FakeHIDDevice(0xa8a4);
  const dongle = new FakeHIDDevice(0xa8a5);
  const hidApi = new FakeHIDApi([wired, dongle]);

  const mgr = new GS02WebDeviceManager({ hidApi, retryBackoffMs: 0 });
  const seen = [];
  mgr.on("connected", (e) => seen.push(`connected:${e.transport}`));
  mgr.on("disconnected", () => seen.push("disconnected"));

  await mgr.init();
  assert.equal(mgr.isConnected(), true);
  assert.equal(mgr.getInfo().transport, "wired");

  // Unplug wired while dongle remains authorized -> must show Disconnected (not cached 2.4G)
  hidApi.emitDisconnect(wired);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mgr.isConnected(), false);
  assert.equal(mgr.getInfo().transport, "disconnected");

  // Solicited 0x0E (P[1] === 0x01) must NOT trigger false RF online
  const solicited0e = new Uint8Array(RX_0E);
  solicited0e[1] = 0x01;
  dongle.emitReport(solicited0e);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mgr.isConnected(), false);

  // Dongle pushes 0xED online (P[7] === 0x02) -> immediately connects on 2.4G
  const edOn = new Uint8Array(PAYLOAD_LEN);
  edOn.set([0xed, 0x00, 0x06, 0x03, 0x00, 0x00, 0x00, 0x02, 0x01]);
  dongle.emitReport(edOn);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(mgr.isConnected(), true);
  assert.equal(mgr.getInfo().transport, "dongle");

  // Dongle pushes 0xED offline (P[7] === 0x01) -> drops back to Disconnected
  const edOff = new Uint8Array(PAYLOAD_LEN);
  edOff.set([0xed, 0x00, 0x05, 0x03, 0x00, 0x00, 0x00, 0x01, 0x01]);
  dongle.emitReport(edOff);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mgr.isConnected(), false);
  assert.equal(mgr.getInfo().transport, "disconnected");

  // Unsolicited 0x0E sync (P[1] === 0x00) -> fallback link-up reconnects on 2.4G
  const unsolicited0e = new Uint8Array(RX_0E);
  unsolicited0e[1] = 0x00;
  dongle.emitReport(unsolicited0e);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(mgr.isConnected(), true);
  assert.equal(mgr.getInfo().transport, "dongle");

  assert.ok(seen.includes("connected:wired"));
  assert.ok(seen.includes("disconnected"));
  assert.ok(seen.includes("connected:dongle"));
  await mgr.disconnect();
});
