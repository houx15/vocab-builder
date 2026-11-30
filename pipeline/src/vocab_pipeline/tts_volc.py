"""Volcano Engine (豆包语音) TTS, HTTP chunked V3 — standard library only.

The credentials stay on the server (decisions.md #68): this file is copied to kookat and run
there with VOICE_APP_ID / VOICE_ACCESS_KEY (or VOICE_API_KEY) from ~/apps/vocab-builder/.env.
Audio and timings come back to the pipeline's TTS cache; nothing calls TTS at runtime.

  python3 tts_volc.py probe <out_dir> <speaker>[@resource] ...   try voices, save samples
  python3 tts_volc.py batch <todo.json> <out_dir>                 synthesize a list of requests

todo.json: [{"key": "...", "text": "...", "speaker": "...", "resource": "seed-tts-1.0",
             "rate": 0, "timestamps": true}]
Writes <key>.mp3 and <key>.json (timings: [[token, start_ms, end_ms], ...]) to out_dir.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

URL = "https://openspeech.bytedance.com/api/v3/tts/unidirectional"


def _headers(resource: str) -> dict[str, str]:
    h = {"Content-Type": "application/json", "X-Api-Resource-Id": resource, "X-Api-Request-Id": str(uuid.uuid4())}
    if os.environ.get("VOICE_API_KEY"):
        h["X-Api-Key"] = os.environ["VOICE_API_KEY"]
    else:
        h["X-Api-App-Id"] = os.environ["VOICE_APP_ID"]
        h["X-Api-Access-Key"] = os.environ["VOICE_ACCESS_KEY"]
    return h


class TTSError(Exception):
    pass


def _objects(raw: str):
    """The stream is a run of JSON objects (newline-separated or not)."""
    dec, i = json.JSONDecoder(), 0
    while i < len(raw):
        while i < len(raw) and raw[i] in " \r\n\t":
            i += 1
        if i >= len(raw):
            break
        obj, i = dec.raw_decode(raw, i)
        yield obj


URL_3 = "https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice}/streaming"


def _synth3(text: str, speaker: str, rate: int, timestamps: bool, debug: bool) -> tuple[bytes, list[list]]:
    """Doubao Seed TTS 3.0: its own endpoint, X-Api-Key auth, JSONL events."""
    body = {
        "text": text, "model_id": "doubao-seed-tts-3.0", "language_code": "en-US",
        "output_format": {"format": "mp3", "sample_rate": 24000},
        "voice_settings": {"speed": round(1 + rate / 100, 2)},
        "enable_subtitle": timestamps,
    }
    key = os.environ.get("VOICE_API_KEY") or os.environ["VOICE_ACCESS_KEY"]
    req = urllib.request.Request(URL_3.format(voice=urllib.parse.quote(speaker, safe="")), data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Api-Key": key,
                                          "X-Request-Id": str(uuid.uuid4())}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            raw = res.read().decode()
    except urllib.error.HTTPError as e:
        raise TTSError(f"HTTP {e.code}: {e.read().decode(errors='replace')[:300]}") from None
    chunks, words = [], []
    for o in _objects(raw):
        ev = o.get("event")
        if ev == "error":
            raise TTSError(json.dumps(o.get("error"), ensure_ascii=False))
        if ev == "audio":
            chunks.append(base64.b64decode(o["audio"]))
            continue
        if debug:
            print("   ", json.dumps(o, ensure_ascii=False)[:400])
        if ev == "alignment":
            for w in o.get("words") or []:
                words.append([w["word"].strip(), round(w["startTime"] * 1000), round(w["endTime"] * 1000)])
    if not chunks:
        raise TTSError("no audio in response")
    return b"".join(chunks), words


def synth(text: str, speaker: str, resource: str = "seed-tts-1.0", rate: int = 0,
          timestamps: bool = True, debug: bool = False) -> tuple[bytes, list[list]]:
    """-> (mp3 bytes, [[token, start_ms, end_ms], ...])"""
    if resource == "seed-tts-3.0":
        return _synth3(text, speaker, rate, timestamps, debug)
    audio = {"format": "mp3", "sample_rate": 24000, "speech_rate": rate}
    if timestamps:
        audio["enable_timestamp" if resource.startswith(("seed-tts-1.0", "volc.")) else "enable_subtitle"] = True
    body = {
        "user": {"uid": "vocab-pipeline"},
        "req_params": {"text": text, "speaker": speaker, "audio_params": audio,
                       "additions": json.dumps({"explicit_language": "en", "disable_markdown_filter": True})},
    }
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers=_headers(resource), method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            raw = res.read().decode()
    except urllib.error.HTTPError as e:
        raise TTSError(f"HTTP {e.code}: {e.read().decode(errors='replace')[:300]}") from None
    chunks, words, done = [], [], False
    for o in _objects(raw):
        code = o.get("code", 0)
        if code not in (0, 20000000):
            raise TTSError(f"{code}: {o.get('message')}")
        if o.get("data"):
            chunks.append(base64.b64decode(o["data"]))
        elif debug:
            print("   ", json.dumps(o, ensure_ascii=False)[:400])
        for key in ("sentence", "subtitle"):
            for w in (o.get(key) or {}).get("words") or []:
                words.append([w["word"].strip(), round(w["startTime"] * 1000), round(w["endTime"] * 1000)])
        done = done or code == 20000000
    if not chunks:
        raise TTSError("no audio in response")
    return b"".join(chunks), words


def _speaker_resource(spec: str) -> tuple[str, str]:
    sp, _, res = spec.partition("@")
    return sp, res or ("seed-tts-3.0" if "_v3_" in sp else "seed-tts-2.0" if "uranus" in sp else "seed-tts-1.0")


def probe(out: Path, specs: list[str]) -> None:
    out.mkdir(parents=True, exist_ok=True)
    samples = {"word": "rabbit", "sentence": "I have a red pencil. Look at my new schoolbag!"}
    for spec in specs:
        sp, res = _speaker_resource(spec)
        for name, text in samples.items():
            try:
                mp3, words = synth(text, sp, res, debug=name == "sentence")
                (out / f"{sp}-{name}.mp3").write_bytes(mp3)
                print(f"OK   {sp} [{res}] {name}: {len(mp3)} bytes, timings {words[:4]}{'…' if len(words) > 4 else ''}")
            except (TTSError, KeyError) as e:
                print(f"FAIL {sp} [{res}] {name}: {e}")
                break


def batch(todo: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    items = json.loads(todo.read_text())
    failed = 0
    for n, it in enumerate(items, 1):
        if (out / f"{it['key']}.mp3").exists():
            continue
        for attempt in range(4):
            try:
                mp3, words = synth(it["text"], it["speaker"], it.get("resource", "seed-tts-1.0"),
                                   it.get("rate", 0), it.get("timestamps", True))
                (out / f"{it['key']}.json").write_text(json.dumps(words))
                (out / f"{it['key']}.mp3").write_bytes(mp3)
                break
            except TTSError as e:
                if attempt == 3:
                    failed += 1
                    print(f"FAIL {it['text']!r}: {e}", file=sys.stderr)
                time.sleep(1.5 * 2 ** attempt)
        if n % 25 == 0:
            print(f"{n}/{len(items)}")
    print(f"done: {len(items) - failed} ok, {failed} failed")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    cmd, *args = sys.argv[1:]
    if cmd == "probe":
        probe(Path(args[0]), args[1:])
    elif cmd == "batch":
        batch(Path(args[0]), Path(args[1]))
    else:
        sys.exit(__doc__)
