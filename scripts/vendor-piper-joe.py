"""Prepare the browser voice from pinned upstream releases."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import tarfile
import tempfile
from zipfile import ZipFile

import onnx
from onnxruntime.quantization import QuantType, quantize_dynamic


ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "vendor" / "piper-joe" / "v1"
ENGINE_SHA = "07b395676417b7a35d14fc90ff1b20a1bbca4d9198933493af3f08e7539c9c41"
PHONEMES_SHA = "31851c373df9761fb1eb3f000abf939e1eec7e63b1821ca6a0c4b3902c7b9e46"
MODEL = "en_US-joe-medium.onnx"
MODEL_FILES = {
    MODEL: "abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2",
    MODEL + ".json": "9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56",
    "MODEL_CARD": "4b319248135916e8f5433ce7a9fe5271026b05cb598bab05807b22cb17fd129b",
}


def check(path, sha256):
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != sha256:
            raise ValueError(f"Unexpected checksum for {path.name}")


def read(archive, name):
    entry = archive.getmember(name)
    if not entry.isfile():
        raise ValueError(f"Not a regular file in the upstream archive: {name}")
    with archive.extractfile(entry) as source:
        return source.read()


def convert_model(voice):
    for name, sha256 in MODEL_FILES.items():
        check(voice / name, sha256)
    config = json.loads((voice / (MODEL + ".json")).read_bytes())
    model = onnx.load(voice / MODEL)
    # Piper's graph plus the metadata Sherpa uses for phonemization.
    onnx.helper.set_model_props(model, {
        "model_type": "vits", "comment": "piper", "language": "English",
        "voice": config["espeak"]["voice"], "version": "1",
        "has_espeak": "1", "has_g2pw": "0",
        "n_speakers": str(config["num_speakers"]),
        "sample_rate": str(config["audio"]["sample_rate"]),
    })
    with tempfile.TemporaryDirectory(prefix="doodle-jazz-joe-") as folder:
        prepared, small = (Path(folder) / name for name in ("piper.onnx", "piper-int8.onnx"))
        onnx.save(model, prepared)
        quantize_dynamic(prepared, small, weight_type=QuantType.QUInt8)
        return small.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser_archive", type=Path, help="sherpa_onnx_web-2.0.3.tar.gz")
    parser.add_argument("phoneme_archive", type=Path, help="piper-phonemize-v1.6.1-wasm-browser.zip")
    parser.add_argument("voice", type=Path, help="Directory with the retrained Piper model, config and card")
    args = parser.parse_args()
    check(args.browser_archive, ENGINE_SHA)
    check(args.phoneme_archive, PHONEMES_SHA)
    model = convert_model(args.voice)
    with tarfile.open(args.browser_archive) as engine:
        payload = {
            name: read(engine, "assets/" + name)
            for name in ("sherpa-onnx-wasm-web.js", "sherpa-onnx-tts.js")
        }
        wasm = read(engine, "assets/sherpa-onnx-wasm-web.wasm")
        payload["sherpa-onnx-wasm-web.wasm.gz"] = gzip.compress(wasm, mtime=0)
        payload["LICENSE.sherpa-onnx"] = read(engine, "LICENSE")

    payload[MODEL + ".gz"] = gzip.compress(model, mtime=0)
    payload[MODEL + ".json"] = (args.voice / (MODEL + ".json")).read_bytes()
    payload["MODEL_CARD"] = (args.voice / "MODEL_CARD").read_bytes()
    with ZipFile(args.phoneme_archive) as phonemes:
        for name in ("piper-phonemize.js", "piper-phonemize-wasm-main.js", "piper-phonemize-wasm-main.wasm"):
            payload[name] = phonemes.read("browser/" + name)
        data = phonemes.read("browser/piper-phonemize-wasm-main.data")
        payload["piper-phonemize-wasm-main.data.gz"] = gzip.compress(data, mtime=0)

    TARGET.mkdir(parents=True, exist_ok=True)
    for name, content in payload.items():
        (TARGET / name).write_bytes(content)
    print(f"Prepared {sum(map(len, payload.values())):,} bytes of Piper Joe assets.")


if __name__ == "__main__":
    main()
