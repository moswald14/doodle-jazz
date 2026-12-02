"""Package a render-station-edition master and original cover for a YouTube release."""
import argparse
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
import wave


def ffmpeg(*args, quiet=False):
    result = subprocess.run(
        [os.environ.get("FFMPEG", "ffmpeg"), "-hide_banner", "-nostdin", "-y",
         "-loglevel", "error" if quiet else "info", *map(str, args)],
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, encoding="utf-8", errors="replace",
    )
    if result.returncode:
        raise RuntimeError(result.stderr[-3000:])
    return result.stderr


def integrated_loudness(source):
    report = ffmpeg("-i", source, "-vn", "-map", "0:a:0", "-af", "ebur128=framelog=verbose",
                    "-f", "null", "-")
    matches = re.findall(r"\bI:\s+(-?[\d.]+) LUFS", report)
    if not matches or float(matches[-1]) <= -65:
        raise ValueError("Audio loudness check failed.")
    return float(matches[-1])


def timecode(value):
    hours, remainder = divmod(value, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{hours}:{minutes:02}:{seconds:02}" if hours else f"{minutes:02}:{seconds:02}"


def meta_escape(value):
    return "".join(("\\" + c) if c in "\\;#=\n" else c for c in value)


def package(args):
    edition = json.loads((args.music / "chapters.json").read_text(encoding="utf-8"))
    audio = args.music / "music.wav"
    chapters = edition["chapters"]
    if edition["seconds"] != 10800 or [c["start"] for c in chapters] != list(range(0, 10800, 300)):
        raise ValueError("Expected 36 consecutive five-minute chapters.")
    if any(c["seconds"] != 300 for c in chapters):
        raise ValueError("Unexpected chapter duration.")
    checks = edition["checks"]
    if len(checks) != 36 or any(c["soloEvents"] for c in checks):
        raise ValueError("Incomplete ensemble verification.")
    with wave.open(str(audio), "rb") as wav:
        if (wav.getnchannels(), wav.getframerate(), wav.getnframes()) != (2, edition["rate"], 10800 * edition["rate"]):
            raise ValueError("The stereo audio master must be exactly three hours.")
    mood = edition["mood"].capitalize()
    repository = "https://github.com/moswald14/doodle-jazz"
    release = f"{repository}/releases/latest"
    download = release + "/download/Doodle-Jazz-Desktop-win-x64.exe"
    youtube_title = f"{args.title} | 3 Hours of {mood} DoodleJazz"
    if len(youtube_title) > 100:
        raise ValueError("Shorten the title to fit YouTube.")
    stem = re.sub(r"[^\w-]+", "-", args.title).strip("-")
    if not stem:
        raise ValueError("A title is required.")
    stem += "-3h"
    args.out.mkdir(parents=True, exist_ok=True)
    video = args.out / (stem + ".mp4")
    thumb = args.out / (stem + "-cover.jpg")
    receipt = args.out / (stem + "-upload.json")
    description = args.out / (stem + "-description.txt")
    if video.exists() or receipt.exists():
        raise FileExistsError(f"An edition named {stem} is already present. Reconcile it before publishing.")
    credits = ("Piano samples from Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0. "
               "The recordings were trimmed, level-matched and played at new pitches. "
               "https://creativecommons.org/licenses/by/3.0/\n"
               "Upright bass from Karoryfer Meatbass. Drums from Virtuosity Drums and Swirly Drums "
               "by Versilian Studios and Karoryfer Samples (CC0). Full recording credits and sources:\n"
               "https://github.com/moswald14/doodle-jazz/tree/main/sounds")
    chapter_text = "\n".join(f"{timecode(c['start'])}  {c['title']}" for c in chapters)
    copy = (f"{args.intro}\n\nTo download Doodle Jazz, open GitHub and search for moswald14/doodle-jazz. "
            "Choose Releases, then Doodle-Jazz-Desktop-win-x64.exe for Windows or Source code for the project files.\n\n"
            f"{repository}\n\nWindows x64 download\n{download}\n\nGitHub releases and source code\n{release}\n\n"
            f"Play the starting station\n{edition['stationUrl']}\n\n"
            f"Three hours of {mood.lower()} instrumental DoodleJazz. The band starts from the linked station and "
            "shuffles its arrangement every five minutes. Piano, upright bass and drums play together throughout.\n\n"
            f"{chapter_text}\n\nPerformed by the Doodle Jazz generative music engine. Original AI-assisted cover art.\n{credits}\n")
    if len(copy) > 5000:
        raise ValueError("Description exceeds YouTube's character limit.")

    master_lufs = integrated_loudness(audio)
    target = -21 if mood == "Sleepy" else -17
    peak = max(c["peak"] for c in checks)
    gain = min(target - master_lufs, -1.8 - 20 * math.log10(peak))
    with tempfile.TemporaryDirectory(dir=args.out) as temp:
        stage = Path(temp)
        meta = stage / "chapters.ffmeta"
        lines = [";FFMETADATA1", f"title={meta_escape(youtube_title)}"]
        for c in chapters:
            lines.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={c['start']*1000}",
                          f"END={(c['start']+300)*1000}", "title=" + meta_escape(c["title"])])
        meta.write_text("\n".join(lines) + "\n", encoding="utf-8")
        crop = "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1"
        ffmpeg("-i", args.cover, "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1",
               "-frames:v", 1, "-q:v", 2, "-update", 1, stage / "cover.jpg", quiet=True)
        if (stage / "cover.jpg").stat().st_size > 2_000_000:
            raise ValueError("Cover exceeds thumbnail upload size.")
        # One minute of the still jacket can be repeated without re-encoding three hours of identical frames.
        tile = stage / "jacket.mp4"
        ffmpeg("-loop", 1, "-framerate", 1, "-i", args.cover, "-vf", crop + ",fps=24", "-frames:v", 1440,
               "-an", "-c:v", "libx264", "-threads", 3, "-preset", "veryfast", "-tune", "stillimage",
               "-crf", 23, "-pix_fmt", "yuv420p", "-g", 1440, "-sc_threshold", 0, tile, quiet=True)
        staged_video = stage / "edition.mp4"
        ffmpeg("-stream_loop", 179, "-i", tile, "-i", audio, "-f", "ffmetadata", "-i", meta, "-t", 10800,
               "-map", "0:v:0", "-map", "1:a:0", "-map_metadata", 2, "-map_chapters", 2, "-c:v", "copy",
               "-af", f"volume={gain:.3f}dB", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
               staged_video, quiet=True)
        encoded_lufs = integrated_loudness(staged_video)
        if abs(encoded_lufs - master_lufs - gain) > 1:
            raise ValueError("Encoded programme level does not match the master.")
        for t in [0, 300, 5400, 10796]:
            info = ffmpeg("-ss", t, "-i", staged_video, "-t", 2, "-map", "0:v:0", "-map", "0:a:0", "-map_chapters", -1,
                          "-af", "volumedetect", "-f", "null", "-")
            input_info = info.partition("Stream mapping:")[0]
            bounds = re.findall(r"Chapter #0:\d+: start ([\d.]+), end ([\d.]+)", input_info)
            expected = [(c["start"], c["start"] + 300) for c in chapters]
            actual = [(float(start), float(end)) for start, end in bounds]
            if actual != expected:
                raise ValueError(f"Chapter times at {t}s: {actual!r}")
            duration = re.search(r"Duration: ([\d:.]+)", input_info)
            signal = re.search(r"max_volume: (-?\d+(?:\.\d+)?) dB", info)
            if not duration or duration[1] != "03:00:00.00" or "1920x1080" not in input_info or not signal:
                raise ValueError(f"Container check at {t}s: {duration}, {signal}, {info[-800:]}")
            loudest = float(signal[1])
            if not -60 < loudest < 0:
                raise ValueError(f"Unexpected encoded audio peak at {t}s.")
        payload = dict(date=edition["date"], mood=mood, title=youtube_title,
                       video=video.name, thumbnail=thumb.name, description=copy, seconds=10800,
                       chapters=len(chapters), station=edition["stationUrl"], windowsDownload=download,
                       masterLUFS=master_lufs, encodedLUFS=encoded_lufs, gainDb=round(gain, 3),
                       soloEvents=0, sampleChecksSeconds=[0, 300, 5400, 10796])
        (stage / "draft.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        (stage / "description.txt").write_text(copy, encoding="utf-8")
        staged_video.replace(video)
        (stage / "cover.jpg").replace(thumb)
        (stage / "description.txt").replace(description)
        (stage / "draft.json").replace(receipt)
    print(video, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("music", "cover", "out"):
        parser.add_argument(name, type=Path)
    parser.add_argument("title")
    parser.add_argument("intro")
    package(parser.parse_args())
