"""Placeholder TTS using the macOS `say` command (dev only).

Real TTS provider is TBD (spec 10.5 / 16). This module implements the same
small interface a real provider will: synthesize(text) -> mp3 bytes + word timings.
Word timings here are *estimated* (proportional to token length), good enough
for the prototype karaoke highlight.
"""

from __future__ import annotations

import re
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

VOICE = "Samantha"
TRIM = (
    "silenceremove=start_periods=1:start_threshold=-50dB,"
    "areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse"
)


@dataclass
class Synth:
    mp3: bytes
    duration_ms: int
    timings: list[tuple[str, int, int]]  # (token, start_ms, end_ms)


def _run_say(say_input: str, rate: int) -> tuple[bytes, int]:
    with tempfile.TemporaryDirectory() as d:
        aiff = Path(d) / "a.aiff"
        mp3 = Path(d) / "a.mp3"
        subprocess.run(["say", "-v", VOICE, "-r", str(rate), "-o", str(aiff), say_input], check=True)
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-i", str(aiff), "-af", TRIM, "-ac", "1", "-b:a", "64k", str(mp3)],
            check=True,
        )
        dur = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp3)],
            check=True, capture_output=True, text=True,
        ).stdout.strip()
        return mp3.read_bytes(), int(float(dur) * 1000)


def synth_text(text: str, rate: int = 150) -> Synth:
    data, dur = _run_say(text, rate)
    tokens = re.findall(r"[A-Za-z']+", text)
    weights = [len(t) + 2 for t in tokens]
    total = sum(weights) or 1
    timings, t = [], 0.0
    for tok, w in zip(tokens, weights):
        span = dur * w / total
        timings.append((tok, int(t), int(t + span)))
        t += span
    return Synth(data, dur, timings)


def synth_phonemes(apple_phon: str) -> Synth:
    data, dur = _run_say(f"[[inpt PHON]]{apple_phon}", 110)
    return Synth(data, dur, [])
