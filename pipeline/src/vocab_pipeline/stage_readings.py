"""Stage only immutable reading changes and a new catalog. Never edit the source packs."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from .checked_readings import audio_key, check_word, compile_word, read_table
from .checks import check_pack
from .models import ContentPack
from .phonics_sounds import SET_FILES
from .reading_speech import CACHE, Speech
from .stage_textbooks import append_book, check_editions, digest, link
from .textbook import read_json, write_json


class ReviewedSpeech(Speech):
    """Pinned local cuts are immutable. A missing cut must not fall back to TTS."""

    def __init__(self, table):
        super().__init__({}, {})
        self.clips = getattr(table, "clips", {})
        self.used = set()

    def ipa(self, ph, letter=False):
        if not letter and ph in self.clips:
            self.used.add(self.clips[ph])
            return self.clips[ph]
        return super().ipa(ph, letter)

    def validate(self, root):
        for key in self.used:
            clip = root / (key + ".mp3")
            if hashlib.sha256(clip.read_bytes()).hexdigest()[:20] != key:
                raise ValueError(f"invalid reviewed clip: {key}")


def prepare(
    base: Path, out: Path, table: dict, replacements: list[Path], verify: bool
) -> None:
    catalog = read_json(base / "pep-test/index.json")
    if verify and replacements:
        raise ValueError(
            "verify the published packs separately from replacement editions"
        )
    for reader in replacements:
        append_book(reader, catalog, out, replace_pilot=True, preview=False, base=base)
    speech = ReviewedSpeech(table)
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
            if (
                not verify
                and len(word["phonics"]) == 1
                and len(word["readingChunks"]) == 1
            ):
                # A one-box abbreviation is played as the existing whole word.
                pack["phonemeAudio"].setdefault(
                    word["phonics"][0]["phoneme"], word["audio"]
                )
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
    speech.validate(base / "shared/chunks" if verify else CACHE)
    if verify:
        for key in speech.jobs:
            clip = base / "shared/chunks" / (key + ".mp3")
            if not clip.is_file() or not clip.stat().st_size:
                raise ValueError(f"missing clip: {clip}")
        return
    if speech.missing():
        raise ValueError(f"{len(speech.missing())} missing local clips")
    content = out / "content"
    for key in speech.jobs.keys() | speech.used:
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

    def load_pack(key):
        path = content / key
        return read_json(path if path.exists() else base / key)

    check_editions(read_json(base / "pep-test/index.json"), catalog, load_pack)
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
