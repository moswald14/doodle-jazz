// SPDX-License-Identifier: GPL-3.0-only
// A bounded tap of DoodleJazz's own output. It never opens an input device.
export class StereoMomentRing {
  constructor(rate, seconds = 20) {
    this.rate = rate;
    this.capacity = Math.max(1, Math.round(rate * Math.max(1, Math.min(20, seconds))));
    this.left = new Float32Array(this.capacity);
    this.right = new Float32Array(this.capacity);
    this.position = 0;
    this.length = 0;
  }

  push(left, right = left) {
    if (!left?.length) return;
    for (let i = 0; i < left.length; i++) {
      this.left[this.position] = left[i];
      this.right[this.position] = right?.[i] ?? left[i];
      this.position = (this.position + 1) % this.capacity;
    }
    this.length = Math.min(this.capacity, this.length + left.length);
  }

  snapshot() {
    const left = new Float32Array(this.length), right = new Float32Array(this.length);
    const start = (this.position - this.length + this.capacity) % this.capacity;
    const first = Math.min(this.length, this.capacity - start);
    left.set(this.left.subarray(start, start + first));
    right.set(this.right.subarray(start, start + first));
    if (first < this.length) {
      left.set(this.left.subarray(0, this.length - first), first);
      right.set(this.right.subarray(0, this.length - first), first);
    }
    return { left, right, sampleRate: this.rate };
  }
}

class DoodleJazzMomentCapture extends AudioWorkletProcessor {
  constructor({ processorOptions = {} } = {}) {
    super();
    this.ring = new StereoMomentRing(sampleRate, processorOptions.seconds);
    this.port.onmessage = ({ data }) => {
      if (data?.type !== 'snapshot' || !Number.isSafeInteger(data.requestId)) return;
      const snapshot = this.ring.snapshot();
      this.port.postMessage({ type: 'snapshot', requestId: data.requestId, ...snapshot },
        [snapshot.left.buffer, snapshot.right.buffer]);
    };
  }

  process([channels = []], outputs) {
    if (channels[0]?.length) this.ring.push(channels[0], channels[1] ?? channels[0]);
    // The tap's output is intentionally silent. The main player still owns audio.
    for (const output of outputs) for (const channel of output) channel.fill(0);
    return true;
  }
}

registerProcessor('doodle-jazz-moment-capture', DoodleJazzMomentCapture);
