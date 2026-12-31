"""Publish reviewed PEP readers, keeping existing practice units and assignments intact."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil

from .checks import check_pack
from .models import ContentPack
from .phonics_sounds import SET_FILES, SET_PREFIX
from .publish_preview import stage
from .textbook import read_json, write_json


def link(src: Path, dst: Path) -> None:
    dst.parent.mkdir(exist_ok=True, parents=True)
    if dst.exists():
        if src.read_bytes() != dst.read_bytes():
            raise ValueError(f"Conflicting immutable asset: {dst}")
        return
    try:
        os.link(src, dst)
    except OSError:
        shutil.copyfile(src, dst)


def digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()[:10]


def preserve_history(entry: dict, old: dict, current: dict) -> None:
    """Keep retired IDs resolvable, without teaching or scoring them again."""
    active = {w["id"]: w["text"] for w in current["words"]}
    if any(active.get(w["id"], w["text"]) != w["text"] for w in old["words"]):
        raise ValueError("Word ID reused with different spelling")
    entry["historyWords"] = [
        {k: w[k] for k in ("id", "text", "pos", "zh")}
        for w in old["words"] if w["id"] not in active
    ]


def append_book(reader: Path, catalog: dict, output: Path, *, replace_pilot: bool = False, preview: bool = True) -> None:
    data = read_json(reader / "reader.json")
    book = data["book"]
    textbook = catalog["textbook"]
    if textbook["id"] != "pep-test" or book["grade"] not in range(3, 10):
        raise ValueError("Expected PEP textbook")
    suffix = {1: "a", 2: "b", "上册": "a", "下册": "b"}[book["term"]]
    book_id = f"pep-test-g{book['grade']}{suffix}"
    existing = {u["unit"]["id"]: u["unit"]["title"] for u in catalog["units"] if u["book"]["id"] == book_id}
    if existing and book["grade"] >= 7:
        raise ValueError(f"Book already in catalog: {book_id}")
    volume = {"id": book_id, "name": book["title"].split()[-1]}
    if preview:
        stage(reader, output / "preview", textbook["id"], book_id)
    content = output / "content"
    replaced = False
    for unit in data["units"]:
        if replace_pilot and unit["id"] != "u1":
            continue
        uid = f"{book_id}-{unit['id']}"
        if not unit.get("pack"):
            continue  # Primary review pages may have no new vocabulary.
        if replace_pilot:
            count = {"pep-test-g4a-u1":20, "pep-test-g5a-u1":18}.get(uid)
            old = next((u for u in catalog["units"] if u["unit"]["id"]==uid), None)
            if not count or not old or old["wordCount"] != 4 or unit["wordCount"] != count:
                raise ValueError(f"Unexpected pilot edition: {uid}")
            catalog["units"].remove(old)
            replaced = True
        elif uid in existing:
            if unit["title"] != existing[uid]:
                raise ValueError(f"Different editions share the same id: {uid}")
            continue
        pack = read_json(reader / unit["pack"])
        original = pack["unit"]["id"]
        folder = f"pep-test/{uid}"
        # Word cards have only original artwork. Licensed phonemes stay in the
        # private shared store, not copied into per-book practice directories.
        for sound, filename in SET_FILES.items():
            if sound in pack["phonemeAudio"]:
                pack["phonemeAudio"][sound] = SET_PREFIX + filename + ".mp3"
        for word in pack["words"]:
            for chunk in word["readingChunks"]:
                if chunk["audio"] and chunk["ipa"] in SET_FILES:
                    chunk["audio"] = SET_PREFIX + SET_FILES[chunk["ipa"]] + ".mp3"

        def rebase(obj):
            if isinstance(obj, list):
                return [rebase(x) for x in obj]
            if isinstance(obj, dict):
                return {k: rebase(x) for k, x in obj.items()}
            if not isinstance(obj, str):
                return obj
            if re.fullmatch(r"[\w./-]+\.[a-f0-9]{10}\.(?:mp3|webp|svg)", obj):
                path = Path(obj)
                if path.is_absolute() or ".." in path.parts:
                    raise ValueError(obj)
                if obj.startswith("shared/"):
                    target = obj
                else:
                    target = f"{folder}/{path.parent.name}/" + path.name
                link(reader / "content" / obj, content / target)
                return target
            if obj == original or obj.startswith(original + "-"):
                return uid + obj[len(original):]
            return obj

        # Labels remain tappable in the reader. They make useful word examples but are not
        # passages for listening, shadowing, sentence reconstruction or cloze practice.
        labels = {s["id"] for s in unit["sections"] if s["kind"] == "labels"}
        examples = {s["id"]: s for t in pack["texts"] if t["id"] in labels for s in t["sentences"]}
        pack["texts"] = [t for t in pack["texts"] if t["id"] not in labels]
        if not pack["texts"]:
            raise ValueError(f"No lesson texts for {uid}")
        for word in pack["words"]:
            # The pilot PEP importer only marks "Miss". The junior glossary also has
            # people and places tagged simply n., nationalities and initialisms.
            # S5 checks the first letter only. Sentence starters aren't names.
            if word["text"][0].isupper() and word["text"] not in {
                "How about", "What about ...?", "Congratulations (on ...)!",
            }:
                word["isProperNoun"] = True
            if word["exampleSentenceId"] in examples:
                word["example"] = examples[word["exampleSentenceId"]]
                word["exampleSentenceId"] = None
        pack = rebase(pack)
        pack.update(textbook=textbook, book=volume)
        pack["packVersion"] = ""
        pack["packVersion"] = "pep-" + digest(json.dumps(pack, sort_keys=True, ensure_ascii=False).encode())
        checked = ContentPack.model_validate(pack)
        if issues := check_pack(checked):
            raise ValueError(issues)
        if pack["unit"]["id"] != uid or len(checked.words) != unit["wordCount"]:
            raise ValueError(f"Catalog mismatch for {uid}")
        body = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode()
        key = f"{folder}/pack.{digest(body)}.json"
        (content / key).write_bytes(body)
        entry = dict(unit=pack["unit"], book=volume, wordCount=len(checked.words), pack=key)
        if replace_pilot:
            preserve_history(entry, read_json(content / old["pack"]), pack)
        catalog["units"].append(entry)

    if replace_pilot and not replaced:
        raise ValueError("Missing complete pilot replacement")

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--base", type=Path, required=True)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("readers", nargs="+", type=Path)
    args = cli.parse_args()
    content = args.output / "content"
    if args.output.exists() and any(args.output.iterdir()):
        cli.error("Expected an empty output directory")
    shutil.copytree(args.base, content)
    index = content / "pep-test/index.json"
    catalog = read_json(index)
    for reader in args.readers:
        append_book(reader, catalog, args.output)
    catalog["units"].sort(key=lambda u: (u["book"]["id"], u["unit"]["order"], u["unit"]["id"]))
    write_json(index, catalog)


if __name__ == "__main__":
    main()
