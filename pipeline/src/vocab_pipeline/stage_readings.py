"""Stage only immutable reading changes and a new catalog. Never edit the source packs."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .checked_readings import audio_key, check_word, compile_word, read_table
from .checks import check_pack
from .models import ContentPack
from .phonics_sounds import SET_FILES
from .reading_speech import CACHE, Speech
from .stage_textbooks import append_book, digest, link
from .textbook import read_json, write_json


def prepare(
    base: Path, out: Path, table: dict, replacements: list[Path], verify: bool
) -> None:
    catalog = read_json(base / "pep-test/index.json")
    if verify and replacements:
        raise ValueError(
            "verify the published packs separately from replacement editions"
        )
    for reader in replacements:
        append_book(reader, catalog, out, replace_pilot=True, preview=False)
    speech = Speech({}, {})
    bad = []
    staged = []
    for entry in catalog["units"]:
        key = entry["pack"]
        path = out / "content" / key
        pack = read_json(path if not verify and path.exists() else base / key)
        for word in pack["words"]:
            try:
                if not verify:
                    compile_word(word, table, speech)
                check_word(word, table, speech)
            except (ValueError, KeyError) as exc:
                bad.append((word["id"], str(exc)))
                continue
            sounds = {b["phoneme"] for b in word["phonics"]}
            sounds.update(
                b["phoneme"]
                for c in word["readingChunks"]
                if not c["atomic"]
                for b in c["blocks"]
            )
            for sound in sorted(sounds - {""}):
                if not verify and (
                    sound in SET_FILES or sound not in pack["phonemeAudio"]
                ):
                    pack["phonemeAudio"][sound] = audio_key(sound, speech)
                if sound in SET_FILES and pack["phonemeAudio"].get(sound) != audio_key(
                    sound, speech
                ):
                    bad.append((word["id"], "wrong shared phoneme"))
                if not pack["phonemeAudio"].get(sound):
                    bad.append((word["id"], "missing sound"))
        issues = check_pack(ContentPack.model_validate(pack))
        if issues:
            raise ValueError(issues)
        staged.append((entry, pack))
    if bad:
        raise ValueError(f"{len(bad)} unchecked entries, first: {bad[0]}")
    if verify:
        for key in speech.jobs:
            clip = base / "shared/chunks" / (key + ".mp3")
            if not clip.is_file() or not clip.stat().st_size:
                raise ValueError(f"missing clip: {clip}")
        return
    if speech.missing():
        raise ValueError(f"{len(speech.missing())} missing local clips")
    content = out / "content"
    for key in speech.jobs:
        link(CACHE / (key + ".mp3"), content / "shared/chunks" / (key + ".mp3"))
    for entry, pack in staged:
        pack["packVersion"] = ""
        pack["packVersion"] = "pep-" + digest(
            json.dumps(pack, sort_keys=True, ensure_ascii=False).encode()
        )
        body = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode()
        path = Path(entry["pack"]).parent / ("pack." + digest(body) + ".json")
        (content / path).parent.mkdir(exist_ok=True, parents=True)
        (content / path).write_bytes(body)
        entry["pack"] = path.as_posix()
    catalog["units"].sort(
        key=lambda u: (u["book"]["id"], u["unit"]["order"], u["unit"]["id"])
    )
    write_json(content / "pep-test/index.json", catalog)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for key in ("base", "output", "table", "dictionary"):
        cli.add_argument("--" + key, type=Path, required=True)
    cli.add_argument("--replace-pilot", action="append", type=Path, default=[])
    cli.add_argument("--verify", action="store_true")
    args = cli.parse_args()
    if not args.verify and args.output.exists() and any(args.output.iterdir()):
        cli.error("Expected an empty staging folder")
    prepare(
        args.base,
        args.output,
        read_table(args.table, args.dictionary),
        args.replace_pilot,
        args.verify,
    )


if __name__ == "__main__":
    main()
