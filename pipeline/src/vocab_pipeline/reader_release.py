"""Rebuild a reviewed reader and its packs from the production speech cache and approved word art.

The source may be a private first-pass reader. Only the page renditions, never any
old speech files or cropped context images, are retained. Practice text IDs stay
intact while point reading is split into shorter spoken lines on the printed page.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import shutil

from . import tts_remote, tts_kokoro
from .reading_speech import Speech
from .dialogue import add_dialogues, bubble_prompt
from .models import ContentPack
from .pep_test import alternatives, VOWEL_ORDER
from .package import CACHE, LETTER_IPA
from .reading_lines import playback_groups, split_sentence, split_english, _tokens
from .stage_textbooks import digest, link
from .textbook import reader_word_media, validate, write_json


def sentence_key(speech: Speech, line: dict, turn: dict | None = None) -> str:
    text = (turn or line)["text"]
    if "-bubble" in line["id"]:
        text = bubble_prompt(text)
    return speech.sentence(text, line.get("speaker"))


def prepare_lines(unit: dict, gaps: dict) -> None:
    """Rebase reader examples and context references when a passage becomes several lines."""
    locations = defaultdict(list)
    for section in unit["sections"]:
        result = []
        for entry in section["sentences"]:
            if box := gaps.get(entry["id"]):
                # A reviewed listening blank can have no OCR text of its own.
                entry["boxes"].append(box)
                words = _tokens(split_english(entry["text"])[0])
                entry["tokens"][:0] = [{"text": w, "box": box} for w in words]
            lines = [entry] if section["kind"] == "labels" else split_sentence(entry)
            playback_groups(entry, lines, section["kind"])
            for line in lines:
                for hit in line["targets"]:
                    locations[entry["id"], hit["wordId"], hit["surface"]].append(line["id"])
            result.extend(lines)
        section["sentences"] = result
    for word in unit["words"]:
        example = word["exampleSentenceId"]
        for context in word["contexts"]:
            old = context["sentenceId"]
            line = locations[old, word["id"], context["surface"]].pop(0)
            context["sentenceId"] = line
            if old == example and word["exampleSentenceId"] == example:
                word["exampleSentenceId"] = line
        if grammar := word.get("grammar"):
            old = grammar["sentenceId"]
            grammar["sentenceId"] = next((s["id"] for section in unit["sections"] for s in section["sentences"]
                                          if (s["id"] == old or s["id"].startswith(old+"-line"))
                                          and grammar["example"].lower() in s["text"].lower()), word["exampleSentenceId"])


def render(source: Path, target: Path, speech: Speech, pictures: dict, gaps: dict, translations: dict | None = None, dialogues=(), ocr=None) -> dict:
    manifest = json.loads((source / "reader.json").read_text())
    add_dialogues(manifest, dialogues, ocr)
    target.mkdir(parents=True, exist_ok=True)
    for name in ("reader.js", "reader.css", "index.html"):
        shutil.copyfile(Path(__file__).parents[2] / "textbooks" / name, target / name)
    for page in manifest["pages"].values():
        link(source / page["image"], target / page["image"])
    for key in ("mandarinPronunciationOverrides", "speechOverrideClips", "isolatedWordPronunciationOverrides"):
        manifest.pop(key, None)
    manifest["audioProfile"] = "Doubao Seed TTS 3.0 (cast) / Kokoro af_heart"
    for unit in manifest["units"]:
        uid = unit["id"]
        pack = json.loads((source / unit["pack"]).read_text()) if unit["pack"] else None
        base = Path(unit["pack"]).parent.relative_to("content") if pack else Path("revision") / uid

        def media(path: Path, kind="audio"):
            name = base / kind / f"clip.{digest(path.read_bytes())}{path.suffix}"
            link(path, target / "content" / name)
            return str(name)

        def audio(key: str):
            return media(CACHE / (key + ".mp3"))

        def voice(s, label):
            return speech.word(s["text"], uid) if label else sentence_key(speech, s)

        if pack:
            kinds = {t["id"]: t["kind"] for t in unit["sections"]}
            for text in pack["texts"]:
                for s in text["sentences"]:
                    key = voice(s, kinds[text["id"]] == "labels")
                    s["audio"] = audio(key)
                    raw = json.loads((CACHE / (key + ".json")).read_text())
                    timing = tts_remote.align(s["text"], (CACHE / (key + ".mp3")).read_bytes(), raw) if raw else []
                    s["wordTimings"] = [dict(token=t, startMs=a, endMs=b) for t, a, b in timing]
                    if (s.get("keyExplanation") or {}).get("substitutions"):
                        raise ValueError("Record substitution audio before publication")
            pack["phonemeAudio"] = {ph: audio(speech.ipa(ph)) for ph in pack["phonemeAudio"] if ph}
            pack["letterAudio"] = {ch: audio(speech.ipa(ipa, True)) for ch, ipa in LETTER_IPA.items()}
            for w, rw in zip(pack["words"], unit["words"], strict=True):
                if correction := speech.fixes.get(w["text"]):
                    chunks = [dict(c, atomic=False, seen=False) for c in correction["chunks"]]
                    blocks = [b for c in chunks for b in c["blocks"]]
                    irregular = [i for i, b in enumerate(blocks) if b["type"] == "irregular"]
                    w.update(phonics=blocks, readingChunks=chunks, isException=bool(irregular),
                             irregularBlockIndexes=irregular,
                             defaultBlankOrder=sorted(range(len(blocks)), key=lambda i: VOWEL_ORDER.index(blocks[i]["type"])),
                             blockAlternatives={str(i): alternatives(b) for i, b in enumerate(blocks)})
                    w["ipa"] = rw["ipa"] = "/" + correction["ipa"].strip("/") + "/"
                    for block in blocks:
                        if ph := block["phoneme"]:
                            pack["phonemeAudio"][ph] = audio(speech.ipa(ph))
                w["audio"] = audio(speech.word(w["text"], uid))
                for c in w["readingChunks"]:
                    c["audio"] = audio(speech.ipa(c["ipa"])) if c["ipa"] and len(w["readingChunks"]) > 1 else None
                for part in w["wordParts"]:
                    part.update(audio=audio(speech.word(part["text"])), image=None)
                for form in w.get("formPronunciations", []):
                    past_read = form["text"] == "read" and form["labelZh"] == "过去式"
                    form["audio"] = audio(speech.word("red" if past_read else form["text"]))
                if art := pictures.get((uid, w["text"])):
                    path, caption = art
                    image = media(path, "img")
                    rw["imageSource"] = dict(kind="editorialWordArt", caption=caption)
                elif rw["imageSource"]["kind"] in {"existingWordArt", "editorialWordArt"} and rw["image"]:
                    image = media(source / rw["image"], "img")
                else:
                    image = None
                    rw["imageSource"] = dict(kind="imageless", caption="")
                w.update(image=image, imageless=not image)
            pack["packVersion"] = ""
            pack["packVersion"] = "pep-" + digest(json.dumps(pack, sort_keys=True).encode())
            checked = ContentPack.model_validate(pack)
            for w, rw in zip(checked.words, unit["words"], strict=True):
                rw.update(reader_word_media(w))
            body = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode()
            unit["pack"] = str(Path("content") / base / f"pack.{digest(body)}.json")
            (target / unit["pack"]).write_bytes(body)
        prepare_lines(unit, gaps)
        for section in unit["sections"]:
            for s in section["sentences"]:
                if translation := (translations or {}).get(s["id"]):
                    s["zh"] = translation
                    s.pop("note", None)
                    note = s.get("sourceNoteZh", "").split("整段译文：")[0].strip()
                    if note:
                        s["sourceNoteZh"] = note
                    else:
                        s.pop("sourceNoteZh", None)
                key = voice(s, section["kind"] == "labels")
                s["audio"] = "content/" + audio(key)
                s["voice"] = speech.jobs[key].get("speaker", "af_heart")
                if turn := s.get("turn"):
                    turn["audio"] = "content/" + audio(sentence_key(speech, s, turn))
                for c in s["semanticChunks"]:
                    c["audio"] = "content/" + audio(speech.sentence(c["en"], s.get("speaker")))
    # The standalone shelf and the deployed catalog both need the new pack hashes.
    for catalog in (source / "content").glob("*/index.json"):
        index = json.loads(catalog.read_text())
        units = [u for u in manifest["units"] if u["pack"]]
        for entry, unit in zip(index["units"], units, strict=True):
            entry["pack"] = unit["pack"].removeprefix("content/")
        write_json(target / catalog.relative_to(source), index)
    report = validate(target, manifest)
    write_json(target / "reader.json", manifest)
    write_json(target / "validation.json", report)
    return report


def collect(source: Path, speech: Speech, gaps: dict, dialogues=(), ocr=None) -> None:
    manifest = json.loads((source / "reader.json").read_text())
    add_dialogues(manifest, dialogues, ocr)
    for unit in manifest["units"]:
        if unit["pack"]:
            pack = json.loads((source / unit["pack"]).read_text())
            for w in pack["words"]:
                speech.word(w["text"], unit["id"])
                for part in w["wordParts"]:
                    speech.word(part["text"])
                for form in w.get("formPronunciations", []):
                    past = form["text"] == "read" and form["labelZh"] == "过去式"
                    speech.word("red" if past else form["text"])
                fix = speech.fixes.get(w["text"], {})
                chunks = fix.get("chunks", w["readingChunks"])
                for chunk in chunks:
                    if chunk["ipa"] and len(chunks) > 1:
                        speech.ipa(chunk["ipa"])
                    for block in chunk["blocks"] if fix else ():
                        if block["phoneme"]:
                            speech.ipa(block["phoneme"])
            for ph in pack["phonemeAudio"]:
                if ph:
                    speech.ipa(ph)
            for ph in LETTER_IPA.values():
                speech.ipa(ph, True)
            kinds = {section["id"]: section["kind"] for section in unit["sections"]}
            for t in pack["texts"]:
                for s in t["sentences"]:
                    if kinds[t["id"]] == "labels":
                        speech.word(s["text"], unit["id"])
                    else:
                        sentence_key(speech, s)
        prepare_lines(unit, gaps)
        for t in unit["sections"]:
            for s in t["sentences"]:
                if t["kind"] == "labels":
                    speech.word(s["text"], unit["id"])
                else:
                    sentence_key(speech, s)
                    if turn := s.get("turn"):
                        sentence_key(speech, s, turn)
                for c in s["semanticChunks"]:
                    speech.sentence(c["en"], s.get("speaker"))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--editorial", required=True, type=Path)
    cli.add_argument("--synthesize", action="store_true", help="Request missing clips with project TTS credentials")
    args = cli.parse_args()
    if args.output.exists() and any(args.output.iterdir()):
        cli.error("Use an empty output directory, separate from the original reader")
    options = args.editorial / "release.json"
    settings = json.loads(options.read_text()) if options.exists() else {}
    speech = Speech(settings.get("fixes", {}), settings.get("sounds", {}))
    gaps = settings.get("gaps", {})
    groups = settings.get("dialogues", [])
    ocr = args.editorial.parent / "work" / "ocr-pages"
    collect(args.source, speech, gaps, groups, ocr)
    missing = speech.missing()
    if missing and not args.synthesize:
        cli.error(f"{len(missing)} uncached clips. Use --synthesize to generate missing audio")
    if missing:
        tts_remote.fetch([it for it in missing if "speaker" in it], CACHE)
        tts_kokoro.fetch([it for it in missing if it.get("engine") == "kokoro"], CACHE)
    pictures = {}
    for item in settings.get("pictures", []):
        name = Path(item["file"])
        if name.name != item["file"] or name.suffix not in {".webp", ".svg"}:
            cli.error("Use a reviewed word illustration filename from editorial/art")
        pictures[item["unit"], item["word"]] = (args.editorial / "art" / name, item["caption"])
    report = render(args.source, args.output, speech, pictures, gaps, settings.get("translations"), groups, ocr)
    if settings.get("unitIds"):
        path = args.output / "reader.json"
        manifest = json.loads(path.read_text())
        for unit in manifest["units"]:
            unit["id"] = settings["unitIds"].get(unit["id"], unit["id"])
        validate(args.output, manifest)
        write_json(path, manifest)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
