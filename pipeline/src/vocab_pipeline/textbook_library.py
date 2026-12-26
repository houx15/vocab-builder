"""Create a private, local bookshelf and combined app content directory from textbook pilots."""
from __future__ import annotations

import argparse
from html import escape
import os
from pathlib import Path
import re
import shutil
import tempfile

from .textbook import VIEWER, fingerprint, read_json, validate, write_json


def merge_content(source: Path, directory: Path) -> None:
    catalogs = []
    for path in source.rglob("*"):
        if not path.is_file():
            continue
        destination = directory / path.relative_to(source)
        if path.name == "index.json":
            catalogs.append((path, destination))
            continue
        if destination.exists():
            if fingerprint(destination) != fingerprint(path):
                raise ValueError(f"Conflicting app content object: {destination}")
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(path, destination)
        except OSError:
            shutil.copy2(path, destination)
    # Only point the app at a new version once its immutable assets are present.
    for path, destination in catalogs:
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temporary:
            temporary.write(path.read_bytes())
        Path(temporary.name).replace(destination)


def book_total(report: dict) -> dict[str, int]:
    return {key: sum(unit[key] for unit in report["units"]) for key in
            ("words", "sections", "readings", "linkedOccurrences", "locatedOccurrences",
             "glossaryFallbackWords", "grammarReminders")}


def shelf_html(books: list[dict]) -> str:
    cards = []
    for book in books:
        title = escape(book["title"])
        url = escape(book["preview"], quote=True)
        word_count = book["words"]
        readings = book["readings"]
        cards.append(f'<article class="card"><h2>{title}</h2><p>{word_count} 个词 · {readings} 段点读</p>'
                     f'<p><a class="shelf-link" href="{url}">打开教材点读</a></p></article>')
    return f'''<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PEP 教材书架</title>
<link rel="stylesheet" href="./reader.css">
<style>
.shelf {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 1rem; }}
.shelf-link {{ display: inline-block; padding: .5rem 0; color: var(--green); font-weight: 600; }}
</style>
</head>
<body>
<header class="book-header"><h1>PEP 教材书架</h1></header>
<main class="shelf" aria-label="教材">{''.join(cards)}</main>
</body>
</html>
'''


def assemble_library(output: Path, readers: list[Path]) -> None:
    output = output.resolve()
    books = []
    pending = []
    editions = set()
    for reader in readers:
        reader = reader.resolve()
        manifest = read_json(reader / "reader.json")
        book = manifest["book"]
        edition = book["edition"]
        if edition in editions or not re.fullmatch(r"pep-[a-z0-9-]+", edition):
            raise ValueError(f"Invalid or duplicate textbook edition: {edition}")
        editions.add(edition)
        report = validate(reader, manifest)
        books.append({"edition": edition, "title": book["title"], "preview": f"./{edition}/",
                      "pdfSha256": manifest["pdfSha256"], "sourcePages": report["sourcePages"],
                      "learnerPages": report["pages"], "excludedPdfPages": report["excludedPdfPages"],
                      "maskedPdfPages": report["maskedPdfPages"], "pageBytes": report["pageBytes"],
                      **book_total(report), "units": report["units"]})
        pending.append((reader, output / edition))

    output.mkdir(parents=True, exist_ok=True)
    for reader, link in pending:
        if not (link.is_symlink() and link.resolve() == reader):
            link.symlink_to(os.path.relpath(reader, output), target_is_directory=True)
        merge_content(reader / "content", output / "content")
    (output / "index.html").write_text(shelf_html(books), encoding="utf-8")
    shutil.copyfile(VIEWER / "reader.css", output / "reader.css")
    write_json(output / "books.json", books)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("readers", nargs="+", type=Path)
    args = parser.parse_args()
    assemble_library(args.output, args.readers)


if __name__ == "__main__":
    main()
