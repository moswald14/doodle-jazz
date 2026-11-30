// SPDX-License-Identifier: GPL-3.0-only

// Each pack contains equal-length takes in pitch order. Piano pairs are soft then medium.
const packs = {
  piano: { notes: Array.from({ length: 12 }, (_, index) => 51 + 3 * index), seconds: 1.7, layers: 2 },
  bass: { notes: [33, 36, 39, 42, 48, 51, 54], seconds: 1.65, layers: 1 }
};

async function loadPack(context, part, { notes, seconds, layers }) {
  const response = await fetch(new URL(`./sounds/${part}.flac`, import.meta.url), { signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error(`Could not load the recorded ${part}.`);
  const decoded = await context.decodeAudioData(await response.arrayBuffer());
  const rate = decoded.sampleRate;
  const offset = index => Math.round(index * rate * seconds);
  if (decoded.numberOfChannels !== 1 || Math.abs(decoded.length - offset(notes.length * layers)) > 2) {
    throw new Error(`Invalid recorded ${part} bank.`);
  }
  const audio = decoded.getChannelData(0);
  const take = index => audio.subarray(offset(index), offset(index + 1));
  return notes.map((note, index) => {
    const slot = index * layers;
    return { note, rate, data: take(slot + layers - 1), ...(layers === 2 ? { soft: take(slot) } : {}) };
  });
}

export async function loadJazzRecordings(context, available = {}) {
  const entries = Object.entries(packs);
  const results = await Promise.allSettled(entries.map(([part, pack]) => available[part] ?? loadPack(context, part, pack)));
  return Object.fromEntries(results.flatMap((result, index) => result.status === 'fulfilled' ? [[entries[index][0], result.value]] : []));
}
