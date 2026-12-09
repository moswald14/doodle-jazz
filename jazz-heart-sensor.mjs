// SPDX-License-Identifier: GPL-3.0-only
// Optional Bluetooth SIG Heart Rate Service. This is not a Samsung Health or Fit3 connector.
// Requires a browser user gesture and a device that explicitly exposes this GATT service.

export function parseHeartRateMeasurement(value) {
  const data = value instanceof DataView ? value : ArrayBuffer.isView(value)
    ? new DataView(value.buffer, value.byteOffset, value.byteLength)
    : value instanceof ArrayBuffer ? new DataView(value) : null;
  if (!data || data.byteLength < 2) throw new Error('Incomplete heart-rate measurement.');
  const flags = data.getUint8(0), wide = Boolean(flags & 1);
  let offset = wide ? 3 : 2;
  if (data.byteLength < offset) throw new Error('Incomplete heart-rate measurement.');
  const bpm = wide ? data.getUint16(1, true) : data.getUint8(1);
  const contactSupported = Boolean(flags & 4);
  const contact = contactSupported ? Boolean(flags & 2) : null;
  let energyExpended = null;
  if (flags & 8) {
    if (data.byteLength < offset + 2) throw new Error('Incomplete sensor energy field.');
    energyExpended = data.getUint16(offset, true); offset += 2;
  }
  const rrIntervalsMs = [];
  if (flags & 16) {
    if (data.byteLength < offset + 2 || (data.byteLength - offset) % 2) throw new Error('Incomplete sensor interval field.');
    while (offset < data.byteLength) { rrIntervalsMs.push(data.getUint16(offset, true) * 1000 / 1024); offset += 2; }
  }
  return { bpm, contact, contactSupported, energyExpended, rrIntervalsMs };
}

export function createHeartSensor({ onReading = () => {}, onState = () => {}, bluetooth = globalThis.navigator?.bluetooth } = {}) {
  const supported = typeof bluetooth?.requestDevice === 'function' && globalThis.isSecureContext !== false;
  let state = { status: supported ? 'disconnected' : 'unsupported', deviceName: '', error: '' };
  let device = null, characteristic = null, generation = 0, pending = null;
  const safeCall = (callback, value) => { try { callback(value); } catch { /* A UI callback cannot retain a sensor connection. */ } };
  function publish(patch) { state = { ...state, ...patch }; safeCall(onState, { ...state }); }
  const getState = () => ({ ...state });

  function measurement(event) {
    if (!characteristic || event?.target !== characteristic) return;
    try {
      const parsed = parseHeartRateMeasurement(event.target.value);
      if (state.error) publish({ error: '' });
      // Only the value used by the musical controller leaves the adapter.
      safeCall(onReading, { bpm: parsed.bpm, contact: parsed.contact, timestamp: Date.now(), source: 'bluetooth' });
    } catch {
      publish({ error: 'Ignored an incomplete heart-rate reading.' });
    }
  }

  function releaseListeners() {
    characteristic?.removeEventListener?.('characteristicvaluechanged', measurement);
    device?.removeEventListener?.('gattserverdisconnected', disconnected);
  }
  function disconnected() {
    generation++;
    releaseListeners(); characteristic = null; device = null;
    publish({ status: 'disconnected', error: 'Sensor disconnected. Your routine remains available.' });
  }

  async function disconnect() {
    generation++;
    const previousDevice = device, previousCharacteristic = characteristic;
    releaseListeners(); characteristic = null; device = null;
    if (previousCharacteristic?.stopNotifications) {
      try { await previousCharacteristic.stopNotifications(); } catch { /* The device may already be gone. */ }
    }
    if (previousDevice?.gatt?.connected) previousDevice.gatt.disconnect();
    publish({ status: supported ? 'disconnected' : 'unsupported', deviceName: '', error: '' });
  }

  async function open() {
    if (!supported) throw new Error('This browser does not support Bluetooth heart-rate connections. Use manual routines or the labeled demo.');
    if (state.status === 'connected') return getState();
    const token = ++generation;
    publish({ status: 'connecting', error: '' });
    let selected;
    try {
      selected = await bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
      if (token !== generation) throw new Error('Connection cancelled.');
      if (typeof selected?.gatt?.connect !== 'function') throw new Error('This device does not expose a supported Bluetooth connection.');
      device = selected;
      device.addEventListener('gattserverdisconnected', disconnected);
      const server = await device.gatt.connect();
      if (token !== generation) throw new Error('Connection cancelled.');
      const service = await server.getPrimaryService('heart_rate');
      const next = await service.getCharacteristic('heart_rate_measurement');
      if (token !== generation) throw new Error('Connection cancelled.');
      characteristic = next;
      characteristic.addEventListener('characteristicvaluechanged', measurement);
      await characteristic.startNotifications();
      if (token !== generation) throw new Error('Connection cancelled.');
      publish({ status: 'connected', deviceName: String(device.name || 'Heart-rate sensor').slice(0, 80), error: '' });
      if (characteristic.properties?.read && typeof characteristic.readValue === 'function') {
        try {
          const value = await characteristic.readValue();
          if (token === generation && characteristic === next) {
            const parsed = parseHeartRateMeasurement(value);
            safeCall(onReading, { bpm: parsed.bpm, contact: parsed.contact, timestamp: Date.now(), source: 'bluetooth' });
          }
        } catch { /* Notifications are sufficient when the initial read is unavailable. */ }
      }
      return getState();
    } catch (error) {
      if (token === generation) {
        releaseListeners(); characteristic = null; device = null;
        if (selected?.gatt?.connected) selected.gatt.disconnect();
        const cancelled = error?.name === 'NotFoundError';
        publish({ status: 'disconnected', deviceName: '', error: cancelled ? 'No sensor selected.' : error.message || 'Could not connect to this heart-rate sensor.' });
      } else if (selected?.gatt?.connected) selected.gatt.disconnect();
      throw error;
    }
  }

  function connect() {
    if (!pending) pending = open().finally(() => { pending = null; });
    return pending;
  }

  return { supported, connect, disconnect, getState };
}
