"""Package an enriched unit (model output, or a hand-written fixture) into a content pack.

Steps covered here: TTS (6), placeholder images (7), packing + schema validation (8).
Usage: uv run python -m vocab_pipeline.package fixtures/tb1-g3a-u1.enriched.json
"""

from __future__ import annotations

import hashlib
import subprocess
import tempfile
import json
import io
import sys
from datetime import datetime, timezone
from pathlib import Path

import jsonschema
from PIL import Image

from . import phonics_sounds, tts_kokoro, tts_remote, tts_say
from .checks import check_pack
from .models import ContentIndex, ContentPack, UnitIndexEntry

ROOT = Path(__file__).resolve().parents[3]
CONTENT = ROOT / "content"
CACHE = ROOT / "pipeline" / ".cache" / "tts"

# IPA -> Apple `say` phoneme notation (placeholder phoneme library).
IPA_TO_APPLE = {
    "p": "p", "b": "b", "t": "t", "d": "d", "k": "k", "g": "g", "f": "f", "v": "v",
    "s": "s", "z": "z", "ʃ": "S", "ʒ": "Z", "θ": "T", "ð": "D", "h": "h", "m": "m",
    "n": "n", "ŋ": "N", "l": "l", "r": "r", "w": "w", "j": "y", "tʃ": "C", "dʒ": "J",
    "iː": "IY", "ɪ": "IH", "eɪ": "EY", "ɛ": "EH", "æ": "AE", "ɑː": "AA", "ɔː": "AO",
    "oʊ": "OW", "ʊ": "UH", "uː": "UW", "ʌ": "UX", "ə": "AX", "aɪ": "AY", "aʊ": "AW",
    "ɔɪ": "OY", "ɑːr": "AAr", "ɜːr": "ER", "ɔːr": "AOr", "wʌ": "wUX", "ər": "AXr",
}


def ipa_to_apple(ipa: str) -> str:
    """Greedy longest-match conversion of an IPA string to Apple `say` phonemes."""
    s = ipa.strip("/").replace("ˈ", "").replace("ˌ", "")
    keys = sorted(IPA_TO_APPLE, key=len, reverse=True)
    out, i = [], 0
    while i < len(s):
        for k in keys:
            if s.startswith(k, i):
                out.append(IPA_TO_APPLE[k])
                i += len(k)
                break
        else:
            raise ValueError(f"no placeholder phoneme mapping for {s[i]!r} in {ipa!r}")
    return "".join(out)
# file stems for the shared phoneme library (y-sound and j-sound must not collide)
PHONEME_FILE_NAMES = {"ʃ": "sh", "ð": "th_voiced", "θ": "th", "ŋ": "ng", "dʒ": "j", "tʃ": "ch", "j": "y", "ʒ": "zh"}


def _h(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:10]


# Volcano requests missing from the cache, collected by build(..., collect=True)
PENDING: dict[str, dict] = {}


def _cached_synth(key: str, fn) -> tuple[bytes, list]:
    CACHE.mkdir(parents=True, exist_ok=True)
    k = hashlib.sha256((tts_say.VOICE + "|" + key).encode()).hexdigest()[:20]
    mp3, meta = CACHE / f"{k}.mp3", CACHE / f"{k}.json"
    if not (mp3.exists() and meta.exists()):
        try:
            s = fn()
        except (tts_remote.Missing, tts_kokoro.Missing) as m:
            PENDING[k] = {**m.item, "key": k}
            return b"", []
        # Parallel book builds share this cache. Publish whole files, with the
        # metadata in place before the MP3 becomes visible to readers.
        for path, data in ((meta, json.dumps(s.timings).encode()), (mp3, s.mp3)):
            with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as temporary:
                temporary.write(data)
            Path(temporary.name).replace(path)
    return mp3.read_bytes(), json.loads(meta.read_text())


def _write_hashed(dir_: Path, stem: str, ext: str, data: bytes, content_root: Path) -> str:
    dir_.mkdir(parents=True, exist_ok=True)
    for old in dir_.glob(f"{stem}.*.{ext}"):
        old.unlink()
    name = f"{stem}.{_h(data)}.{ext}"
    (dir_ / name).write_bytes(data)
    return (dir_ / name).relative_to(content_root).as_posix()


IMAGES = ROOT / "pipeline" / "fixtures" / "images"

# Neutral "picture coming soon" frame for words that have no illustration yet.
PLACEHOLDER_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">'
    '<circle cx="120" cy="120" r="108" fill="#FFF1D6"/>'
    '<rect x="66" y="74" width="108" height="92" rx="14" fill="#fff" stroke="#2B2A4C" stroke-width="4"/>'
    '<circle cx="96" cy="104" r="10" fill="#FFC23D"/>'
    '<path d="M74 156 L108 122 L132 144 L148 130 L168 156 Z" fill="#6CC551" stroke="#2B2A4C" stroke-width="4" stroke-linejoin="round"/>'
    "</svg>"
).encode()


def _image_for(text: str, images: Path) -> tuple[bytes, str]:
    """Final art (PNG/WebP from the illustration brief) wins over SVG placeholders."""
    stem = text.lower()
    for ext in ("png", "webp", "jpg"):
        f = images / f"{stem}.{ext}"
        if f.exists():
            # 512px is plenty for the ≤220px display size on 2x screens (spec 10.11: WebP)
            img = Image.open(f).convert("RGBA")
            img.thumbnail((512, 512))
            buf = io.BytesIO()
            img.save(buf, "WEBP", quality=85, method=6)
            return buf.getvalue(), "webp"
    f = images / f"{stem}.svg"
    return (f.read_bytes() if f.exists() else PLACEHOLDER_SVG), "svg"


def _normalise_recording(src: Path) -> bytes:
    """Trim leading/trailing silence, normalise loudness, mono 44.1 kHz MP3."""
    trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05"
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "out.mp3"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af",
             f"{trim},areverse,{trim},areverse,loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=0.08",
             "-ac", "1", "-ar", "44100", "-codec:a", "libmp3lame", "-b:a", "96k", str(out)],
            check=True,
        )
        return out.read_bytes()


def phoneme_library(phonemes: set[str], content_root: Path = CONTENT, strict: bool = False,
                    local_audio: bool = False) -> dict[str, str]:
    """strict: every sound must come from the licensed set or a recording (no espeak)."""
    out_dir = content_root / "shared" / "ph"
    result = {}
    for ph in sorted(phonemes):
        if not ph:
            continue
        if not local_audio and ph in phonics_sounds.SET_FILES:  # the licensed set in OSS, referenced as it is
            result[ph] = phonics_sounds.SET_PREFIX + phonics_sounds.SET_FILES[ph] + ".mp3"
            continue
        rec = phonics_sounds.recording_for(ph)
        if rec is not None:
            data = _normalise_recording(rec)  # a teacher's recording beats the synthetic sound
        elif strict:
            sys.exit(f"phonics sound /{ph}/ is not in the phoneme set (phonics_sounds.SET_FILES); no robotic fallback")
        else:
            data, _ = _cached_synth("ESPK:" + ph, lambda: tts_say.synth_ipa(ph))
        stem = PHONEME_FILE_NAMES.get(ph) or "".join(c if c.isascii() and c.isalnum() else f"u{ord(c):x}" for c in ph)
        result[ph] = _write_hashed(out_dir, stem, "mp3", data, content_root)
    return result


# letter names (American), for spelling a block out letter by letter (S3 / S4 after a mistake)
LETTER_IPA = {
    "a": "eɪ", "b": "biː", "c": "siː", "d": "diː", "e": "iː", "f": "ɛf", "g": "dʒiː", "h": "eɪtʃ",
    "i": "aɪ", "j": "dʒeɪ", "k": "keɪ", "l": "ɛl", "m": "ɛm", "n": "ɛn", "o": "oʊ", "p": "piː",
    "q": "kjuː", "r": "ɑːr", "s": "ɛs", "t": "tiː", "u": "juː", "v": "viː", "w": "dʌbəljuː",
    "x": "ɛks", "y": "waɪ", "z": "ziː",
}


def _letter(letter: str, tts: str) -> tuple[bytes, list]:
    ipa = LETTER_IPA[letter]
    if tts == "volcano":  # Kokoro from IPA, like the reading chunks (decisions.md #71)
        return _cached_synth(tts_kokoro.cache_prefix() + "LETTER:" + ipa, lambda: _kokoro_ipa(ipa))
    return _cached_synth("ESPK:" + ipa, lambda: tts_say.synth_ipa(ipa))


def letter_library(content_root: Path, tts: str) -> dict[str, str]:
    out_dir = content_root / "shared" / "letters"
    return {c: _write_hashed(out_dir, c, "mp3", _letter(c, tts)[0], content_root) for c in LETTER_IPA}


def _kokoro(text: str, rate: int = 0):
    """Kokoro audio comes only from the cache; a miss is collected for tts_kokoro.fetch."""
    raise tts_kokoro.Missing(tts_kokoro.request(text))


def _kokoro_ipa(ipa: str):
    raise tts_kokoro.Missing(tts_kokoro.request_ipa(ipa))


def _volcano(text: str, rate: int = 150):
    """Volcano audio comes only from the cache; a miss is collected for tts_remote.fetch."""
    raise tts_remote.Missing(tts_remote.request(text, "word" if rate < 150 else "sentence"))


def espeak_with_markup(text: str, markup: str, *, rate: int = 150) -> tuple[bytes, list]:
    prefix = "ESPEAK-SSML:v1:" if rate == 150 else f"ESPEAK-SSML:v1:rate={rate}:"
    return _cached_synth(prefix + text + "|" + markup,
                         lambda: tts_say.synth_espeak_text(text, rate=rate, markup=markup))


def build(enriched_path: Path, *, content_root: Path = CONTENT, images: Path = IMAGES,
          use_espeak_text: bool = False, tts: str = "", collect: bool = False,
          local_phonemes: bool = False, espeak_markup: dict[str, str] | None = None) -> Path | None:
    """tts: "" (macOS say), "espeak", or "volcano". With collect=True nothing is written:
    missing Volcano audio is gathered in PENDING (see synthesize_missing)."""
    raw = json.loads(enriched_path.read_text())
    raw.pop("_comment", None)
    unit_id = raw["unit"]["id"]
    tb = raw["textbook"]["id"]
    unit_dir = content_root / tb / unit_id
    audio_dir, img_dir = unit_dir / "audio", unit_dir / "img"
    tts = tts or ("espeak" if use_espeak_text else "say")
    if espeak_markup and (tts != "espeak" or collect):
        raise ValueError("Sentence markup requires an eSpeak build")
    synth_text = {"espeak": tts_say.synth_espeak_text, "say": tts_say.synth_text, "volcano": _volcano}[tts]
    text_cache = {"espeak": "ESPEAK-TEXT:", "say": "", "volcano": tts_remote.cache_prefix()}[tts]
    # volcano mode: Volcano for sentences, Kokoro for single words (decisions.md #69)
    synth_word, word_cache = (_kokoro, tts_kokoro.cache_prefix()) if tts == "volcano" else (synth_text, text_cache)

    def word_audio(entry: dict) -> bytes:
        text = entry["text"]
        ipa = entry.pop("_audioIpa", None)
        markup = (espeak_markup or {}).get(text)
        if ipa:
            if tts != "espeak":
                raise ValueError(f"Explicit IPA for {text!r} requires eSpeak")
            markup = f"[[{tts_say.ipa_to_espeak(ipa)}]]"
        if markup:
            data, _ = espeak_with_markup(text, markup, rate=120)
        else:
            data, _ = _cached_synth(word_cache + "WORD:" + text, lambda: synth_word(text, rate=120))
        return data

    if collect:
        for w in raw["words"]:
            _cached_synth(word_cache + "WORD:" + w["text"], lambda: synth_word(w["text"], rate=120))
            for form in w.get("formPronunciations", ()):
                word_audio(form)
            for part in w.get("wordParts") or []:
                _cached_synth(word_cache + "WORD:" + part["text"], lambda: synth_word(part["text"], rate=120))
            chunks = w.get("readingChunks") or []
            for ch in chunks if tts == "volcano" and len(chunks) > 1 else []:
                if ch["ipa"] not in phonics_sounds.SET_FILES:
                    _cached_synth(tts_kokoro.cache_prefix() + "CHUNK:" + ch["ipa"], lambda: _kokoro_ipa(ch["ipa"]))
        for w in raw["words"]:
            if w.get("example"):
                _cached_synth(text_cache + "SENT:v2:" + w["example"]["text"], lambda: synth_text(w["example"]["text"]))
        for c in LETTER_IPA if tts == "volcano" else ():
            _letter(c, tts)
        for t in raw["texts"]:
            for s in t["sentences"]:
                _cached_synth(text_cache + "SENT:v2:" + s["text"], lambda: synth_text(s["text"]))
                ke = s.get("keyExplanation")
                for word in (ke or {}).get("substitutions", []):
                    sentence = ke["pattern"].replace("___", word)
                    _cached_synth(text_cache + "SENT:v2:" + sentence, lambda: synth_text(sentence))
        return None
    print(f"packaging {unit_id}")

    for w in raw["words"]:
        short = w["id"].rsplit("-", 1)[-1]
        image_stem = w.pop("_imageStem", w["text"])
        w["audio"] = _write_hashed(audio_dir, short, "mp3", word_audio(w), content_root)
        for index, form in enumerate(w.get("formPronunciations", ())):
            form["audio"] = _write_hashed(audio_dir, f"{short}-form{index}", "mp3", word_audio(form), content_root)
        if not w.get("imageless"):
            img, ext = _image_for(image_stem, images)
            for old in img_dir.glob(f"{short}.*"):
                old.unlink()
            w["image"] = _write_hashed(img_dir, short, ext, img, content_root)
        chunks = w.get("readingChunks") or []
        if len(chunks) > 1:
            for ci, ch in enumerate(chunks):
                if tts == "volcano" and ch["ipa"] in phonics_sounds.SET_FILES:  # a one-sound chunk (y, i): the set's clip
                    ch["audio"] = phonics_sounds.SET_PREFIX + phonics_sounds.SET_FILES[ch["ipa"]] + ".mp3"
                    continue
                if tts == "volcano":  # Kokoro reads the chunk from its IPA (decisions.md #71)
                    d, _ = _cached_synth(tts_kokoro.cache_prefix() + "CHUNK:" + ch["ipa"], lambda: _kokoro_ipa(ch["ipa"]))
                else:
                    d, _ = _cached_synth("ESPK:" + ch["ipa"], lambda: tts_say.synth_ipa(ch["ipa"]))
                ch["audio"] = _write_hashed(audio_dir, f"{short}-c{ci}", "mp3", d, content_root)
        for pi, part in enumerate(w.get("wordParts") or []):
            # a word inside this one (father in grandfather): that word's own recording and picture
            part["audio"] = _write_hashed(audio_dir, f"{short}-p{pi}", "mp3", word_audio(part), content_root)
            stem = part.pop("_imageStem", None)
            if stem:
                img, ext = _image_for(stem, images)
                for old in img_dir.glob(f"{short}-p{pi}.*"):
                    old.unlink()
                part["image"] = _write_hashed(img_dir, f"{short}-p{pi}", ext, img, content_root)
        ex = w.get("example")
        if ex:
            data, timings = _cached_synth(text_cache + "SENT:v2:" + ex["text"], lambda: synth_text(ex["text"]))
            if tts == "volcano":
                timings = tts_remote.align(ex["text"], data, timings)
            ex.setdefault("id", f"{w['id']}-ex")
            ex["audio"] = _write_hashed(audio_dir, f"{short}-ex", "mp3", data, content_root)
            ex["wordTimings"] = [{"token": a, "startMs": b, "endMs": c} for a, b, c in timings]
            ex["targetWordIds"] = [w["id"]]

    for t in raw["texts"]:
        for s in t["sentences"]:
            markup = (espeak_markup or {}).get(s["text"])
            if markup:
                data, timings = espeak_with_markup(s["text"], markup)
            else:
                data, timings = _cached_synth(text_cache + "SENT:v2:" + s["text"], lambda: synth_text(s["text"]))
            if tts == "volcano":
                timings = tts_remote.align(s["text"], data, timings)
            s["audio"] = _write_hashed(audio_dir, s["id"], "mp3", data, content_root)
            s["wordTimings"] = [{"token": a, "startMs": b, "endMs": c} for a, b, c in timings]
            ke = s.get("keyExplanation")
            if ke:
                subs = []
                for i, word in enumerate(ke["substitutions"]):
                    sentence = ke["pattern"].replace("___", word)
                    d, _ = _cached_synth(text_cache + "SENT:v2:" + sentence, lambda: synth_text(sentence))
                    subs.append({"word": word, "audio": _write_hashed(audio_dir, f"{s['id']}-sub{i}", "mp3", d, content_root)})
                ke["substitutions"] = subs

    if PENDING:
        sys.exit(f"{len(PENDING)} Volcano/Kokoro recordings are not cached; run with collect first")

    sticker = next((images / f"sticker-{unit_id}.{e}" for e in ("png", "webp") if (images / f"sticker-{unit_id}.{e}").exists()), None)
    if sticker:
        img = Image.open(sticker).convert("RGBA")
        img.thumbnail((512, 512))
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=85, method=6)
        raw["unit"]["sticker"] = _write_hashed(unit_dir, "sticker", "webp", buf.getvalue(), content_root)

    phonemes = {b["phoneme"] for w in raw["words"] for b in w["phonics"]}
    phonemes |= {b["phoneme"] for w in raw["words"] for c in w.get("readingChunks", []) for b in c["blocks"]}
    raw["phonemeAudio"] = phoneme_library(phonemes, content_root, strict=tts == "volcano",
                                           local_audio=local_phonemes)
    raw["letterAudio"] = letter_library(content_root, tts)
    raw["packVersion"] = "pending"

    pack = ContentPack.model_validate(raw)
    issues = check_pack(pack)
    if issues:
        print("content check issues:\n  " + "\n  ".join(issues))
        sys.exit(1)

    body = pack.model_dump(by_alias=True, exclude_none=False, mode="json")
    content_hash = _h(json.dumps({**body, "packVersion": ""}, sort_keys=True, ensure_ascii=False).encode())
    schema = json.loads((ROOT / "schemas" / "content.schema.json").read_text())
    for old in unit_dir.glob("pack.*.json"):
        old_body = json.loads(old.read_text())
        old_version = old_body.get("packVersion", "")
        if isinstance(old_version, str) and old_version.endswith(f"-{content_hash}"):
            _update_index(pack, old.relative_to(content_root).as_posix(), content_root)
            print(f"  unchanged: {old}")
            return old
    body["packVersion"] = f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}-{content_hash}"
    jsonschema.validate(body, schema)
    data = json.dumps(body, ensure_ascii=False, indent=2).encode()
    pack_rel = _write_hashed(unit_dir, "pack", "json", data, content_root)
    _update_index(pack, pack_rel, content_root)
    print(f"  wrote content/{pack_rel}")
    return content_root / pack_rel


def synthesize_missing() -> None:
    """Render the Volcano sentences and Kokoro words collected by build(..., collect=True) into the cache."""
    items = list(PENDING.values())
    tts_kokoro.fetch([i for i in items if i.get("engine") == "kokoro"], CACHE)
    tts_remote.fetch([i for i in items if i.get("engine") != "kokoro"], CACHE)
    PENDING.clear()


def _update_index(pack: ContentPack, pack_rel: str, content_root: Path) -> None:
    idx_path = content_root / pack.textbook.id / "index.json"
    entries: dict[str, UnitIndexEntry] = {}
    if idx_path.exists():
        for e in ContentIndex.model_validate_json(idx_path.read_text()).units:
            entries[e.unit.id] = e
    entries[pack.unit.id] = UnitIndexEntry(unit=pack.unit, book=pack.book, word_count=len(pack.words), pack=pack_rel)
    idx = ContentIndex(textbook=pack.textbook, units=sorted(entries.values(), key=lambda e: (e.book.id, e.unit.order)))
    idx_path.write_text(json.dumps(idx.model_dump(by_alias=True, mode="json"), ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    for p in sys.argv[1:]:
        build(Path(p))
