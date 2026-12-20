/**
 * WebHID device manager for EWEADN GS02 PRO (0xA8A4 wired / 0xA8A5 2.4G dongle).
 * Uses only UsagePage 0xFF01 / Usage 0x0010 / Report ID 0xF0 with strict opcode allowlist.
 * Tracks 2.4G RF-link state via unsolicited 0xED / 0x08 / 0x0E (P[1] === 0x00) dongle reports.
 */

import {
  ALLOWED_PID,
  ALLOWED_VIDS,
  PAYLOAD_LEN,
  TARGET_REPORT_ID,
  TARGET_USAGE,
  TARGET_USAGE_PAGE,
  cloneConfig,
  defaultMouseKeysClone,
  factoryDefaultConfig,
} from "./models.js";
import {
  buildBackupJson,
  decodeAsyncEvent,
  decodeBattery,
  decodeConfig,
  decodeFwInfo,
  decodeMouseKeys,
  decodeVersion,
  encodeConfigWrite,
  encodeMouseKeysWrite,
  fmtHex,
  makeCmd,
  validateTxPayload,
  verifyRxChecksum,
} from "./protocol.js";

export const WEBHID_WIRED_FILTERS = Object.freeze([
  {
    vendorId: 0xa8a4,
    productId: ALLOWED_PID,
    usagePage: TARGET_USAGE_PAGE,
    usage: TARGET_USAGE,
  },
]);

export const WEBHID_DONGLE_FILTERS = Object.freeze([
  {
    vendorId: 0xa8a5,
    productId: ALLOWED_PID,
    usagePage: TARGET_USAGE_PAGE,
    usage: TARGET_USAGE,
  },
]);

export const WEBHID_FILTERS = Object.freeze([
  ...WEBHID_WIRED_FILTERS,
  ...WEBHID_DONGLE_FILTERS,
]);

function _delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function _isMatchingDevice(dev) {
  if (!dev || !Object.prototype.hasOwnProperty.call(ALLOWED_VIDS, dev.vendorId)) return false;
  if (dev.productId !== ALLOWED_PID) return false;
  if (!Array.isArray(dev.collections) || dev.collections.length === 0) return true;
  return dev.collections.some(
    (c) => c.usagePage === TARGET_USAGE_PAGE && c.usage === TARGET_USAGE
  );
}

function _transportFor(dev) {
  return ALLOWED_VIDS[dev.vendorId] || "unknown";
}

function _cloneInfo(info) {
  return { ...info };
}

export class GS02WebDeviceManager {
  constructor(options = {}) {
    this._hidApi =
      options.hidApi !== undefined
        ? options.hidApi
        : typeof navigator !== "undefined" && navigator.hid
          ? navigator.hid
          : null;
    this._retryAttempts = Math.max(1, options.retryAttempts ?? 3);
    this._retryBackoffMs = Math.max(0, options.retryBackoffMs ?? 150);
    this._timeoutMs = Math.max(50, options.timeoutMs ?? 1500);

    this._devices = new Map(); // HIDDevice -> { handler, queue, pending }
    this._activeDevice = null;
    this._dongleRfOnline = null; // null | true | false
    this._lastRx = null;
    this._lastKeysRx = null;
    this._lastConfig = null;
    this._lastKeys = null;
    this._info = this._emptyInfo();
    this._listeners = new Map();
    this._initialized = false;

    this._onHidConnect = (ev) => this._handleDeviceConnect(ev.device);
    this._onHidDisconnect = (ev) => this._handleDeviceDisconnect(ev.device);
  }

  _emptyInfo() {
    return {
      connected: false,
      transport: "disconnected",
      vid: 0,
      pid: 0,
      product: "EWEADN GS02 PRO",
      versionStr: "",
      firmwareStr: "",
      batteryPercent: null,
      charging: false,
    };
  }

  isSupported() {
    return Boolean(this._hidApi && typeof this._hidApi.requestDevice === "function");
  }

  on(event, handler) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this._listeners.get(event)?.delete(handler);
  }

  _emit(event, payload = {}) {
    const handlers = this._listeners.get(event);
    if (!handlers) return;
    for (const fn of handlers) {
      try {
        fn(payload);
      } catch (_err) {
        // Isolate UI handler errors from transport loop
      }
    }
  }

  getInfo() {
    return _cloneInfo(this._info);
  }

  isConnected() {
    return Boolean(this._info.connected && this._activeDevice);
  }

  async init() {
    if (!this.isSupported() || this._initialized) return this.getInfo();
    this._initialized = true;
    this._hidApi.addEventListener?.("connect", this._onHidConnect);
    this._hidApi.addEventListener?.("disconnect", this._onHidDisconnect);
    const existing = await this._hidApi.getDevices();
    for (const dev of existing) {
      if (_isMatchingDevice(dev)) {
        await this._attachDevice(dev);
      }
    }
    await this._refreshActiveDevice();
    return this.getInfo();
  }

  async requestDevice(transport = "auto") {
    if (!this.isSupported()) {
      throw new Error("WebHID is not supported in this browser. Use Chrome, Edge, Brave, or Opera.");
    }
    if (!this._initialized) {
      this._initialized = true;
      this._hidApi.addEventListener?.("connect", this._onHidConnect);
      this._hidApi.addEventListener?.("disconnect", this._onHidDisconnect);
    }
    const filters =
      transport === "wired"
        ? WEBHID_WIRED_FILTERS
        : transport === "dongle"
          ? WEBHID_DONGLE_FILTERS
          : WEBHID_FILTERS;

    // Invoke requestDevice directly inside the user gesture before any await
    const selected = await this._hidApi.requestDevice({ filters });
    const existing = await this._hidApi.getDevices();
    for (const dev of [...(existing || []), ...(selected || [])]) {
      if (_isMatchingDevice(dev)) {
        await this._attachDevice(dev);
      }
    }
    if (transport === "dongle") {
      const { wired } = this._pickDevices();
      if (!wired) {
        this._dongleRfOnline = null;
      }
    }
    await this._refreshActiveDevice();
    return this.getInfo();
  }

  getAuthorizedTransports() {
    const { wired, dongle } = this._pickDevices();
    return { wired: Boolean(wired), dongle: Boolean(dongle) };
  }

  async _attachDevice(dev) {
    if (this._devices.has(dev)) {
      if (!dev.opened) {
        await dev.open();
      }
      return;
    }
    if (!dev.opened) {
      await dev.open();
    }
    const entry = {
      handler: (ev) => this._handleInputReport(dev, ev),
      queue: Promise.resolve(),
      pending: null,
    };
    this._devices.set(dev, entry);
    dev.addEventListener("inputreport", entry.handler);
  }

  async _detachDevice(dev) {
    const entry = this._devices.get(dev);
    if (!entry) return;
    if (entry.pending) {
      clearTimeout(entry.pending.timer);
      entry.pending.reject(new Error("Device disconnected"));
      entry.pending = null;
    }
    dev.removeEventListener?.("inputreport", entry.handler);
    this._devices.delete(dev);
    if (_transportFor(dev) === "dongle") {
      this._dongleRfOnline = null;
    }
    try {
      if (dev.opened) await dev.close();
    } catch (_err) {
      // Already disconnected
    }
  }

  async _handleDeviceConnect(dev) {
    if (!_isMatchingDevice(dev)) return;
    try {
      await this._attachDevice(dev);
      await this._refreshActiveDevice();
    } catch (err) {
      this._emit("error", { message: String(err?.message || err) });
    }
  }

  async _handleDeviceDisconnect(dev) {
    if (!this._devices.has(dev)) return;
    await this._detachDevice(dev);
    await this._refreshActiveDevice();
  }

  _handleInputReport(dev, ev) {
    if (ev.reportId !== TARGET_REPORT_ID) return;
    const raw = ev.data;
    const view =
      raw instanceof DataView
        ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        : raw instanceof Uint8Array
          ? raw
          : new Uint8Array(raw);
    if (view.length !== PAYLOAD_LEN) return;
    const p63 = new Uint8Array(view); // Copy before buffer reuse

    const entry = this._devices.get(dev);
    if (entry && entry.pending) {
      const { expectedOp, resolve, timer } = entry.pending;
      const isMatch =
        (expectedOp === 0x30 && p63[0] === 0x30) ||
        (p63[0] === expectedOp && p63[1] === 0x01);
      if (isMatch) {
        clearTimeout(timer);
        entry.pending = null;
        resolve(p63);
        return;
      }
    }

    // Unsolicited async report
    this._handleAsyncPacket(dev, p63);
  }

  _handleAsyncPacket(dev, p63) {
    const isDongle = _transportFor(dev) === "dongle";
    const decoded = decodeAsyncEvent(p63);

    if (decoded) {
      if (decoded.name === "mouse_status") {
        if (isDongle) {
          const online = Boolean(decoded.data.online);
          const prev = this._dongleRfOnline;
          this._dongleRfOnline = online;
          if (prev !== online) {
            this._emit("mouse_status", decoded.data);
          }
          void this._refreshActiveDevice();
        }
        return;
      }
      if (decoded.name === "dpi_rate") {
        if (isDongle && this._dongleRfOnline === false) {
          this._dongleRfOnline = true;
          void this._refreshActiveDevice();
        }
        this._emit("dpi_rate", decoded.data);
        return;
      }
      if (decoded.name === "battery") {
        if (!isDongle || (this._activeDevice === dev && this._info.transport === "dongle")) {
          this._info.batteryPercent = decoded.data.batteryPercent;
          this._info.charging = decoded.data.charging;
          this._emit("battery", decoded.data);
        }
        return;
      }
    }

    // Unsolicited mouse -> dongle sync on RF link-up (strictly P[1] === 0x00;
    // solicited replies carry P[1] === 0x01 and never trigger this).
    if (isDongle && (p63[0] === 0x08 || p63[0] === 0x0e) && p63[1] === 0x00) {
      const wasOffline = this._dongleRfOnline === false;
      this._dongleRfOnline = true;
      if (wasOffline) {
        void this._refreshActiveDevice();
      }
    }
  }

  _pickDevices() {
    let wired = null;
    let dongle = null;
    for (const dev of this._devices.keys()) {
      const tp = _transportFor(dev);
      if (tp === "wired") wired = dev;
      else if (tp === "dongle") dongle = dev;
    }
    return { wired, dongle };
  }

  async _refreshActiveDevice() {
    const { wired, dongle } = this._pickDevices();
    const prevDev = this._activeDevice;
    const prevConnected = this._info.connected;
    const prevTransport = this._info.transport;

    let target = null;
    if (wired) {
      this._dongleRfOnline = false;
      target = wired;
    } else if (dongle && this._dongleRfOnline !== false) {
      target = dongle;
    }

    if (!target) {
      this._activeDevice = null;
      this._info = this._emptyInfo();
      if (prevConnected) {
        this._emit("disconnected", { previousTransport: prevTransport });
      }
      return;
    }

    if (target === prevDev && prevConnected) {
      return;
    }

    const transport = _transportFor(target);
    this._activeDevice = target;
    try {
      const rx04 = await this._transceiveWithRetry(target, makeCmd(0x04, 0x00));
      const versionStr = decodeVersion(rx04);
      const rx52 = await this._transceiveWithRetry(target, makeCmd(0x52, 0x00));
      const firmwareStr = decodeFwInfo(rx52);
      const rx30 = await this._transceiveWithRetry(target, makeCmd(0x30, 0x00));
      const { percent, charging } = decodeBattery(rx30);

      // Verify target didn't change mid-handshake
      if (this._activeDevice !== target) return;

      this._info = {
        connected: true,
        transport,
        vid: target.vendorId,
        pid: target.productId,
        product: target.productName || "EWEADN GS02 PRO",
        versionStr,
        firmwareStr,
        batteryPercent: percent,
        charging,
      };

      if (!prevConnected) {
        this._emit("connected", { transport, info: this.getInfo() });
      } else {
        this._emit("transport_changed", {
          fromTransport: prevTransport,
          toTransport: transport,
          info: this.getInfo(),
        });
      }
    } catch (err) {
      if (this._activeDevice === target) {
        this._activeDevice = null;
        this._info = this._emptyInfo();
        if (prevConnected) {
          this._emit("disconnected", { previousTransport: prevTransport });
        }
      }
      this._emit("error", { message: String(err?.message || err) });
    }
  }

  _transceiveOnce(dev, tx63, timeoutMs) {
    validateTxPayload(tx63);
    const entry = this._devices.get(dev);
    if (!entry) return Promise.reject(new Error("Device is not open"));

    const run = () =>
      new Promise((resolve, reject) => {
        if (!this._devices.has(dev)) {
          reject(new Error("Device disconnected"));
          return;
        }
        const expectedOp = tx63[0];
        const timer = setTimeout(() => {
          if (entry.pending && entry.pending.timer === timer) {
            entry.pending = null;
          }
          reject(
            new Error(
              `No response for opcode 0x${expectedOp.toString(16).toUpperCase().padStart(2, "0")} within ${timeoutMs} ms`
            )
          );
        }, timeoutMs);

        entry.pending = { expectedOp, resolve, reject, timer };
        Promise.resolve()
          .then(() => dev.sendReport(TARGET_REPORT_ID, tx63))
          .catch((err) => {
            if (entry.pending && entry.pending.timer === timer) {
              clearTimeout(timer);
              entry.pending = null;
              reject(err);
            }
          });
      });

    const next = entry.queue.then(run, run);
    entry.queue = next.catch(() => {});
    return next;
  }

  async _transceiveWithRetry(dev, tx63) {
    validateTxPayload(tx63);
    let lastErr = null;
    for (let attempt = 1; attempt <= this._retryAttempts; attempt++) {
      try {
        return await this._transceiveOnce(dev, tx63, this._timeoutMs);
      } catch (err) {
        lastErr = err;
        if (!this._devices.has(dev) || attempt >= this._retryAttempts) break;
        if (this._retryBackoffMs > 0) await _delay(this._retryBackoffMs);
      }
    }
    throw lastErr || new Error("HID transceive failed");
  }

  _requireActiveDevice() {
    if (!this._activeDevice || !this._info.connected) {
      throw new Error("GS02 PRO is not connected.");
    }
    return this._activeDevice;
  }

  async readBattery() {
    const dev = this._requireActiveDevice();
    const rx = await this._transceiveWithRetry(dev, makeCmd(0x30, 0x00));
    const bat = decodeBattery(rx);
    this._info.batteryPercent = bat.percent;
    this._info.charging = bat.charging;
    return bat;
  }

  async readConfig() {
    const dev = this._requireActiveDevice();
    const rx = await this._transceiveWithRetry(dev, makeCmd(0x0e, 0x2e));
    const cfg = decodeConfig(rx);
    this._lastRx = new Uint8Array(rx);
    this._lastConfig = cloneConfig(cfg);
    return cloneConfig(cfg);
  }

  async writeConfig(config) {
    const dev = this._requireActiveDevice();
    const baseRx =
      config.rawRxBytes && config.rawRxBytes.length === PAYLOAD_LEN
        ? config.rawRxBytes
        : this._lastRx && this._lastRx.length === PAYLOAD_LEN
          ? this._lastRx
          : await this._transceiveWithRetry(dev, makeCmd(0x0e, 0x2e));

    const tx = encodeConfigWrite(config, baseRx);
    validateTxPayload(tx);
    const ack = await this._transceiveWithRetry(dev, tx);
    if (!verifyRxChecksum(ack)) {
      throw new Error(`0x0F ACK checksum mismatch: ${fmtHex(ack.slice(0, 12))}`);
    }
    const verifyRx = await this._transceiveWithRetry(dev, makeCmd(0x0e, 0x2e));
    const verified = decodeConfig(verifyRx);
    this._lastRx = new Uint8Array(verifyRx);
    this._lastConfig = cloneConfig(verified);
    return cloneConfig(verified);
  }

  async readKeys() {
    const dev = this._requireActiveDevice();
    const rx = await this._transceiveWithRetry(dev, makeCmd(0x08, 0x28));
    const keys = decodeMouseKeys(rx);
    this._lastKeysRx = new Uint8Array(rx);
    this._lastKeys = keys.map((k) => ({ ...k }));
    return keys.map((k) => ({ ...k }));
  }

  async writeKeys(keys) {
    const dev = this._requireActiveDevice();
    let baseRx = this._lastKeysRx;
    if (!baseRx || baseRx.length !== PAYLOAD_LEN) {
      baseRx = await this._transceiveWithRetry(dev, makeCmd(0x08, 0x28));
      this._lastKeysRx = new Uint8Array(baseRx);
    }
    const tx = encodeMouseKeysWrite(keys, baseRx);
    validateTxPayload(tx);
    const ack = await this._transceiveWithRetry(dev, tx);
    if (!verifyRxChecksum(ack)) {
      throw new Error(`0x09 ACK checksum mismatch: ${fmtHex(ack.slice(0, 12))}`);
    }
    const verifyRx = await this._transceiveWithRetry(dev, makeCmd(0x08, 0x28));
    const verified = decodeMouseKeys(verifyRx);
    this._lastKeysRx = new Uint8Array(verifyRx);
    this._lastKeys = verified.map((k) => ({ ...k }));
    return verified.map((k) => ({ ...k }));
  }

  async resetKeys() {
    return this.writeKeys(defaultMouseKeysClone());
  }

  async restoreBackupPayload(tx63) {
    const dev = this._requireActiveDevice();
    validateTxPayload(tx63);
    const ack = await this._transceiveWithRetry(dev, tx63);
    if (!verifyRxChecksum(ack)) {
      throw new Error(`0x0F restore ACK checksum mismatch: ${fmtHex(ack.slice(0, 12))}`);
    }
    const verifyRx = await this._transceiveWithRetry(dev, makeCmd(0x0e, 0x2e));
    const verified = decodeConfig(verifyRx);
    this._lastRx = new Uint8Array(verifyRx);
    this._lastConfig = cloneConfig(verified);
    return cloneConfig(verified);
  }

  async restoreFactoryDefaults() {
    return this.writeConfig(factoryDefaultConfig());
  }

  async exportBackupJson() {
    const dev = this._requireActiveDevice();
    const rx0e = await this._transceiveWithRetry(dev, makeCmd(0x0e, 0x2e));
    this._lastRx = new Uint8Array(rx0e);
    return buildBackupJson(rx0e, this.getInfo());
  }

  async disconnect() {
    const devices = Array.from(this._devices.keys());
    for (const dev of devices) {
      await this._detachDevice(dev);
    }
    this._activeDevice = null;
    this._info = this._emptyInfo();
    this._emit("disconnected", { previousTransport: "manual" });
  }
}
