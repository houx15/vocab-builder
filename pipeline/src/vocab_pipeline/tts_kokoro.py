"""Kokoro (open source, Apache-2.0) for single words — decisions.md #69.

Volcano reads a lone word like a word inside a sentence; Kokoro's af_heart says it as a word.
Kokoro needs PyTorch, so it runs in its own uv environment (kokoro_batch.py) on this machine;
the pipeline collects the words it has no cached audio for and renders them in one batch.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

VOICE = os.environ.get("KOKORO_VOICE", "af_heart")
SPEED = float(os.environ.get("KOKORO_SPEED", "0.9"))
PACKAGES = ["kokoro==0.9.4", "misaki[en]==0.9.4", "soundfile", "pip"]  # pip: misaki fetches its spaCy model


# Kokoro pads ~0.4 s of silence: trim both ends (like teacher recordings), even loudness
_T = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03"
TRIM = f"{_T},areverse,{_T},areverse,loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=0.08"


class Missing(Exception):
    def __init__(self, item: dict):
        super().__init__(item["text"])
        self.item = item


def cache_prefix() -> str:
    return f"KOKORO:v2:{VOICE}:{SPEED}:"


def request(text: str) -> dict:
    return {"engine": "kokoro", "text": text, "voice": VOICE, "speed": SPEED}


def fetch(items: list[dict], cache: Path) -> None:
    """Render `items` (each with a cache `key`) and store <key>.mp3 + empty timings in `cache`."""
    if not items:
        return
    print(f"  kokoro: synthesizing {len(items)} words")
    script = Path(__file__).with_name("kokoro_batch.py")
    with tempfile.TemporaryDirectory() as d:
        todo, out = Path(d) / "todo.json", Path(d) / "out"
        todo.write_text(json.dumps(items, ensure_ascii=False))
        cmd = ["uv", "run", "-q", "--no-project", "--python", "3.12"]
        for p in PACKAGES:
            cmd += ["--with", p]
        subprocess.run([*cmd, "python", str(script), str(todo), str(out)], check=True)
        cache.mkdir(parents=True, exist_ok=True)
        for it in items:
            mp3 = cache / f"{it['key']}.mp3"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(out / f"{it['key']}.wav"),
                            "-af", TRIM, "-ac", "1", "-ar", "44100", "-codec:a", "libmp3lame",
                            "-b:a", "96k", str(mp3)], check=True)
            (cache / f"{it['key']}.json").write_text("[]")
