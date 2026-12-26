"""Build a private, source-linked textbook pilot from OCR and reviewed editorial files."""
from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from difflib import SequenceMatcher
import hashlib
from html import escape
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import subprocess

from PIL import Image, ImageDraw

from .checks import _tokens, check_pack, target_spans
from .models import ContentPack, Word
from .package import _h, build, espeak_with_markup
from .pep_test import enrich_choices, find_word_parts, mark_seen_chunks, word_data
from .tts_say import TOKEN

VIEWER = Path(__file__).resolve().parents[2] / "textbooks"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def rows(path: Path):
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            yield [part.strip() for part in line.split("|")]


def sections(path: Path):
    current = None
    for row in rows(path):
        if row[0].startswith("[") and row[-1].endswith("]"):
            current = [row[0][1:-1]] if len(row) == 1 else [row[0][1:], *row[1:-1], row[-1][:-1]]
        elif current:
            yield current, row
        else:
            raise ValueError(f"{path}: section header required")


def page_number(stem: str) -> int:
    return int(stem.rsplit("-", 1)[-1])


def load_ocr(directory: Path) -> dict:
    return {page_number(path.stem): read_json(path) for path in sorted(directory.glob("p-*.json"))}


def review_ocr(ocr: dict, offset: int, first: int, last: int) -> None:
    for printed in range(first, last + 1):
        print(f"\n--- printed {printed} (PDF {printed + offset})")
        for index, line in enumerate(ocr[printed + offset], 1):
            x, y, _, _ = line["box"]
            print(f'{index:>2} {x:.2f},{y:.2f} {line["text"]}')


def region(lines: list[dict], locator: str) -> tuple[str, list[list[float]], list[dict]]:
    """A locator selects ordered OCR lines, optionally 1-based inclusive token ranges."""
    boxes, tokens, parts = [], [], []
    for part in locator.split(","):
        line_number, _, span = part.partition(".")
        index = int(line_number) - 1
        if not 0 <= index < len(lines):
            raise ValueError(f"OCR line {line_number} out of range")
        line = lines[index]
        if span:
            start, _, end = span.partition(":")
            first, last = int(start), int(end or start)
            if not 0 < first <= last <= len(line["tokens"]):
                raise ValueError(f"OCR token range {part} out of bounds in {line['text']!r}")
            selected = line["tokens"][first - 1:last]
            parts.append(" ".join(token["text"] for token in selected))
            boxes.append(union_box([token["box"] for token in selected]))
            tokens.extend(selected)
        else:
            boxes.append(line["box"])
            tokens.extend(line["tokens"])
            parts.append(line["text"])
    return " ".join(parts), boxes, tokens


def union_box(boxes: list[list[float]]) -> list[float]:
    left = min(box[0] for box in boxes)
    top = min(box[1] for box in boxes)
    right = max(box[0] + box[2] for box in boxes)
    bottom = max(box[1] + box[3] for box in boxes)
    return [round(value, 6) for value in (left, top, right - left, bottom - top)]


def word_sources(path: Path) -> dict:
    source = defaultdict(list)
    for (unit,), (appendix, printed, text, ipa, zh, pos) in sections(path):
        scope, sep, pronunciation = ipa.partition("=")
        source[unit].append({"word": text, "zh": zh, "pos": pos,
                             "textbookIpa": pronunciation if sep else ipa, "ipaScope": scope if sep else text,
                             "appendixPage": int(appendix), "firstPage": int(printed)})
    return source


def read_passages(path: Path, ocr: dict, page_map: dict[int, int], edition: str) -> tuple[dict, dict]:
    by_unit, anchors = defaultdict(dict), {}
    for (unit, page, kind, title), (locator, speaker, text, zh, focus, *notes) in sections(path):
        if kind not in {"dialogue", "passage", "labels"}:
            raise ValueError(f"Unknown reading kind {kind}")
        printed = int(page)
        pdf_page = page_map[printed]
        page_lines = ocr[pdf_page]
        if locator.startswith("@"):
            if not _tokens(text):
                raise ValueError(f"Manual hotspot requires reviewed text: p. {page} {locator}")
            box = [float(value) for value in locator[1:].split(",")]
            validate_box(box)
            raw, boxes, tokens = "", [box], []
        else:
            raw, boxes, tokens = region(page_lines, locator)
        verified = text or raw
        if not _tokens(verified) or not zh or (kind == "dialogue" and not speaker):
            raise ValueError(f"Incomplete reading on printed p. {page}: {locator}")
        texts = by_unit[unit]
        key = (printed, title)
        passage = texts.setdefault(key, {"id": f"{edition}-{unit}-p{printed}-t{len(texts) + 1}",
                                        "kind": kind, "title": title, "speakers": [], "sentences": []})
        if speaker and speaker not in passage["speakers"]:
            passage["speakers"].append(speaker)
        sid = f"{passage['id']}-s{len(passage['sentences']) + 1}"
        sentence = {"id": sid, "text": verified.replace("’", "'"), "zh": zh}
        if speaker:
            sentence["speaker"] = speaker
        if focus:
            chunks = [{"en": en, "zh": meaning} for en, meaning in
                      (chunk.split("=", 1) for chunk in focus.split(";"))]
            if " ".join(chunk["en"] for chunk in chunks) != sentence["text"]:
                raise ValueError(f"{sid}: key chunks must reassemble the text")
            sentence.update(isKeySentence=True, keyExplanation={
                "chunks": chunks, "pattern": sentence["text"], "noteZh": zh, "substitutions": []})
        passage["sentences"].append(sentence)
        anchors[sid] = {"pdfPage": pdf_page, "printedPage": printed, "locator": locator,
                        "rawOcr": raw, "boxes": boxes, "tokens": tokens}
        if notes:
            anchors[sid]["sourceNoteZh"], = notes
    return by_unit, anchors


def attach_targets(sentence: dict, anchor: dict, words: list[dict], overrides: dict) -> list[dict]:
    tokens = _tokens(sentence["text"])
    matches = list(TOKEN.finditer(sentence["text"]))
    raw_tokens = [" ".join(_tokens(token["text"])) for token in anchor["tokens"]]
    # Keep unchanged tokens on a corrected line. A one-for-one replacement keeps its
    # box when the remaining tokens establish the line's order.
    aligned = {}
    for op, start, end, raw_start, raw_end in SequenceMatcher(a=tokens, b=raw_tokens, autojunk=False).get_opcodes():
        if op == "equal" or (op == "replace" and end - start == raw_end - raw_start == 1 and len(tokens) > 1):
            for i, raw_i in zip(range(start, end), range(raw_start, raw_end), strict=True):
                aligned[i] = anchor["tokens"][raw_i]["box"]
    hits = []
    used = set()
    candidates = []
    for word in words:
        override = overrides.get(word["text"])
        if override == "skip":
            continue
        for span in target_spans(tokens, word["text"], word.get("inflectedForms", ())):
            exact = tokens[span.start:span.stop] == _tokens(word["text"])
            # Hyphenated and spaced headwords can have identical token sequences.
            surface = sentence["text"][matches[span.start].start():matches[span.stop - 1].end()]
            literal = word["text"].casefold() == surface.casefold()
            # A repeated word can have one damaged OCR occurrence and one good one.
            specific = overrides.get(f"{word['text']}@{span.start + 1}", override)
            if specific != "skip":
                candidates.append((span, word["id"], specific, exact, literal))
    candidates.sort(key=lambda candidate: (-len(candidate[0]), not candidate[4], not candidate[3]))
    for span, word_id, override, _, _ in candidates:
        if used.isdisjoint(span):
            used.update(span)
            boxes = [aligned[i] for i in span] if all(i in aligned for i in span) else []
            if not boxes and anchor["locator"].startswith("@") and span.start == 0 and span.stop == len(tokens):
                boxes = anchor["boxes"]
            if override:
                if isinstance(override, dict):
                    # A listening gap is part of the line but has no OCR tokens of its own.
                    boxes = [override["gap"]]
                    if boxes[0] not in anchor["boxes"]:
                        anchor["boxes"].append(boxes[0])
                else:
                    boxes = [override]
            hits.append({"wordId": word_id, "start": span.start, "end": span.stop,
                         "surface": " ".join(tokens[i] for i in span), "boxes": boxes})
    hits.sort(key=lambda hit: hit["start"])
    sentence["targetWordIds"] = list(dict.fromkeys(hit["wordId"] for hit in hits))
    return hits


def fingerprint(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def webp(image: Image.Image, *, width: int, quality: int) -> bytes:
    image = image.convert("RGB")
    if image.width > width:
        image.thumbnail((width, image.height), Image.Resampling.LANCZOS)
    output = BytesIO()
    image.save(output, format="WEBP", quality=quality, method=6)
    return output.getvalue()


def export_pages(output: Path, renders: dict, masks: dict) -> dict:
    pages = {}
    for number, path in renders.items():
        with Image.open(path) as source:
            if masks.get(number):
                source = source.convert("RGB")
                draw = ImageDraw.Draw(source)
                for x, y, w, h in masks[number]:
                    draw.rectangle((round(x * source.width), round(y * source.height),
                                    round((x + w) * source.width), round((y + h) * source.height)), fill="white")
            data = webp(source, width=1320, quality=82)
        asset = output / "pages" / f"p{number:03}.{_h(data)}.webp"
        asset.parent.mkdir(parents=True, exist_ok=True)
        asset.write_bytes(data)
        with Image.open(BytesIO(data)) as image:
            pages[number] = {"image": asset.relative_to(output).as_posix(), "width": image.width,
                             "height": image.height, "bytes": len(data)}
    return pages


def art_assets(editorial: Path, work: Path, renders: dict, page_map: dict[int, int],
               artwork: Path) -> tuple[Path, dict]:
    directory = work / "figures"
    directory.mkdir(parents=True, exist_ok=True)
    for path in artwork.iterdir():
        if path.is_file() and path.suffix.lower() in {".png", ".jpg", ".webp", ".svg"}:
            shutil.copyfile(path, directory / path.name)
    sources = {}
    stems = headword_stems(word_sources(editorial / "vocabulary.tsv"))
    for unit, word, page, crop, caption in rows(editorial / "figures.tsv"):
        stem = f"textbook-{unit}-{stems[unit, word]}"
        if page == "art":
            asset = Path(crop)
            if asset.name != crop or asset.suffix.lower() not in {".png", ".jpg", ".webp", ".svg"}:
                raise ValueError(f"{unit} {word}: expected a filename from editorial/art")
            if asset.suffix.lower() == ".svg":
                shutil.copyfile(editorial / "art" / asset, directory / f"{stem}.svg")
            else:
                with Image.open(editorial / "art" / asset) as image:
                    (directory / f"{stem}.webp").write_bytes(webp(image, width=512, quality=88))
            sources[(unit, word)] = (stem, {"kind": "editorialWordArt", "caption": caption})
            continue
        # Legacy figure rows locate a scan. They are never vocabulary artwork.
        continue
    return directory, sources


def slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def headword_stems(source: dict) -> dict:
    """Keep legacy stems for unambiguous words. Disambiguate e.g. face-to-face and face to face."""
    stems = {}
    for unit, entries in source.items():
        groups = defaultdict(list)
        for entry in entries:
            groups[slug(entry["word"])].append(entry["word"])
        for stem, words in groups.items():
            for word in words:
                suffix = hashlib.sha256(word.encode()).hexdigest()[:8]
                stems[unit, word] = stem if len(words) == 1 else f"{stem}-{suffix}"
    return stems


def synthesize(output: Path, sentence: str, tts: str, markup: str | None = None) -> str:
    from .package import _cached_synth
    from .tts_say import synth_espeak_text, synth_text

    provider = {"espeak": synth_espeak_text, "say": synth_text}[tts]
    key = ("ESPEAK-TEXT:" if tts == "espeak" else "") + "SENT:v2:" + sentence
    if markup:
        data, _ = espeak_with_markup(sentence, markup)
    else:
        data, _ = _cached_synth(key, lambda: provider(sentence))
    relative = f"reader-audio/{_h(data)}.mp3"
    path = output / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_bytes(data)
    return relative


def validate_box(box: list[float]) -> None:
    x, y, w, h = box
    if not (x >= 0 and y >= 0 and w > 0 and h > 0 and x+w <= 1.000002 and y+h <= 1.000002):
        raise ValueError(f"Invalid normalized box: {box}")


def load_grammar(editorial: Path) -> dict:
    return {(unit, word): {"noteZh": note, "printedPage": int(page), "example": example}
            for unit, word, note, page, example in rows(editorial / "grammar.tsv")}


def load_usage(editorial: Path) -> dict:
    path = editorial / "usage.tsv"
    if not path.exists():
        return {}
    return {(unit, int(page), word, form): note for unit, page, word, form, note in rows(path)}


def load_target_overrides(editorial: Path) -> dict:
    path = editorial / "target-overrides.tsv"
    overrides = defaultdict(dict)
    if path.exists():
        for unit, page, locator, word, action in rows(path):
            target = overrides[(unit, int(page), locator)]
            if action == "skip":
                target[word] = action
            else:
                box = [float(value) for value in action.removeprefix("gap:").split(",")]
                validate_box(box)
                target[word] = {"gap": box} if action.startswith("gap:") else box
    return overrides


def load_inflected_forms(editorial: Path, source: dict) -> dict:
    path = editorial / "forms.tsv"
    forms = defaultdict(list)
    if not path.exists():
        return forms
    headwords = {(unit, entry["word"]) for unit, entries in source.items() for entry in entries}
    for unit, word, form in rows(path):
        key = (unit, word)
        if key not in headwords or not _tokens(form) or _tokens(form) == _tokens(word):
            raise ValueError(f"{path}: invalid form entry {unit} | {word} | {form}")
        if form not in forms[key]:
            forms[key].append(form)
    return forms


def load_form_audio(editorial: Path, source: dict, forms: dict, page_map: dict) -> dict:
    path = editorial / "form-audio.tsv"
    result = defaultdict(list)
    if not path.exists():
        return result
    headwords = {(unit, entry["word"]) for unit, entries in source.items() for entry in entries}
    for unit, word, text, label, ipa, page, audio_ipa in rows(path):
        key = (unit, word)
        printed = int(page)
        if key not in headwords or text not in [word, *forms.get(key, ())] or printed not in page_map or not (label and ipa):
            raise ValueError(f"{path}: invalid pronunciation reference {unit} | {word} | {text}")
        result[key].append({"text": text, "labelZh": label, "textbookIpa": ipa, "printedPage": printed,
                            **({"_audioIpa": audio_ipa} if audio_ipa else {})})
    return result


def load_glossary_fallbacks(editorial: Path, source: dict) -> dict:
    path = editorial / "glossary-only.tsv"
    if not path.exists():
        return {}
    headwords = {(unit, entry["word"]): entry["appendixPage"]
                 for unit, entries in source.items() for entry in entries}
    approved = {}
    for unit, word in rows(path):
        key = (unit, word)
        if key not in headwords:
            raise ValueError(f"{path}: unknown headword {unit} | {word}")
        approved[key] = headwords[key]
    return approved


def espeak_markup_for(texts: dict, source: dict, editorial: Path) -> tuple[dict[str, str], int]:
    candidates = {entry["word"] for entries in source.values() for entry in entries}
    for passages in texts.values():
        for passage in passages.values():
            for sentence in passage["sentences"]:
                candidates.add(sentence["text"])
                candidates.update(chunk["en"] for chunk in sentence.get("keyExplanation", {}).get("chunks", ()))
    markup = {}
    names_path = editorial / "mandarin.tsv"
    names = {name.lower(): spoken for name, spoken in rows(names_path)} if names_path.exists() else {}
    aliases_path = editorial / "speech-aliases.tsv"
    aliases = {term.lower(): spoken for term, spoken in rows(aliases_path)} if aliases_path.exists() else {}
    mandarin_clips = 0
    if phrases := names.keys() | aliases.keys():
        alternatives = "|".join(re.escape(name) for name in sorted(phrases, key=lambda name: (-len(name), name)))
        pattern = re.compile(rf"\b({alternatives})\b([,.!?]?)", re.IGNORECASE)
        punctuation = str.maketrans(",.!?", "，。！？")
        for text in candidates:
            segments = []
            previous = 0
            mandarin = False
            for match in pattern.finditer(text):
                segments.append(escape(text[previous:match.start()]))
                spelling = match.group(1).lower()
                if spelling in aliases:
                    segments.append(aliases[spelling] + match.group(2))
                else:
                    spoken = escape(names[spelling]) + match.group(2).translate(punctuation)
                    segments.append(f'<voice xml:lang="cmn">{spoken}</voice>')
                    mandarin = True
                previous = match.end()
            if segments:
                markup[text] = "".join(segments) + escape(text[previous:])
                mandarin_clips += mandarin
    # The student books use spaced slashes for alternatives in listening tasks.
    # Keep the original typography and token offsets while voicing the choice.
    for text in candidates:
        if " / " in text:
            markup[text] = markup.get(text, escape(text)).replace(" / ", " or ")
    override_path = editorial / "speech-overrides.tsv"
    if override_path.exists():
        for text, spoken in rows(override_path):
            if text not in candidates or not spoken:
                raise ValueError(f"{override_path}: invalid playback override for {text!r}")
            markup[text] = spoken
    return markup, mandarin_clips


def unit_words(source: dict, pronunciation: dict, figures: dict, art: Path, edition: str,
               audio_ipa: dict | None = None, approved_parts: set[tuple[str, str, str]] | None = None) -> dict:
    stems = headword_stems(source)
    words_by_unit = {}
    for unit, entries in source.items():
        words = []
        for row in entries:
            # A homograph can have a different reading in another unit (e.g. mm).
            headword = row["word"]
            key = f"{unit}::{headword}"
            reading = {headword: pronunciation[key]} if key in pronunciation else pronunciation
            word = word_data(row, f"{edition}-{unit}", reading, art)
            # The standard packager uses the suffix after the final hyphen for media stems.
            word["id"] = f"{edition}-{unit}-w{stems[unit, row['word']].replace('-', '_')}"
            if ipa := (audio_ipa or {}).get((unit, row["word"])):
                word["_audioIpa"] = ipa
            if row["word"] == "orange" and row["pos"] == "n.":
                word["_imageStem"] = "orange-fruit"
            choice = figures.get((unit, row["word"]))
            if choice:
                word["_imageStem"] = choice[0]
            word["imageless"] = not any(art.glob(f"{word['_imageStem']}.*"))
            words.append(word)
        enrich_choices(words)
        words_by_unit[unit] = words
    all_words = [word for words in words_by_unit.values() for word in words]
    mark_seen_chunks(all_words)
    first_by_surface = {}
    for word in all_words:
        first_by_surface.setdefault(word["text"].lower(), word)
    matched_parts = set()
    for unit, words in words_by_unit.items():
        for word in words:
            parts = []
            for part in find_word_parts(word, first_by_surface):
                key = (unit, word["text"], part["text"])
                if approved_parts is not None and key not in approved_parts:
                    continue
                matched_parts.add(key)
                if ipa := first_by_surface[part["text"].lower()].get("_audioIpa"):
                    part["_audioIpa"] = ipa
                parts.append(part)
            word["wordParts"] = parts
    if approved_parts and (missing := approved_parts - matched_parts):
        raise ValueError(f"Approved word parts no longer match their reading chunks: {sorted(missing)}")
    return words_by_unit


def belongs_in_pack(text: dict, anchors: dict, unit: dict) -> bool:
    printed = anchors[text["sentences"][0]["id"]]["printedPage"]
    return unit["start"] <= printed <= unit["end"] or printed in unit.get("supplementaryReadingPages", ())


def printed_page_map(book: dict, renders: dict) -> dict[int, int]:
    expected = range(book["firstPrintedPage"], book["lastPrintedPage"] + 1)
    if "printedToPdfPage" in book:
        mapping = {int(printed): pdf for printed, pdf in book["printedToPdfPage"].items()}
    else:
        mapping = {printed: printed + book["printedPageOffset"] for printed in expected}
    if set(mapping) != set(expected) or len(set(mapping.values())) != len(mapping) or not set(mapping.values()) <= renders.keys():
        raise ValueError("Printed pages must map to distinct rendered PDF pages")
    return mapping


def rendition_masks(book: dict, pages: dict, anchors: dict) -> dict:
    protected = defaultdict(list)
    for anchor in anchors.values():
        protected[anchor["pdfPage"]].extend(anchor["boxes"])
    masks = defaultdict(list)
    for mask in book.get("renditionMasks", ()):
        page = mask["pdfPage"]
        if page not in pages or not mask["reason"].strip():
            raise ValueError(f"Invalid rendition mask for PDF page {page}")
        box = mask["box"]
        validate_box(box)
        x, y, w, h = box
        if any(x < a + c and a < x + w and y < b + d and b < y + h for a, b, c, d in protected[page]):
            raise ValueError(f"Rendition mask obscures a reviewed hotspot on PDF page {page}")
        masks[page].append(box)
    return masks


def reader_word_media(word: Word) -> dict:
    forms = [{**form.model_dump(by_alias=True), "audio": f"content/{form.audio}"}
             for form in word.form_pronunciations]
    return {
        "audio": f"content/{word.audio}",
        "image": f"content/{word.image}" if word.image else None,
        "readingChunks": [{"text": chunk.text, "ipa": chunk.ipa, "audio": f"content/{chunk.audio or word.audio}"}
                          for chunk in word.reading_chunks],
        "wordParts": [{"text": part.text, "zh": part.zh, "start": part.chunk_start, "end": part.chunk_end,
                       "audio": f"content/{part.audio}",
                       "image": f"content/{part.image}" if part.image else None} for part in word.word_parts],
        **({"formPronunciations": forms} if forms else {}),
    }


def assemble(args: argparse.Namespace) -> None:
    review = args.editorial
    book = read_json(review / "book.json")
    edition = book["edition"]
    ocr = load_ocr(args.work / "ocr-pages")
    renders = {page_number(p.stem): p for p in sorted((args.work / "pages").glob("p-*.png"))}
    if set(ocr) != set(renders) or set(renders) != set(range(1, book["pageCount"] + 1)):
        raise ValueError("The book, rendered pages, and OCR pages must cover the same PDF page range")
    page_map = printed_page_map(book, renders)
    excluded_pages = set(book.get("excludedPdfPages", ()))
    if not excluded_pages <= renders.keys() or excluded_pages.intersection(page_map.values()):
        raise ValueError("Excluded PDF pages must exist and be outside the printed-page map")
    source = word_sources(review / "vocabulary.tsv")
    forms = load_inflected_forms(review, source)
    form_audio = load_form_audio(review, source, forms, page_map)
    approved_fallbacks = load_glossary_fallbacks(review, source)
    texts, anchors = read_passages(review / "readings.tsv", ocr, page_map, edition)
    markup, mandarin_clips = espeak_markup_for(texts, source, review) if args.tts == "espeak" else ({}, 0)
    audio_path = review / "word-audio.tsv"
    audio_ipa = {(unit, word): ipa for unit, word, ipa in rows(audio_path)} if audio_path.exists() else {}
    if audio_ipa and (args.tts != "espeak" or audio_ipa.keys() - {(unit, entry["word"])
                       for unit, entries in source.items() for entry in entries}):
        raise ValueError(f"{audio_path}: isolated-word overrides require eSpeak and known headwords")
    grammar = load_grammar(review)
    usage = load_usage(review)
    overrides = load_target_overrides(review)
    pronunciation = {}
    with args.phonics.open(encoding="utf-8", newline="") as handle:
        for word, *spec in csv.reader((line for line in handle if line.strip() and not line.startswith("#")),
                                     delimiter="\t"):
            pronunciation[word] = spec
    art, figures = art_assets(review, args.work, renders, page_map, args.art)
    learner_renders = {page: path for page, path in renders.items() if page not in excluded_pages}
    masks = rendition_masks(book, learner_renders, anchors)
    parts_path = review / "word-parts.tsv"
    approved_parts = {tuple(row) for row in rows(parts_path)} if parts_path.exists() else set()
    words_by_unit = unit_words(source, pronunciation, figures, art, edition, audio_ipa, approved_parts)
    manifest_units = []
    output = args.output
    content = output / "content"
    all_hits = {}
    # Put standard learning packs under their own edition-specific catalog for local use.
    textbook = {"id": edition, "name": book["title"]}
    for order, unit in enumerate(book["units"], 1):
        unit_id = unit["id"]
        words = words_by_unit.get(unit_id, [])
        for word in words:
            word["inflectedForms"] = forms.get((unit_id, word["text"]), [])
            if pronunciations := form_audio.get((unit_id, word["text"])):
                word["formPronunciations"] = pronunciations
        if len(words) != unit["wordCount"] or len(words) != len({word["id"] for word in words}):
            raise ValueError(f"{unit_id}: wrong number of unique official headwords")
        passages = list(texts[unit_id].values())
        if not passages:
            raise ValueError(f"{unit_id}: no reviewed reading sections")
        examples = defaultdict(list)
        fallback_examples = {}
        source_words = {word["id"]: word["text"] for word in words}
        for passage in passages:
            is_core = belongs_in_pack(passage, anchors, unit)
            for sentence in passage["sentences"]:
                sid = sentence["id"]
                anchor = anchors[sid]
                correction = overrides.get((unit_id, anchor["printedPage"], anchor["locator"]), {})
                all_hits[sid] = attach_targets(sentence, anchor, words, correction)
                if is_core:
                    for wid in sentence["targetWordIds"]:
                        rank = (passage["kind"] == "labels", sentence["text"][-1] not in ".?!",
                                passage["kind"] != "dialogue")
                        examples[wid].append((rank, sid))
                elif passage["kind"] == "labels":
                    for wid in sentence["targetWordIds"]:
                        headword = source_words[wid]
                        approved_page = approved_fallbacks.get((unit_id, headword))
                        if approved_page == anchor["printedPage"] and _tokens(headword) == _tokens(sentence["text"]):
                            fallback_examples.setdefault(wid, sid)
        used_fallbacks = {}
        if words:
            for word in words:
                wid = word["id"]
                matches = examples[wid]
                if matches:
                    word["exampleSentenceId"] = min(matches, key=lambda match: match[0])[1]
                elif wid in fallback_examples:
                    word["exampleSentenceId"] = used_fallbacks[wid] = fallback_examples[wid]
                else:
                    raise ValueError(f"{unit_id} {word['text']}: no source reading or label")
            fallback_ids = set(used_fallbacks.values())
            pack_texts = []
            for text in passages:
                sentences = text["sentences"] if belongs_in_pack(text, anchors, unit) else [
                    sentence for sentence in text["sentences"] if sentence["id"] in fallback_ids
                ]
                if sentences:
                    kind = "passage" if text["kind"] == "labels" else text["kind"]
                    pack_texts.append({**text, "kind": kind, "sentences": sentences})
            enriched = args.work / "enriched" / f"{edition}-{unit_id}.json"
            write_json(enriched, {"textbook": textbook, "book": {"id": edition, "name": book["title"]},
                                  "unit": {"id": f"{edition}-{unit_id}", "title": unit["title"], "order": order},
                                  "words": words, "texts": pack_texts})
            pack_path = build(enriched, content_root=content, images=art, tts=args.tts, local_phonemes=True,
                              espeak_markup=markup)
            pack = ContentPack.model_validate_json(pack_path.read_bytes())
            pack_sentences = {s.id: s for t in pack.texts for s in t.sentences}
        else:
            pack_path, pack, pack_sentences = None, None, {}

        reader_sections = []
        contexts = defaultdict(list)
        for passage in passages:
            sections_sentences = []
            for sentence in passage["sentences"]:
                sid = sentence["id"]
                anchor = anchors[sid]
                stored = pack_sentences.get(sid)
                clip = (f"content/{stored.audio}" if stored else
                        synthesize(output, sentence["text"], args.tts, markup.get(sentence["text"])))
                chunks = [{**chunk, "audio": synthesize(output, chunk["en"], args.tts, markup.get(chunk["en"]))}
                          for chunk in sentence.get("keyExplanation", {}).get("chunks", ())]
                hits = all_hits[sid]
                for hit in hits:
                    note = usage.get((unit_id, anchor["printedPage"], source_words[hit["wordId"]], hit["surface"]))
                    contexts[hit["wordId"]].append({
                        "sentenceId": sid, "sectionId": passage["id"], "printedPage": anchor["printedPage"],
                        "surface": hit["surface"], "kind": passage["kind"],
                        **({"usageZh": note} if note else {}),
                    })
                sections_sentences.append({**{key: value for key, value in sentence.items() if key != "keyExplanation"},
                                           "audio": clip, "targets": hits, "semanticChunks": chunks, **anchor})
            reader_sections.append({**passage, "printedPage": sections_sentences[0]["printedPage"],
                                    "pdfPage": sections_sentences[0]["pdfPage"], "sentences": sections_sentences})

        reader_words = []
        if pack:
            for row, word in zip(source[unit_id], pack.words, strict=True):
                assert row["word"] == word.text
                figure = figures.get((unit_id, word.text))
                note = grammar.get((unit_id, word.text))
                if note:
                    match = next((s["id"] for section in reader_sections for s in section["sentences"]
                                  if s["printedPage"] == note["printedPage"]
                                  and re.search(re.escape(note["example"]), s["text"], re.IGNORECASE)), None)
                    if not match:
                        raise ValueError(f"{unit_id} {word.text}: invalid grammar anchor")
                    note = {**note, "sentenceId": match}
                reader_words.append({
                    "id": word.id, "text": word.text, "zh": word.zh, "pos": word.pos, "ipa": word.ipa,
                    **({"inflectedForms": word.inflected_forms} if word.inflected_forms else {}),
                    **({"glossaryOnlyExample": True} if word.id in used_fallbacks else {}),
                    "textbookIpa": row["textbookIpa"], "textbookIpaScope": row["ipaScope"],
                    "source": {key: row[key] for key in ("appendixPage", "firstPage")},
                    **reader_word_media(word),
                    "imageSource": figure[1] if figure else {"kind": "existingWordArt" if word.image else "imageless", "caption": word.zh},
                    "grammar": note, "exampleSentenceId": word.example_sentence_id, "contexts": contexts[word.id],
                })
        manifest_units.append({**unit, "pack": pack_path.relative_to(output).as_posix() if pack_path else None,
                               "sections": reader_sections, "words": reader_words})

    page_assets = export_pages(output, learner_renders, masks)
    reverse_pages = {pdf: printed for printed, pdf in page_map.items()}
    for number, asset in page_assets.items():
        asset["printedPage"] = reverse_pages.get(number)
    manifest = {"schemaVersion": 1, "book": book, "pdfSha256": fingerprint(args.pdf),
                "coordinateSystem": "normalized-top-left-xywh", "audioProfile": f"{args.tts} English pilot",
                "mandarinPronunciationOverrides": mandarin_clips,
                "speechOverrideClips": len(markup),
                "isolatedWordPronunciationOverrides": len(audio_ipa),
                "pages": page_assets, "units": manifest_units}
    report = validate(output, manifest)
    for name in ("reader.css", "reader.js", "index.html"):
        shutil.copyfile(VIEWER / name, output / name)
    write_json(output / "reader.json", manifest)
    current_pages = {output / page["image"] for page in page_assets.values()}
    for page in (output / "pages").glob("p[0-9][0-9][0-9].*.webp"):
        if page not in current_pages:
            page.unlink()
    write_json(output.parent / "verification.json", report)
    print(json.dumps(report, ensure_ascii=False, indent=2))


def validate(root: Path, manifest: dict, decode_audio: bool = False) -> dict:
    assets = set()

    def asset(relative: str) -> None:
        if relative in assets:
            return
        path = root / relative
        if not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Missing asset: {relative}")
        checksum = re.search(r"(?:^|\.)([0-9a-f]{10})\.[a-z0-9]+$", path.name)
        if checksum and not fingerprint(path).startswith(checksum[1]):
            raise ValueError(f"Media checksum disagrees with its name: {relative}")
        assets.add(relative)

    pages = manifest["pages"]
    for page in pages.values():
        asset(page["image"])
        if (root / page["image"]).stat().st_size != page["bytes"]:
            raise ValueError(f"Wrong WebP byte count: {page['image']}")
        with Image.open(root / page["image"]) as image:
            if image.size != (page["width"], page["height"]) or image.format != "WEBP":
                raise ValueError(f"Wrong page rendition: {page['image']}")
    source_pages = manifest["book"]["pageCount"]
    excluded_pages = set(manifest["book"].get("excludedPdfPages", ()))
    if set(map(int, pages)) != set(range(1, source_pages + 1)) - excluded_pages:
        raise ValueError("Learner page renditions disagree with the source PDF and exclusion list")
    report = {"pages": len(pages), "sourcePages": source_pages, "excludedPdfPages": sorted(excluded_pages),
              "maskedPdfPages": sorted({mask["pdfPage"] for mask in manifest["book"].get("renditionMasks", ())}),
              "units": [], "assets": 0, "pageBytes": sum(p["bytes"] for p in pages.values())}
    for unit in manifest["units"]:
        words = {word["id"]: word for word in unit["words"]}
        sentences = {}
        occurrences = set()
        located_targets = 0
        groups = unit["sections"]
        if unit["pack"]:
            asset(unit["pack"])
            pack = ContentPack.model_validate_json((root / unit["pack"]).read_bytes())
            if check_pack(pack) or [word.id for word in pack.words] != list(words):
                raise ValueError(f"{unit['pack']}: content pack and reader disagree")
            for word in pack.words:
                reader_word = words[word.id]
                if (word.text, word.zh, word.pos, word.ipa, word.inflected_forms) != (
                        reader_word["text"], reader_word["zh"], reader_word["pos"],
                        reader_word["ipa"], reader_word.get("inflectedForms", [])):
                    raise ValueError(f"{word.id}: the app pack and reader use different vocabulary data")
                if any(reader_word.get(field) != value for field, value in reader_word_media(word).items()):
                    raise ValueError(f"{word.id}: the app pack and reader use different vocabulary media")
            for path in (*pack.phoneme_audio.values(), *pack.letter_audio.values()):
                asset(f"content/{path}")
        for text in groups:
            end = 0
            for index, sentence in enumerate(text["sentences"]):
                sid = sentence["id"]
                if turn := sentence.get("turn"):
                    count = turn["count"]
                    parts = text["sentences"][index:index + count]
                    if (index < end or count < 2 or len(parts) != count or not turn["boxes"]
                            or turn["text"] != " ".join(p["text"] for p in parts)
                            or any(p["pdfPage"] != sentence["pdfPage"] or p.get("speaker") != sentence.get("speaker")
                                   or p.get("voice") != sentence.get("voice")
                                   or p["id"].rsplit("-line", 1)[0] != sid.rsplit("-line", 1)[0] for p in parts)):
                        raise ValueError(f"Invalid combined reading: {sid}")
                    end = index + count
                    asset(turn["audio"])
                    for box in turn["boxes"]:
                        validate_box(box)
                if sid in sentences or not sentence["boxes"]:
                    raise ValueError(f"Invalid sentence id or missing hotspot: {sid}")
                sentences[sid] = sentence
                page = pages.get(sentence["pdfPage"]) or pages.get(str(sentence["pdfPage"]))
                if not page or page["printedPage"] != sentence["printedPage"]:
                    raise ValueError(f"Incorrect page mapping: {sid}")
                for box in sentence["boxes"]:
                    validate_box(box)
                for hit in sentence["targets"]:
                    if hit["wordId"] not in words or " ".join(_tokens(sentence["text"])[hit["start"]:hit["end"]]) != hit["surface"]:
                        raise ValueError(f"Invalid target occurrence: {sid} {hit}")
                    occurrences.add((sid, hit["wordId"], hit["surface"]))
                    for box in hit["boxes"]:
                        validate_box(box)
                        x, y = box[0] + box[2] / 2, box[1] + box[3] / 2
                        if not any(a <= x <= a + w and b <= y <= b + h for a, b, w, h in sentence["boxes"]):
                            raise ValueError(f"Word box outside its source line: {sid} {hit}")
                    located_targets += bool(hit["boxes"])
                asset(sentence["audio"])
                for chunk in sentence["semanticChunks"]:
                    asset(chunk["audio"])
        if len(words) != unit["wordCount"]:
            raise ValueError(f"{unit['id']}: incorrect word count")
        for word in words.values():
            if word["image"]:
                asset(word["image"])
            asset(word["audio"])
            if (not word["readingChunks"] or "".join(c["text"] for c in word["readingChunks"]) != word["text"]
                    or not word["zh"] or not word["pos"] or not word["contexts"]):
                raise ValueError(f"Incomplete source word: {word['id']}")
            for chunk in word["readingChunks"]:
                asset(chunk["audio"])
            for form in word.get("formPronunciations", ()):
                asset(form["audio"])
            for part in word["wordParts"]:
                asset(part["audio"])
                if part["image"]:
                    asset(part["image"])
            if not any(c["sentenceId"] == word["exampleSentenceId"] for c in word["contexts"]):
                raise ValueError(f"Missing source example: {word['id']}")
            if word.get("glossaryOnlyExample"):
                example = sentences[word["exampleSentenceId"]]
                if (example["printedPage"] != word["source"]["appendixPage"]
                        or _tokens(example["text"]) != _tokens(word["text"])):
                    raise ValueError(f"Glossary-only example disagrees with word-list source: {word['id']}")
            for context in word["contexts"]:
                if (context["sentenceId"], word["id"], context["surface"]) not in occurrences:
                    raise ValueError(f"Missing backlink: {word['id']} {context}")
        report["units"].append({"unit": unit["id"], "words": len(words), "sections": len(groups),
                                "readings": len(sentences), "linkedOccurrences": sum(len(s["targets"]) for s in sentences.values()),
                                "locatedOccurrences": located_targets,
                                "glossaryFallbackWords": sum(word.get("glossaryOnlyExample", False) for word in words.values()),
                                "grammarReminders": sum(word["grammar"] is not None for word in words.values())})
    report["assets"] = len(assets)
    audio_assets = [relative for relative in sorted(assets) if relative.endswith(".mp3")]
    report["audioAssets"] = len(audio_assets)
    if decode_audio:
        by_hash = {fingerprint(root / relative): relative for relative in audio_assets}
        with ThreadPoolExecutor(max_workers=6) as workers:
            list(workers.map(lambda relative: decode(root / relative), by_hash.values()))
        report["uniqueAudioDecoded"] = len(by_hash)
    return report


def decode(path: Path) -> None:
    result = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror",
                             "-i", str(path), "-map", "0:a:0", "-f", "s16le", "-"],
                            check=True, capture_output=True)
    if not result.stdout or not any(result.stdout):
        raise ValueError(f"Empty or silent audio: {path}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    inspect = commands.add_parser("inspect", help="print OCR lines with 1-based locators")
    inspect.add_argument("ocr", type=Path)
    inspect.add_argument("first", type=int)
    inspect.add_argument("last", type=int)
    inspect.add_argument("--offset", type=int, default=0)
    build_cli = commands.add_parser("build", help="package reviewed content and local reader")
    for name in ("pdf", "work", "editorial", "output", "phonics", "art"):
        build_cli.add_argument(f"--{name}", required=True, type=Path)
    build_cli.add_argument("--tts", choices=["espeak", "say"], default="espeak")
    verify = commands.add_parser("verify", help="recheck a local reader bundle")
    verify.add_argument("output", type=Path)
    verify.add_argument("--decode-audio", action="store_true")
    verify.add_argument("--pdf", type=Path, help="check the bundle's source fingerprint")
    args = parser.parse_args()
    if args.command == "inspect":
        review_ocr(load_ocr(args.ocr), args.offset, args.first, args.last)
    elif args.command == "build":
        assemble(args)
    else:
        manifest = read_json(args.output / "reader.json")
        if args.pdf and fingerprint(args.pdf) != manifest["pdfSha256"]:
            raise ValueError(f"The source PDF has changed: {args.pdf}")
        report = validate(args.output, manifest, args.decode_audio)
        if args.pdf:
            report["sourceSha256"] = manifest["pdfSha256"]
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
