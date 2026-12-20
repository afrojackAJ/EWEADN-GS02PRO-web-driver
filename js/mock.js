/**
 * In-memory mock device manager for Demo Mode (no WebHID hardware needed).
 */

import {
  cloneConfig,
  defaultMouseKeysClone,
  factoryDefaultConfig,
} from "./models.js";
import { buildBackupJson, decodeConfig, encodeConfigWrite, makeCmd } from "./protocol.js";

export class MockWebDeviceManager {
  constructor() {
    this._config = factoryDefaultConfig();
    this._keys = defaultMouseKeysClone();
    this._info = {
      connected: true,
      transport: "mock",
      vid: 0xa8a4,
      pid: 0x2255,
      product: "EWEADN GS02 PRO",
      versionStr: "DEMO-MOCK",
      firmwareStr: "20260324165700-E7V2-3311",
      batteryPercent: 86,
      charging: false,
    };
    this._listeners = new Map();
  }

  isSupported() {
    return true;
  }

  on(event, handler) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this._listeners.get(event)?.delete(handler);
  }

  _emit(event, payload = {}) {
    const handlers = this._listeners.get(event);
    if (!handlers) return;
    for (const fn of handlers) fn(payload);
  }

  getInfo() {
    return { ...this._info };
  }

  isConnected() {
    return this._info.connected;
  }

  async init() {
    this._emit("connected", { transport: "mock", info: this.getInfo() });
    return this.getInfo();
  }

  async requestDevice(_transport = "auto") {
    return this.getInfo();
  }

  getAuthorizedTransports() {
    return { wired: true, dongle: true };
  }

  async readBattery() {
    return { percent: this._info.batteryPercent, charging: this._info.charging };
  }

  async readConfig() {
    return cloneConfig(this._config);
  }

  async writeConfig(cfg) {
    const base = makeCmd(0x0e, 0x2e);
    const tx = encodeConfigWrite(cfg, base);
    const decoded = decodeConfig(tx);
    decoded.rawRxBytes = null;
    this._config = cloneConfig(decoded);
    return cloneConfig(this._config);
  }

  async readKeys() {
    return this._keys.map((k) => ({ ...k }));
  }

  async writeKeys(keys) {
    const next = defaultMouseKeysClone();
    next[0] = { type: 32, code1: 1, code2: 0, code3: 0 };
    for (let i = 1; i < 5; i++) {
      if (keys[i]) next[i] = { ...keys[i] };
    }
    this._keys = next;
    return this._keys.map((k) => ({ ...k }));
  }

  async resetKeys() {
    this._keys = defaultMouseKeysClone();
    return this._keys.map((k) => ({ ...k }));
  }

  async restoreBackupPayload(tx63) {
    const decoded = decodeConfig(tx63);
    decoded.rawRxBytes = null;
    this._config = cloneConfig(decoded);
    return cloneConfig(this._config);
  }

  async restoreFactoryDefaults() {
    this._config = factoryDefaultConfig();
    return cloneConfig(this._config);
  }

  async exportBackupJson() {
    const base = makeCmd(0x0e, 0x2e);
    const tx = encodeConfigWrite(this._config, base);
    tx[0] = 0x0e;
    tx[3] = 0x2e;
    return buildBackupJson(tx, this.getInfo());
  }

  async disconnect() {
    this._info.connected = false;
    this._emit("disconnected", { previousTransport: "mock" });
  }
}
