"""Build development-only PEP practice packs from the catalog, vocabulary and test texts."""
from __future__ import annotations

import argparse
import csv
import json
import re
from collections import defaultdict
from pathlib import Path

from .checks import _tokens, target_spans
from .package import ROOT, build, synthesize_missing
from .tts_say import ipa_to_espeak

SOURCE = ROOT / "pipeline/input/pep"
TEACHING = SOURCE / "test"
TEXTS = ROOT / "pipeline/fixtures/pep-test-texts.json"
# Per-word corrections checked against the Oxford Learner's Dictionaries (zh / pos), and the
# quiz options: meaningOptions (look/sound-alike words) and wordOptions (close meaning or sound).
# Keyed by word text, or "text (pos)" where one spelling has two senses (orange).
LEXICON = ROOT / "pipeline/fixtures/pep-test-lexicon.json"
# Own example sentences (Word.example) for words the practice texts do not use; same keys as LEXICON.
EXAMPLES = ROOT / "pipeline/fixtures/pep-test-examples.json"
DEFAULT_OUTPUT = ROOT / "data/pep-test/content"
SIGHT_WORDS = {"can", "me", "us", "them"}
MORPHEMES = {
    "grandma": ("grand", "ma"), "grandpa": ("grand", "pa"),
    "grandmother": ("grand", "mother"), "grandfather": ("grand", "father"),
    "windy": ("wind", "y"), "taller": ("tall", "er"),
    "shorter": ("short", "er"), "wider": (("wid", "wide"), "er"),
}
CONFUSABLES = [
    ("ear", "eye"), ("say", "share"), ("hand", "arm"), ("mum", "dad"),
    ("grandma", "grandpa"), ("father", "mother"), ("brother", "sister"),
    ("cat", "pet"), ("panda", "red panda"), ("tiger", "lion"), ("tree", "three"),
    ("farm", "garden"), ("green", "blue"), ("brown", "blue"),
    ("one", "two"), ("four", "five"), ("six", "seven"), ("eight", "eat"),
    ("taller", "shorter"),
]
SYNONYMS = [
    {"dad", "father"}, {"mum", "mother"}, {"grandma", "grandmother"},
    {"grandpa", "grandfather"}, {"hi", "hello"},
]
VOWEL_ORDER = ["irregular", "vowel_team", "r_controlled", "magic_e", "short_vowel", "long_vowel",
               "consonant_digraph", "consonant_blend", "consonant", "silent"]
ALTERNATIVES = {
    "consonant": "b d p t m n r l s c k f v g h j".split(),
    "consonant_digraph": "sh ch th ph ck ng wh ss ll".split(),
    "short_vowel": list("aeiou"), "long_vowel": list("aeiouy"),
    "vowel_team": "ai ay ea ee ie oa oi oo ou ow ue".split(),
    "r_controlled": "ar er ir or ur".split(),
    "magic_e": list("aeio"), "silent": "e k w t b".split(),
    "irregular": "ai ea ie oo a e i o u".split(),
    "consonant_blend": "st sp sk bl cl fl tr dr gr".split(),
}


def read_rows(name: str):
    with (TEACHING / name).open(encoding="utf-8", newline="") as source:
        yield from csv.reader((line for line in source if line.strip() and not line.startswith("#")), delimiter="\t")


# r-controlled vowels, incl. the trigraphs taught as one sound (sh|are, air, ear, h|ere)
R_CONTROLLED = {"ar", "er", "ir", "or", "ur", "are", "air", "ear", "ere", "eer", "ore"}


def make_block(piece: str) -> dict:
    grapheme, ipa = piece.split(":", 1)
    if ipa in {"-", "~"}:
        kind, ipa = ("magic_e" if ipa == "~" else "silent"), ""
    elif ipa.startswith("!"):
        kind, ipa = "irregular", ipa[1:]
    elif ipa in {"ʊ", "əl", "wʌ", "ɪ"}:
        kind = "short_vowel"
    elif ipa.endswith("r") and (grapheme.lower() in set(R_CONTROLLED) | {"ure", "our"} or len(ipa)>1):
        kind = "r_controlled"
    elif grapheme[0].lower() in "aeiouy" and ipa not in {"j", "ŋ"}:
        if len(grapheme) > 1:
            kind = "vowel_team"
        else:
            kind = "short_vowel" if ipa in {"æ", "ɛ", "ɪ", "ʌ", "ə", "ɑ"} else "long_vowel"
    elif len(grapheme) > 1:
        kind = "consonant_digraph"
    else:
        kind = "consonant"
    ipa_to_espeak(ipa)
    return {"grapheme": grapheme.replace("_", " "), "phoneme": ipa, "type": kind}


def alternatives(block: dict) -> list[str]:
    answer, kind = block["grapheme"].lower(), block["type"]
    pool = ALTERNATIVES[kind]
    base = answer[0] if answer else ""
    if kind == "irregular" and base not in "aeiouy":
        pool = ALTERNATIVES["consonant_digraph"] + ALTERNATIVES["consonant"]
    if kind == "vowel_team" and answer == "le":
        pool = ["el", "al", "il", *pool]
    return [choice for choice in pool if choice != answer][:3]


def reading_groups(spec: str) -> list[dict]:
    chunks = []
    for group in spec.split("|"):
        blocks = [make_block(piece) for piece in group.split()]
        chunks.append({"text": "".join(b["grapheme"] for b in blocks),
                       "ipa": "".join(b["phoneme"] for b in blocks), "blocks": blocks})
    return chunks


def morpheme(part: str | tuple[str, str], role: str) -> dict:
    """A part as written in the word; (text, base) when the base word's spelling changed (wid, wide)."""
    text, base = (part, None) if isinstance(part, str) else part
    return {"text": text, "role": role, **({"base": base} if base else {})}


def word_data(entry: dict, unit_id: str, pron: dict[str, list[str]], art: Path) -> dict:
    word = entry["word"]
    spelling, *reading = pron[word]
    groups = reading_groups(spelling)
    chunks = reading_groups(reading[0]) if reading else groups
    blocks = [block for group in groups for block in group["blocks"]]
    if "".join(b["grapheme"] for b in blocks) != word:
        raise ValueError(f"{word}: groups do not reproduce spelling")
    irregular = [i for i, block in enumerate(blocks) if block["type"] == "irregular"]
    image_stem = "orange-fruit" if word == "orange" and unit_id == "pep-test-g3a-u4" else word.lower()
    return {
        "id": f"{unit_id}-w{word.lower().replace(' ', '-').replace(chr(39), '')}", "text": word,
        "zh": entry["zh"], "pos": entry["pos"], "ipa": "/" + "".join(b["phoneme"] for b in blocks) + "/",
        "phonics": blocks, "readingChunks": chunks,
        "isSightWord": word in SIGHT_WORDS, "isException": bool(irregular),
        "irregularBlockIndexes": irregular, "isProperNoun": word == "Miss",
        "defaultBlankOrder": sorted(range(len(blocks)), key=lambda i: VOWEL_ORDER.index(blocks[i]["type"])),
        "blockAlternatives": {str(i): alternatives(b) for i, b in enumerate(blocks)},
        "morphemes": [morpheme(p, "suffix" if word in {"windy", "taller", "shorter", "wider"} and i else "root")
                      for i, p in enumerate(MORPHEMES.get(word, ()))],
        "_imageStem": image_stem,
        "imageless": not any((art / f"{image_stem}.{ext}").is_file() for ext in ("png", "webp", "jpg", "svg")),
    }


def mark_seen_chunks(book_words: list[dict]) -> None:
    """A chunk with several sounds opens into them the first time the book has it; later words
    read it whole (grand: g-r-a-n-d in grandma, then just grand; decisions.md #74). Sight words
    skip S2, so they do not count as seen."""
    seen: set[tuple[str, str]] = set()
    for word in book_words:
        if word.get("isSightWord"):
            continue
        chunks = word["readingChunks"] or [{"text": word["text"], "ipa": word["ipa"].strip("/"),
                                             "blocks": word["phonics"], "atomic": False}]
        for chunk in chunks:
            if chunk.get("atomic") or len(chunk["blocks"]) < 2:
                continue
            key = (chunk["text"].strip().lower(), chunk["ipa"])
            if key in seen and len(word["readingChunks"]) > 1:  # a whole word that comes back is still sounded out
                chunk["seen"] = True
            seen.add(key)


def find_word_parts(word: dict, vocab: dict[str, dict]) -> list[dict]:
    """Runs of reading chunks that spell a course word and sound like it (father in grand|fa|ther;
    not pet in pup|pet, which is read /pət/). Longest first, no overlaps (decisions.md #74)."""
    chunks = word["readingChunks"]
    found = []
    for i in range(len(chunks)):
        for j in range(i + 1, len(chunks) + 1):
            if (i, j) == (0, len(chunks)):
                continue
            other = vocab.get("".join(c["text"] for c in chunks[i:j]).strip().lower())
            if other and other["ipa"].strip("/") == "".join(c["ipa"] for c in chunks[i:j]):
                found.append((i, j, other))
    parts, used = [], set()
    for i, j, other in sorted(found, key=lambda f: f[0] - f[1]):
        if used.isdisjoint(range(i, j)):
            used |= set(range(i, j))
            parts.append({"text": other["text"], "zh": other["zh"], "chunkStart": i, "chunkEnd": j,
                          "_imageStem": None if other["imageless"] else other["_imageStem"]})
    return sorted(parts, key=lambda p: p["chunkStart"])


def lexicon_entry(lexicon: dict, entry: dict) -> dict:
    return lexicon.get(f"{entry['word']} ({entry['pos']})") or lexicon.get(entry["word"]) or {}


def enrich_choices(words: list[dict]) -> None:
    by_text = {w["text"]: w for w in words}
    answer_forms = set(w.lower() for w in by_text)
    for word in words:
        text = word["text"]
        word["confusableWordIds"] = [by_text[b if a == text else a]["id"]
            for a, b in CONFUSABLES if (a == text and b in by_text) or (b == text and a in by_text)]
        mutations = []
        for i in word["defaultBlankOrder"]:
            blocks = [block["grapheme"] for block in word["phonics"]]
            if not blocks[i].strip() or blocks[i] == "'":
                continue
            mutations.extend("".join([*blocks[:i], alt, *blocks[i + 1:]]) for alt in word["blockAlternatives"][str(i)])
        seen = answer_forms.copy()
        spelling = []
        for form in mutations:
            if form.lower() not in seen:
                spelling.append(form.capitalize() if word["isProperNoun"] else form)
                seen.add(form.lower())
            if len(spelling) == 3:
                break
        synonyms = next((g for g in SYNONYMS if text in g), set())
        choices = [w for w in words if w is not word and w["text"] not in synonyms and w["zh"] != word["zh"]]
        choices.sort(key=lambda w: (w["pos"] != word["pos"], abs(len(w["text"]) - len(text))))
        word["reviewDistractors"] = {"spelling": spelling, "meaningWordIds": [w["id"] for w in choices[:3]],
                                     "meaningOptions": word.pop("_meaningOptions", []),
                                     "wordOptions": word.pop("_wordOptions", [])}


def annotate_text(text: dict, words: list[dict], key_row: list[str]) -> None:
    longest_first = sorted(words, key=lambda word: -len(_tokens(word["text"])))
    for sentence in text["sentences"]:
        tokens = _tokens(sentence["text"])
        claimed: set[int] = set()
        sentence["targetWordIds"] = []
        for word in longest_first:
            hits = [span for span in target_spans(tokens, word["text"]) if claimed.isdisjoint(span)]
            if hits:
                for span in hits:
                    claimed.update(span)
                sentence["targetWordIds"].append(word["id"])
                word.setdefault("exampleSentenceId", sentence["id"])
    index, pattern, subs, note, chunk_row = key_row
    sentence = text["sentences"][int(index) - 1]
    groups = [group.split("=", 1) for group in chunk_row.split("|")]
    if " ".join(en for en, _ in groups) != sentence["text"]:
        raise ValueError(f"{text['id']}: key sentence groups do not match")
    if pattern.count("___") != 1 or re.fullmatch(re.escape(pattern).replace("___", r"[A-Za-z'-]+"), sentence["text"]) is None:
        raise ValueError(f"{text['id']}: pattern cannot reconstruct the key sentence")
    sentence["isKeySentence"] = True
    sentence["keyExplanation"] = {"chunks": [{"en": en, "zh": zh} for en, zh in groups],
                                 "pattern": pattern, "substitutions": subs.split("|"), "noteZh": note}


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    cli.add_argument("--unit", help="build one unit, e.g. g3a-u1")
    cli.add_argument("--tts", choices=["espeak", "volcano"], default="espeak",
                     help="voice for words and sentences (phoneme sounds stay espeak / recordings)")
    args = cli.parse_args()
    assets = args.output.parent / "enriched"
    assets.mkdir(parents=True, exist_ok=True)
    art = TEACHING / "images"
    catalog = {b["id"]: b for b in json.loads((SOURCE / "catalog.json").read_text())["books"]}
    fixture = {(b["bookId"], u["unitId"]): u["texts"] for b in json.loads(TEXTS.read_text())["books"] for u in b["units"]}
    pron = {word: spec for word, *spec in read_rows("phonics.tsv")}
    lexicon = json.loads(LEXICON.read_text(encoding="utf-8")) if LEXICON.is_file() else {}
    examples = json.loads(EXAMPLES.read_text(encoding="utf-8")) if EXAMPLES.is_file() else {}
    key_rows = {(b, u): extra for b, u, *extra in read_rows("key-sentences.tsv")}
    source_words = defaultdict(list)
    with (SOURCE / "g3a-vocabulary.csv").open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            source_words[row["unit_id"]].append(row)
    units = list(read_rows("units.tsv"))
    unit_keys = {(book, unit) for book, unit, _ in units}
    if len(unit_keys) != len(units) or unit_keys != fixture.keys() or unit_keys != key_rows.keys():
        raise ValueError("Fixture texts, vocabulary selections and key sentences must cover the same units")
    if args.unit and args.unit not in {f"{b}-{u}" for b, u in unit_keys}:
        cli.error(f"unknown fixture unit {args.unit!r}")
    paths: list[Path] = []
    # every unit's words first (also with --unit): seen chunks and word parts look across units
    unit_words = {}
    for bid, uid, selection in units:
        entries = source_words[uid] if not selection else [
            dict(zip(("word", "zh", "pos"), item.split(":", 2), strict=True)) for item in selection.split("|")
        ]
        words = []
        for entry in entries:
            lex = lexicon_entry(lexicon, entry)
            word = word_data({**entry, **{k: lex[k] for k in ("zh", "pos") if k in lex}}, f"pep-test-{bid}-{uid}", pron, art)
            word["_meaningOptions"], word["_wordOptions"] = lex.get("meaningOptions", []), lex.get("wordOptions", [])
            words.append(word)
        unit_words[(bid, uid)] = (entries, words)
    for bid in dict.fromkeys(b for b, _, _ in units):
        mark_seen_chunks([w for (b, _), (_, ws) in unit_words.items() if b == bid for w in ws])
    vocab: dict[str, dict] = {}
    for _, ws in unit_words.values():
        for w in ws:
            vocab.setdefault(w["text"].lower(), w)
    for _, ws in unit_words.values():
        for w in ws:
            w["wordParts"] = find_word_parts(w, vocab)
    for bid, uid, selection in units:
        if args.unit and args.unit != f"{bid}-{uid}":
            continue
        book = catalog[bid]
        unit = next(u for u in book["units"] if u["id"] == uid)
        unit_id = f"pep-test-{bid}-{uid}"
        entries, words = unit_words[(bid, uid)]
        enrich_choices(words)
        texts = fixture[(bid, uid)]
        for text in texts:
            annotate_text(text, words, key_rows[(bid, uid)])
        for word, entry in zip(words, entries, strict=True):
            own = lexicon_entry(examples, {**entry, "pos": word["pos"]})
            if own:
                word["example"] = {"text": own["text"], "zh": own["zh"]}
            elif not word.get("exampleSentenceId") and not word.get("isSightWord"):
                print(f"  no example sentence: {unit_id} {word['text']}")
        enriched = {
            "textbook": {"id": "pep-test", "name": "PEP 练习素材（测试）"},
            "book": {"id": f"pep-test-{bid}", "name": book["name"]},
            "unit": {"id": unit_id, "title": unit["title"], "order": unit["order"]},
            "words": words, "texts": texts,
        }
        path = assets / f"{unit_id}.json"
        path.write_text(json.dumps(enriched, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        paths.append(path)
    if args.tts == "volcano":
        for path in paths:
            build(path, content_root=args.output, images=art, tts="volcano", collect=True)
        synthesize_missing()
    for path in paths:
        build(path, content_root=args.output, images=art, tts=args.tts)


if __name__ == "__main__":
    main()
