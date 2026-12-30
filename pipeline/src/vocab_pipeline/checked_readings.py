"""Compile a privately reviewed pronunciation table and check the resulting packs."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from pathlib import Path

from .phonics_sounds import SET_FILES, SET_PREFIX
from .reading_speech import Speech

NUCLEUS = re.compile(r"aɪər|aʊər|aɪ|aʊ|eɪ|ɔɪ|oʊ|[ɑæɛɪəʌɔʊaiouɜ]")
SHORT = {"ɑ", "ʊ", "ɪ", "ɛ", "æ", "ə", "ʌ", "əl", "wʌ"}
TOKEN = re.compile(r"[^\s/(),!?…]+")
ONSET = {
    "c": ("k", "s", "tʃ", "ʃ"),
    "g": ("dʒ", "g"),
    "j": ("dʒ", "j"),
    "p": ("p", "f"),
    "q": ("k", "tʃ"),
    "s": ("s", "ʃ", "z", "ʒ"),
    "t": ("t", "θ", "ð", "ʃ"),
    "x": ("z", "ks"),
    "y": ("j", "ɪ", "aɪ"),
    "z": ("z", "ts", "s"),
}


@dataclass(frozen=True)
class Reading:
    pieces: tuple[str, ...]
    sounds: tuple[str, ...]
    note: str = ""

    def check(self, word: str, counts: set[int]) -> None:
        if (
            "".join(self.pieces) != word
            or not all(self.pieces)
            or len(self.pieces) != len(self.sounds)
        ):
            raise ValueError(f"{word}: spelling or chunk count")
        if counts and len(self.pieces) not in counts and not self.note:
            raise ValueError(f"{word}: dictionary syllable count")
        for i, (text, sound) in enumerate(zip(self.pieces, self.sounds)):
            if not sound or (len(NUCLEUS.findall(sound)) != 1 and not self.note):
                raise ValueError(f"{word}: vowel count at {i}")
            chunk = text.lower()
            if (
                i
                and self.pieces[i - 1][-1].lower() + chunk[0]
                in {
                    "ch",
                    "sh",
                    "th",
                    "ph",
                    "ck",
                    "fl",
                    "fr",
                    "bl",
                    "br",
                    "pr",
                    "kr",
                    "gr",
                    "cl",
                    "cr",
                    "sn",
                }
                and not self.note
            ):
                raise ValueError(f"{word}: split digraph at {i}")
            if (
                chunk[0] in "bcdfghjklmnpqrstvwxyz"
                and not sound.startswith(ONSET.get(chunk[0], chunk[0]))
                and not self.note
            ):
                raise ValueError(f"{word}: onset at {i}")
        if (
            len(self.pieces) > 1
            and word.lower().endswith(("y", "ie"))
            and self.sounds[-1].endswith("iː")
            and not self.note
        ):
            raise ValueError(f"{word}: long weak vowel")


def read_table(source: Path, dictionary: Path) -> dict[str, Reading]:
    counts: dict[str, set[int]] = {}
    for line in dictionary.read_text().splitlines():
        fields = line.split("#")[0].split()
        if fields:
            counts.setdefault(fields[0].split("(")[0].lower(), set()).add(
                sum(f[-1].isdigit() for f in fields[1:])
            )
    result = {}
    with source.open(encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            word = row["word"]
            pos = row.get("pos")
            key = f"{word}::{pos}" if pos else word
            if key in result:
                raise ValueError(f"{word}: duplicate reading")
            reading = Reading(
                tuple(row["split"].split("|")),
                tuple(row["sounds"].split("|")),
                row["note"],
            )
            reading.check(word, counts.get(word.lower(), set()))
            result[key] = reading
    return result


def parts(text: str, table: dict[str, Reading], part_of_speech: str = ""):
    """Attach punctuation and spaces to adjacent chunks without creating a sound."""
    result = []
    pos = 0
    for token in TOKEN.finditer(text):
        raw = token.group()
        if not re.search("[a-zA-Z0-9]", raw):
            continue
        key = raw.replace("’", "'")
        entry = table.get(f"{key}::{part_of_speech}") if raw == text else None
        if entry is None:
            entry = table[key]
        sep = text[pos : token.start()]
        if result:
            result[-1][0] += sep
            sep = ""
        pos = token.start()
        for letters, sound in zip(entry.pieces, entry.sounds):
            result.append([sep + text[pos : pos + len(letters)], sound])
            sep = ""
            pos += len(letters)
    if not result:
        raise ValueError("missing reading")
    result[-1][0] += text[pos:]
    return result


def audio_key(sound: str, speech: Speech) -> str:
    if sound in SET_FILES:
        return SET_PREFIX + SET_FILES[sound] + ".mp3"
    return "shared/chunks/" + speech.ipa(sound) + ".mp3"


def joined_ipa(expected: list) -> str:
    whole = ""
    for i, (text, sound) in enumerate(expected):
        if i and whole.endswith(sound[0]):
            prev = expected[i - 1][0][-1].lower()
            if (prev == text[0].lower() and prev in "bcdfgklmnprstz") or (
                prev == "x" and sound.startswith("s")
            ):
                sound = sound[1:]
        whole += sound
    return "/" + whole + "/"


def check_word(word: dict, table: dict[str, Reading], speech: Speech) -> None:
    expected = parts(word["text"], table, word.get("pos", ""))
    if "".join(b["grapheme"] for b in word["phonics"]) != word["text"]:
        raise ValueError("spelling letters lost")
    if word["ipa"] != joined_ipa(expected):
        raise ValueError("unreviewed whole pronunciation")
    if "".join(b["phoneme"] for b in word["phonics"]) != word["ipa"][1:-1]:
        raise ValueError("spelling pronunciation differs from reviewed IPA")
    chunks = word["readingChunks"]
    if [(c["text"], c["ipa"]) for c in chunks] != [tuple(p) for p in expected]:
        raise ValueError("unreviewed spelling, boundary or sound")
    end = 0
    weak = set()
    for letters, sound in expected:
        if sound.endswith("ɪ"):
            weak.add(end + len(letters.rstrip(" /.,!?…()")))
        end += len(letters)
    end = 0
    for block in word["phonics"]:
        end += len(block["grapheme"])
        if end in weak and block["phoneme"].endswith("iː"):
            raise ValueError("spelling marks weak ending long")
    for chunk in chunks:
        if "".join(b["grapheme"] for b in chunk["blocks"]) != chunk["text"]:
            raise ValueError("chunk letters lost")
        if "".join(b["phoneme"] for b in chunk["blocks"]) != chunk["ipa"]:
            raise ValueError("chunk sounds lost")
        if len(chunks) > 1 and chunk.get("audio") != audio_key(chunk["ipa"], speech):
            raise ValueError("wrong chunk audio")
    for block in [*word["phonics"], *(b for c in chunks for b in c["blocks"])]:
        if block["phoneme"] in SHORT and block["type"] == "long_vowel":
            raise ValueError("weak vowel marked long")
        if block["type"] in {"short_vowel", "long_vowel"} and (
            block["type"] == "short_vowel"
        ) != (block["phoneme"] in SHORT):
            raise ValueError("vowel length")


def block_type(letters: str, sound: str, previous: str = "") -> str:
    if not sound:
        return "magic_e" if previous == "magic_e" else "silent"
    if sound in SHORT:
        return "short_vowel"
    if sound.endswith("r") and NUCLEUS.search(sound):
        return "r_controlled"
    if NUCLEUS.search(sound):
        if sound in {"iː", "uː", "ɔː", "ɑː", "eɪ", "oʊ", "aɪ", "juː", "aʊ", "ɔɪ"}:
            return "long_vowel" if len(letters) == 1 else "vowel_team"
        return "irregular"
    return "consonant" if len(letters) == 1 else "consonant_digraph"


def blend(text: str, ipa: str, original: list[dict]) -> list[dict]:
    """Re-use reviewed letter/sound pairs inside a chunk. Never invent a pronunciation."""
    from functools import cache

    pairs = {(b["grapheme"].lower(), b["phoneme"]): b["type"] for b in original}
    candidates = {
        "ch": "tʃ",
        "sh": "ʃ",
        "ng": "ŋ",
        "ck": "k",
        "ph": "f",
        "th": "θ",
        "qu": "kw",
        "x": "ks",
        "j": "dʒ",
        "c": "k",
        "a": "æ",
        "i": "ɪ",
        "e": "ɛ",
        "u": "ʌ",
        "o": "ɑː",
        "y": "ɪ",
        "le": "əl",
        "tion": "ʃən",
        "sion": "ʒən",
    }

    @cache
    def walk(i, j):
        if i == len(text):
            return (0, []) if j == len(ipa) else (float("inf"), [])
        best = (float("inf"), [])
        for k in range(i + 1, min(len(text), i + 5) + 1):
            g = text[i:k]
            low = g.lower()
            for n in range(j, min(len(ipa), j + 5) + 1):
                ph = ipa[j:n]
                previous = pairs.get((low, ph))
                if not ph and not low.isalpha():
                    cost = 0.1
                elif previous:
                    cost = 1 if ph else 2
                elif ph and (
                    candidates.get(low) == ph
                    or (len(low) == 1 and low in "bcdfghklmnprstvwxyz" and low == ph)
                ):
                    cost = 1.2
                elif (
                    ph in SET_FILES
                    and NUCLEUS.search(ph)
                    and low[0] in "aeiouy"
                    and low.isalpha()
                ):
                    cost = 3 + len(g)
                elif not ph and low == "e" and k == len(text):
                    cost = 2
                else:
                    continue
                rest, following = walk(k, n)
                if cost + rest < best[0]:
                    block = {
                        "grapheme": g,
                        "phoneme": ph,
                        "type": block_type(g, ph, previous or ""),
                    }
                    best = cost + rest, [block, *following]
        return best

    return walk(0, 0)[1] or [
        {"grapheme": text, "phoneme": ipa, "type": block_type(text, ipa)}
    ]


def align_slots(blocks: list[dict], whole: str) -> None:
    """Keep each exercise slot, changing only the sounds needed for the reviewed IPA."""
    if "".join(b["phoneme"] for b in blocks) == whole:
        return
    from functools import cache

    def phones(ipa):
        return re.findall(r"aɪ|aʊ|eɪ|ɔɪ|oʊ|.ː?", ipa)

    target = phones(whole)

    @cache
    def fit(i, j):
        if i == len(blocks):
            return (0, []) if j == len(target) else (float("inf"), [])
        original = phones(blocks[i]["phoneme"])
        letters = blocks[i]["grapheme"].lower()
        best = (float("inf"), [])
        for end in range(j, min(len(target), j + len(original) + 2) + 1):
            new = target[j:end]
            if new and not original and not any(c.isalpha() for c in letters):
                continue
            # Substitution within a vowel or consonant class is less costly
            # than moving a sound into a neighbouring spelling slot.
            row = list(range(0, 4 * (len(new) + 1), 4))
            for a in original:
                following = [row[0] + 4]
                for k, b in enumerate(new):
                    different_class = bool(NUCLEUS.search(a)) != bool(NUCLEUS.search(b))
                    penalty = 0 if a == b else (5 if different_class else 2)
                    following.append(
                        min(row[k] + penalty, row[k + 1] + 4, following[-1] + 4)
                    )
                row = following
            cost = row[-1]
            if (
                not new
                and original
                and letters[0] in "aeiou"
                and any(NUCLEUS.search(v) for v in original)
            ):
                cost += 2
            if original != new and new:
                if letters[0] in "aeiou" and not any(NUCLEUS.search(v) for v in new):
                    cost += 1
                if letters[0] in "bcdfghklmnprstvwz" and new[0] == letters[0]:
                    cost -= 1
                if letters[0] == "u" and new == ["w"]:
                    cost -= 2
            if original != new:
                cost += 0.1
            if len(new) > len(original) and len(letters) == 1 and original:
                cost += 0.5
            if (
                not original
                and new
                and letters[0] in "aeiou"
                and NUCLEUS.search(new[0])
            ):
                cost -= 1
            if new and not original and letters.startswith(new[0]):
                cost -= 1
            total, tail = fit(i + 1, end)
            if cost + total < best[0]:
                best = cost + total, ["".join(new), *tail]
        return best

    _, result = fit(0, 0)
    if len(result) != len(blocks):
        raise ValueError("cannot align spelling slots")
    for block, ph in zip(blocks, result):
        block["phoneme"] = ph


def compile_word(word: dict, table: dict[str, Reading], speech: Speech) -> None:
    chunks = []
    old = word["readingChunks"]
    original = word["phonics"]
    expected = parts(word["text"], table, word.get("pos", ""))
    whole = joined_ipa(expected)[1:-1]
    for text, sound in expected:
        blocks = blend(text, sound, original)
        existing = next((c for c in old if (c["text"], c["ipa"]) == (text, sound)), {})
        chunks.append(
            {
                "text": text,
                "ipa": sound,
                "blocks": blocks,
                "atomic": existing.get("atomic", False) or len(blocks) == 1,
                "audio": audio_key(sound, speech) if len(expected) > 1 else None,
                "seen": existing.get("seen", False),
            }
        )
    for part in word.get("wordParts", []):
        start = len("".join(c["text"] for c in old[: part["chunkStart"]]))
        offsets = [0]
        for c in chunks:
            offsets.append(offsets[-1] + len(c["text"]))
        if start in offsets and start + len(part["text"]) in offsets:
            part.update(
                chunkStart=offsets.index(start),
                chunkEnd=offsets.index(start + len(part["text"])),
            )
        else:
            part["chunkEnd"] = 0
    word["wordParts"] = [
        p
        for p in word.get("wordParts", [])
        if p["chunkEnd"] and p["chunkEnd"] - p["chunkStart"] < len(chunks)
    ]
    word["readingChunks"] = chunks
    word["ipa"] = "/" + whole + "/"
    if whole in SET_FILES and not NUCLEUS.search(whole):
        # A non-syllabic sound is never a sequence of spoken letter names.
        word["audio"] = audio_key(whole, speech)
        for i, block in enumerate(original):
            block["phoneme"] = "" if i else whole
    # Preserve spelling slots, their distractors and all existing practice IDs.
    sounds = blend(word["text"], whole, original)
    if [b["grapheme"] for b in original] == [b["grapheme"] for b in sounds]:
        for b, new in zip(original, sounds):
            b["phoneme"] = new["phoneme"]
    # A sound at a word boundary must never migrate into the previous word.
    offsets = {0: 0}
    pos = 0
    for i, b in enumerate(original):
        pos += len(b["grapheme"])
        offsets[pos] = i + 1
    spans = [
        m for m in TOKEN.finditer(word["text"]) if re.search("[a-zA-Z0-9]", m.group())
    ]
    if len(spans) > 1 and all(
        m.start() in offsets and m.end() in offsets for m in spans
    ):
        for m in spans:
            align_slots(
                original[offsets[m.start()] : offsets[m.end()]],
                joined_ipa(parts(m.group(), table))[1:-1],
            )
    else:
        align_slots(original, whole)
    for i, b in enumerate(original):
        if i not in word.get("irregularBlockIndexes", []):
            b["type"] = block_type(b["grapheme"], b["phoneme"], b["type"])
    check_word(word, table, speech)
