"""Deterministic requests for textbook speech. Collect requests before synthesizing any."""
from __future__ import annotations

import hashlib
import re

from . import tts_kokoro as kok, tts_remote, tts_say
from .package import CACHE
from .reading_voices import sentence_request


def spoken_text(text: str) -> str:
    """Expand editorial placeholders for the voice only; keep the printed text untouched."""
    s = text.replace("’", "'").replace(" / ", " or ").replace("sb/sth", "somebody or something")
    s = s.replace("make sb's/the bed", "make somebody's bed, or make the bed")
    s = re.sub(r"\bsb's\b", "somebody's", s)
    s = re.sub(r"\bsb\b", "somebody", s)
    s = re.sub(r"\bsth\b", "something", s)
    s = re.sub(r"\.{3}|…", ", ", s).replace("(", " ").replace(")", " ").replace("“Mm,", "“Mmm,")
    return re.sub(" +", " ", s).strip(" ,") or text


_SPELL = {"PRC", "UN", "IT", "VR", "PLA", "AI", "USA", "PE", "CT", "AM", "PM", "UK", "US", "CD", "DNA"}


class Speech:
    def __init__(self, fixes: dict, sounds: dict):
        self.jobs: dict[str, dict] = {}
        self.fixes = fixes
        self.sounds = {**sounds, **{w: f["phonemes"] for w, f in fixes.items()}}

    def register(self, key: str, item: dict) -> str:
        digest = hashlib.sha256((tts_say.VOICE + "|" + key).encode()).hexdigest()[:20]
        self.jobs[digest] = {**item, "key": digest}
        return digest

    def ipa(self, ph: str, letter: bool = False) -> str:
        if not ph:
            raise ValueError("Expected IPA for the audio clip")
        kind = "LETTER:" if letter else "CHUNK:"
        return self.register(kok.cache_prefix() + kind + ph, kok.request_ipa(ph))

    def word(self, text: str, unit: str = "") -> str:
        ph = self.sounds.get(f"{unit}::{text}", self.sounds.get(text))
        if ph:
            return self.register(kok.cache_prefix() + "IPA:" + ph, {**kok.request(text), "phonemes": ph})
        t = spoken_text(text).rstrip("!?,")
        if t in _SPELL:
            t = " ".join(t)
        return self.register(kok.cache_prefix() + "WORD:" + t, kok.request(t))

    def sentence(self, text: str, speaker: str | None = None) -> str:
        t = spoken_text(text)
        req = sentence_request(t, speaker)
        key = (tts_remote.cache_prefix() if req == tts_remote.request(t, "sentence")
               else f"VOLC:{req['speaker']}:{req['resource']}:{req['rate']}:")
        return self.register(key + "SENT:v2:" + t, req)

    def missing(self) -> list[dict]:
        return [job for key, job in self.jobs.items()
                if not all((CACHE / (key + suffix)).is_file() for suffix in (".mp3", ".json"))]
