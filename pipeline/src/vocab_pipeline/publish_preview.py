"""Stage verified textbook readers and content packs for vbadmin publish-preview."""

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path, PurePosixPath

from .textbook import validate
from .reading_voices import check_cast


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def stage(reader: Path, destination: Path, textbook_id: str, book_id: str) -> None:
    manifest = json.loads((reader / "reader.json").read_text(encoding="utf-8"))
    if "pilot" in manifest.get("audioProfile", "").lower() or "espeak" in manifest.get("audioProfile", "").lower():
        raise ValueError("Replace pilot speech with production recordings before publication")
    for unit in manifest["units"]:
        if "(cast)" in manifest.get("audioProfile", ""):
            for section in unit["sections"]:
                check_cast(section)
        for word in unit["words"]:
            if word.get("image") and word.get("imageSource", {}).get("kind") not in {"existingWordArt", "editorialWordArt"}:
                raise ValueError(f"Unapproved vocabulary artwork for {word['id']}")
    report = validate(reader, manifest)
    output = destination / textbook_id / "preview" / book_id
    output.mkdir(parents=True, exist_ok=False)

    def copy_asset(name: str) -> str:
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or path.suffix not in {".webp", ".svg", ".mp3", ".json"}:
            raise ValueError(f"Invalid preview asset: {name}")
        target_name = f"clip.{path.name}" if path.parent == PurePosixPath("reader-audio") else name
        if not re.search(r"\.[a-f0-9]{8,}\.[a-z0-9]+$", target_name):
            raise ValueError(f"Expected hashed preview asset: {name}")
        relative = f"assets/{target_name}"
        target = output / relative
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(reader / name, target)
        return relative

    def copy_pack_media(value) -> None:
        # Pack media paths are relative to assets/content/, as with ContentPack's usual root.
        if isinstance(value, dict):
            for child in value.values():
                copy_pack_media(child)
        elif isinstance(value, list):
            for child in value:
                copy_pack_media(child)
        elif isinstance(value, str) and re.search(r"\.[a-f0-9]{8,}\.(mp3|webp|svg)$", value):
            copy_asset(f"content/{value}")

    def learner_data(value):
        if isinstance(value, list):
            return [learner_data(item) for item in value]
        if not isinstance(value, dict):
            return value
        result = {}
        for key, child in value.items():
            if key in {"rawOcr", "tokens"}:
                continue
            if key in {"audio", "image", "pack"} and isinstance(child, str):
                result[key] = copy_asset(child)
                if key == "pack":
                    copy_pack_media(json.loads((reader / child).read_text(encoding="utf-8")))
            else:
                result[key] = learner_data(child)
        return result

    payload = output / "reader.json"
    write_json(payload, learner_data(manifest))
    hashed = f"reader.{hashlib.sha256(payload.read_bytes()).hexdigest()[:12]}.json"
    payload.rename(output / hashed)
    write_json(output / "index.json", {"schemaVersion": 1, "manifest": hashed})
    print(book_id, json.dumps(report, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New or empty staging directory outside Git")
    parser.add_argument("--textbook", required=True, help="Textbook ID in the deployed catalog")
    parser.add_argument("books", nargs="+", metavar="BOOK_ID=READER_DIR")
    args = parser.parse_args()
    if args.output.exists() and any(args.output.iterdir()):
        parser.error("--output must be new or empty")
    for assignment in args.books:
        book_id, sep, reader = assignment.partition("=")
        if not sep or not reader or any(not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", value)
                                       for value in (args.textbook, book_id)):
            parser.error(f"Invalid textbook ID or book assignment: {assignment}")
        stage(Path(reader), args.output, args.textbook, book_id)


if __name__ == "__main__":
    main()
