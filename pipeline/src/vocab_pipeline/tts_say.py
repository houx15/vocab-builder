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
TOKEN = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*")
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


def _estimate_timings(text: str, data: bytes, dur: int) -> Synth:
    tokens = TOKEN.findall(text)
    weights = [len(t) + 2 for t in tokens]
    total = sum(weights) or 1
    timings, t = [], 0.0
    for tok, w in zip(tokens, weights):
        span = dur * w / total
        timings.append((tok, int(t), int(t + span)))
        t += span
    return Synth(data, dur, timings)


def synth_text(text: str, rate: int = 150) -> Synth:
    data, dur = _run_say(text, rate)
    return _estimate_timings(text, data, dur)


def synth_espeak_text(text: str, rate: int = 150, *, markup: str | None = None) -> Synth:
    audio = _run_espeak(markup or text, rate, ssml=markup is not None)
    return _estimate_timings(text, audio.mp3, audio.duration_ms)


def synth_phonemes(apple_phon: str) -> Synth:
    data, dur = _run_say(f"[[inpt PHON]]{apple_phon}", 110)
    return Synth(data, dur, [])


# --- espeak-ng: phoneme-accurate placeholder for isolated sounds and reading chunks ------------
# macOS `say` voices no longer honour [[inpt PHON]] (they spell the letters out), so phonics
# sounds come from espeak-ng until a real TTS / human recordings replace them (decisions.md #30).

IPA_TO_ESPEAK = {
    "p": "p", "b": "b", "t": "t", "d": "d", "k": "k", "g": "g", "f": "f", "v": "v",
    "s": "s", "z": "z", "ʃ": "S", "ʒ": "Z", "θ": "T", "ð": "D", "h": "h", "m": "m",
    "n": "n", "ŋ": "N", "l": "l", "r": "r", "w": "w", "j": "j", "tʃ": "tS", "dʒ": "dZ",
    "iː": "i:", "ɪ": "I", "eɪ": "eI", "ɛ": "E", "æ": "a", "ɑː": "A:", "ɔː": "O:",
    "oʊ": "oU", "ʊ": "U", "uː": "u:", "ʌ": "V", "ə": "@", "aɪ": "aI", "aʊ": "aU",
    "ɔɪ": "OI", "ɑːr": "A@", "ɜːr": "3:", "ɔːr": "o@", "ər": "3", "wʌ": "wV",
}


def ipa_to_espeak(ipa: str) -> str:
    s = ipa.strip("/").replace("ˈ", "").replace("ˌ", "")
    keys = sorted(IPA_TO_ESPEAK, key=len, reverse=True)
    out, i = [], 0
    while i < len(s):
        for k in keys:
            if s.startswith(k, i):
                out.append(IPA_TO_ESPEAK[k])
                i += len(k)
                break
        else:
            raise ValueError(f"no espeak mapping for {s[i]!r} in {ipa!r}")
    return "".join(out)


CONSONANTS = {"p", "b", "t", "d", "k", "g", "f", "v", "s", "z", "ʃ", "ʒ", "θ", "ð", "h", "m", "n", "ŋ", "l", "r", "w", "j", "tʃ", "dʒ"}
GENTLE_TRIM = (
    "silenceremove=start_periods=1:start_threshold=-60dB,"
    "areverse,silenceremove=start_periods=1:start_threshold=-60dB,areverse"
)


def _run_espeak(text: str, speed: int, *, ssml: bool = False) -> Synth:
    with tempfile.TemporaryDirectory() as d:
        wav = Path(d) / "a.wav"
        mp3 = Path(d) / "a.mp3"
        subprocess.run(["espeak-ng", "-v", "en-us+f3", "-s", str(speed), "-w", str(wav),
                        *(["-m"] if ssml else []), text], check=True)
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-af", GENTLE_TRIM, "-ac", "1", "-b:a", "64k", str(mp3)],
            check=True,
        )
        if mp3.stat().st_size < 1000:  # trimmed to nothing: keep the untrimmed audio
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-ac", "1", "-b:a", "64k", str(mp3)], check=True)
        dur = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp3)],
            check=True, capture_output=True, text=True,
        ).stdout.strip()
        return Synth(mp3.read_bytes(), int(float(dur) * 1000), [])


def synth_ipa(ipa: str, speed: int = 110) -> Synth:
    phon = ipa_to_espeak(ipa)
    # A lone consonant is near-silent in espeak; keep a light schwa for prototype playback.
    if ipa in CONSONANTS:
        phon += "@"
    return _run_espeak(f"[[{phon}]]", speed)
