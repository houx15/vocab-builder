"""Volcano TTS through the server that holds the credentials (decisions.md #68).

The pipeline collects the words and sentences it has no cached audio for, sends the list to
VOICE_HOST (default kookat), runs tts_volc.py there with the keys from its .env, and copies the
results into the local TTS cache. Then packaging reads everything from the cache.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from . import tts_say

HOST = os.environ.get("VOICE_HOST", "kookat")
REMOTE = "apps/vocab-builder/tts"
# American English voice and rates (speech_rate: -50..100, 0 = normal). Overridable for trials.
SPEAKER = os.environ.get("VOICE_SPEAKER", "multi_female_dacey_v3_uranus_bigtts")
RESOURCE = os.environ.get("VOICE_RESOURCE", "seed-tts-3.0")
WORD_RATE = int(os.environ.get("VOICE_WORD_RATE", "-20"))
SENTENCE_RATE = int(os.environ.get("VOICE_SENTENCE_RATE", "-10"))


class Missing(Exception):
    """Raised on a cache miss while collecting; carries the request."""

    def __init__(self, item: dict):
        super().__init__(item["text"])
        self.item = item


def cache_prefix() -> str:
    return f"VOLC:{SPEAKER}:{WORD_RATE}:{SENTENCE_RATE}:"


def request(text: str, kind: str) -> dict:
    return {"text": text, "speaker": SPEAKER, "resource": RESOURCE,
            "rate": WORD_RATE if kind == "word" else SENTENCE_RATE, "timestamps": kind != "word"}


def fetch(items: list[dict], cache: Path) -> None:
    """Synthesize `items` (each with a cache `key`) on HOST and copy the results into `cache`."""
    if not items:
        return
    here = Path(__file__).with_name("tts_volc.py")
    with tempfile.TemporaryDirectory() as d:
        todo = Path(d) / "todo.json"
        todo.write_text(json.dumps(items, ensure_ascii=False))
        subprocess.run(["ssh", HOST, f"mkdir -p {REMOTE}/out"], check=True)
        subprocess.run(["scp", "-q", str(here), str(todo), f"{HOST}:{REMOTE}/"], check=True)
        print(f"  volcano: synthesizing {len(items)} items on {HOST}")
        run = subprocess.run(["ssh", HOST, f"cd ~/apps/vocab-builder && (set -a; . ./.env; set +a; "
                              f"python3 tts/tts_volc.py batch tts/todo.json tts/out)"])
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run(["rsync", "-a", f"{HOST}:{REMOTE}/out/", f"{cache}/"], check=True)
        subprocess.run(["ssh", HOST, f"rm -rf {REMOTE}/out {REMOTE}/todo.json"], check=True)
        if run.returncode:
            raise SystemExit("volcano: some items failed (see above); cached the rest")


_PUNCT = re.compile(r"[^A-Za-z0-9'’]+")


def align(text: str, mp3: bytes, words: list) -> list[tuple[str, int, int]]:
    """Volcano's word timings, one per spoken token of `text` (the app matches them in order).
    Falls back to estimated timings when the tokens do not line up (numbers, contractions)."""
    tokens = tts_say.TOKEN.findall(text)
    spoken = [(w, s, e) for w, s, e in words if _PUNCT.sub("", w)]
    if len(spoken) == len(tokens):
        return [(t, s, e) for t, (_, s, e) in zip(tokens, spoken)]
    with tempfile.NamedTemporaryFile(suffix=".mp3") as f:
        f.write(mp3)
        f.flush()
        dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f.name],
                             check=True, capture_output=True, text=True).stdout.strip()
    return tts_say._estimate_timings(text, mp3, int(float(dur) * 1000)).timings
