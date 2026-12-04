// SPDX-License-Identifier: GPL-3.0-only
const assets = new URL('./vendor/piper-joe/v1/', self.location.href);
importScripts(...['sherpa-onnx-wasm-web.js', 'sherpa-onnx-tts.js', 'piper-phonemize.js']
  .map(file => new URL(file, assets).href));

let model;

async function loadAsset(filename) {
  const response = await fetch(new URL(filename, assets), { cache: 'force-cache', credentials: 'omit' });
  if (!response.ok || !response.body) throw new Error('Voice asset unavailable.');
  return filename.endsWith('.gz') ? new Response(response.body.pipeThrough(new DecompressionStream('gzip'))) : response;
}

function startPhonemizer(wasmBinary, pronunciationData) {
  return new Promise((resolve, reject) => {
    self.Module = {
      wasmBinary: new Uint8Array(wasmBinary),
      getPreloadedPackage: () => pronunciationData,
      onAbort: reject,
      onRuntimeInitialized() {
        delete self.Module.getPreloadedPackage;
        if (piperPhonemizeInitialize() > 0) resolve();
        else reject(new Error('Piper pronunciation data could not load.'));
      },
    };
    importScripts(new URL('piper-phonemize-wasm-main.js', assets).href);
  });
}

async function loadJoe() {
  const [wasm, voice, config, phonemizerWasm, phonemizerData] = await Promise.all([
    loadAsset('sherpa-onnx-wasm-web.wasm.gz').then(file => file.arrayBuffer()),
    loadAsset('en_US-joe-medium.onnx.gz').then(file => file.arrayBuffer()),
    loadAsset('en_US-joe-medium.onnx.json').then(file => file.json()),
    loadAsset('piper-phonemize-wasm-main.wasm').then(file => file.arrayBuffer()),
    loadAsset('piper-phonemize-wasm-main.data.gz').then(file => file.arrayBuffer()),
  ]);
  const [runtime] = await Promise.all([
    SherpaOnnx({ wasmBinary: new Uint8Array(wasm) }),
    startPhonemizer(phonemizerWasm, phonemizerData),
  ]);
  const fs = runtime.FS;
  const voicePath = '/en_US-joe-medium.onnx';
  // The model is loaded into the inference session once. Let MEMFS take
  // ownership here so we don't keep an extra copy of the download.
  fs.writeFile(voicePath, new Uint8Array(voice), { canOwn: true });
  const entries = Object.entries(config.phoneme_id_map).filter(([phoneme]) => phoneme !== '\n');
  const vocabulary = new Set(entries.map(([phoneme]) => phoneme));
  // Sherpa's Piper table takes one code point per token. Give each merged
  // vowel pair its own private-use code point with Joe's original model ID.
  const clusters = new Map(config.vowel_clusters.map((cluster, index) =>
    [cluster.join(''), String.fromCodePoint(0xe000 + index)]));
  const table = entries.map(([phoneme, ids]) => `${clusters.get(phoneme) ?? phoneme} ${ids[0]}`);
  fs.writeFile('/tokens.txt', table.join('\n') + '\n');
  const tts = createOfflineTts(runtime, {
    offlineTtsModelConfig: {
      vits: { model: voicePath, tokens: '/tokens.txt', noiseScale: config.inference.noise_scale,
        noiseScaleW: config.inference.noise_w, lengthScale: config.inference.length_scale },
      numThreads: 1, debug: 0, provider: 'cpu',
    },
    maxNumSentences: 1,
  });
  if (!tts.handle || tts.sampleRate !== 22050 || tts.numSpeakers !== 1) throw new Error('Piper Joe could not open.');
  fs.unlink(voicePath);
  return { tts, vocabulary, clusters, voice: config.espeak.voice };
}

function tokenize(sentence, { vocabulary, clusters }) {
  // Piper Joe's config merges the five English vowel pairs before lookup.
  const phones = [...sentence.normalize('NFD')];
  const tokens = [];
  for (let index = 0; index < phones.length; index++) {
    const next = phones[index + 1];
    const merged = next && clusters.get(phones[index] + next);
    if (merged) {
      tokens.push(merged);
      index++;
    } else if (vocabulary.has(phones[index])) tokens.push(phones[index]);
  }
  return tokens;
}

function prepareSamples(samples, sampleRate) {
  if (samples.length < sampleRate / 10 || samples.length > sampleRate * 60) throw new Error('Invalid speech length.');
  let peak = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new Error('Invalid speech sample.');
    peak = Math.max(peak, Math.abs(sample));
  }
  if (peak < .001) throw new Error('Empty speech.');
  const gain = Math.min(1, .9 / peak);
  const attack = Math.round(sampleRate * .012), release = Math.round(sampleRate * .032);
  for (let index = 0; index < samples.length; index++) {
    const edge = Math.min(1, index / attack, (samples.length - 1 - index) / release);
    samples[index] *= gain * edge;
  }
}

self.onmessage = async ({ data: { id, text } }) => {
  try {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw new Error('Invalid announcement.');
    model ??= await loadJoe();
    const sentences = piperPhonemizeToString(text, model.voice);
    const tokens = sentences?.map(sentence => tokenize(sentence, model)).filter(sentence => sentence.length);
    if (!tokens?.length) throw new Error('No supported pronunciation.');
    const { samples, sampleRate } = model.tts.generateWithConfig(text, { tokens, sid: 0, speed: 1 });
    prepareSamples(samples, sampleRate);
    self.postMessage({ id, samples, sampleRate }, [samples.buffer]);
  } catch { self.postMessage({ id }); }
};
