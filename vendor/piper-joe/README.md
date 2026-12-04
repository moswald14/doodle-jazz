# Piper Joe in Doodle Jazz

The web player runs the retrained U.S. English [Piper Joe model](https://huggingface.co/rhasspy/piper-voices/tree/0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/joe/medium) with a local, single-threaded WebAssembly worker. Joe's [model card](v1/MODEL_CARD) identifies the CC0 recordings and the CC0 rdh base model.

- [Sherpa ONNX 2.0.3 browser package](https://pub.dev/packages/sherpa_onnx_web/versions/2.0.3) provides the runtime and JavaScript wrappers. The [complete engine source](https://github.com/k2-fsa/sherpa-onnx/tree/38016c6e0622e90bf417c35e8b47e0eb805af417) includes `build-wasm-simd-web.sh` and the locked dependency build files. [Apache-2.0 license](v1/LICENSE.sherpa-onnx)
- The engine includes [ONNX Runtime 1.28.2](https://github.com/csukuangfj/onnxruntime-libs/releases/tag/v1.28.2). [MIT license](v1/LICENSE.onnxruntime) and [third-party notices](v1/ThirdPartyNotices.onnxruntime.txt).
- [Piper phonemize 1.6.1 for browsers](https://github.com/csukuangfj/piper-phonemize/releases/download/wasm/piper-phonemize-v1.6.1-wasm-browser.zip) provides the pronunciation runtime and data. The [Piper phonemize source](https://github.com/csukuangfj/piper-phonemize/tree/5f92f0be450da6d26bf0321f814411b1369f1e49) includes `build-wasm-simd-browser.sh` and its eSpeak NG build lock. [License](v1/LICENSE.piper-phonemize) and [uni-algo license](v1/LICENSE.uni-algo).
- The [eSpeak NG source](https://github.com/csukuangfj/espeak-ng/tree/ed530aa113046142eb5115cf2fc9157854d0ffe1) includes the phonemizer and its dictionary source. [eSpeak NG license](v1/espeak-ng.COPYING)

To regenerate the browser files, download the Sherpa browser package and Piper phonemize archive above. Place `en_US-joe-medium.onnx`, its JSON config, and `MODEL_CARD` from the linked Piper revision in one directory. Run the checked-in vendor script with Python 3.12, `onnx==1.19.1`, and `onnxruntime==1.23.2`.

```sh
python scripts/vendor-piper-joe.py sherpa_onnx_web-2.0.3.tar.gz piper-phonemize-v1.6.1-wasm-browser.zip /path/to/retrained-joe
```

The script verifies the downloads, adds Sherpa's Piper metadata, and applies dynamic unsigned 8-bit weight quantization. The browser fetches the compressed assets from the Jazz website on first use. Announcement text stays in the browser.
