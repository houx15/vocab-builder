"""Add reviewed speech bubbles to a reader without rebuilding practice packs."""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from pathlib import Path

from .reading_voices import CAST
from .textbook import attach_targets, read_json, region


def _page(directory: Path, pdf: int) -> list[dict]:
    # The page renderer pads page numbers to the width of the last PDF page.
    path = directory / f"p-{pdf:03}.json"
    return read_json(path if path.exists() else directory / f"p-{pdf:02}.json")


def missing_lines(rows: list[dict], sections: list[dict], pdf_page: int) -> list[int]:
    """OCR review candidates only. Labels and isolated word chips don't cover dialogue."""
    boxes = [box for section in sections if section["kind"] != "labels"
             for line in section["sentences"] if line["pdfPage"] == pdf_page
             for box in line["boxes"]]
    missing = []
    for index, row in enumerate(rows, 1):
        x, y, w, h = row["box"]
        text = row["text"].strip()
        if not re.search(r"[a-zA-Z]", text):
            continue
        if not (re.match(r"^(?:[A-Z]|[A-Z][a-z]+(?: [A-Z][a-z]+)?)[:：]", text)
                or (w < .58 and re.search(r"[?!…]|\.{3}", text))):
            continue
        if not any(y <= b + d/2 <= y+h and x <= a + c/2 <= x + w for a, b, c, d in boxes):
            missing.append(index)
    return missing


def add_dialogues(manifest: dict, groups: list[dict], directory: Path) -> None:
    """Use the same OCR locators, target alignment and cast as the original reader."""
    pages = {v["printedPage"]: int(k) for k, v in manifest["pages"].items()}
    numbers = Counter()
    used = defaultdict(set)
    for group in groups:
        printed = group["page"]
        pdf = pages[printed]
        unit, = [u for u in manifest["units"] if u["start"] <= printed <= u["end"]]
        rows = _page(directory, pdf)
        numbers[printed] += 1
        uid = f'{manifest["book"]["edition"]}-{unit["id"]}-p{printed}-bubble{numbers[printed]}'
        section = dict(id=uid, kind="dialogue", title=f'对话 · {numbers[printed]}',
                       printedPage=printed, pdfPage=pdf, speakers=[], sentences=[])
        claimed = used[pdf]
        for i, turn in enumerate(group["turns"], 1):
            role = turn["speaker"]
            if role not in CAST:
                raise ValueError(f"Unknown speaker in {uid}:{i}")
            if role not in section["speakers"]:
                section["speakers"].append(role)
            loc = turn["locator"]
            raw, boxes, tokens = region(rows, loc)
            if not boxes or not turn["text"] or not turn["zh"] or raw != turn["ocr"] or claimed.intersection(loc.split(",")):
                raise ValueError(f"Check OCR alignment in {uid}:{i}")
            claimed.update(loc.split(","))
            line = dict(id=f"{uid}-s{i}", text=turn["text"], speaker=role, zh=turn["zh"],
                        pdfPage=pdf, printedPage=printed, locator=loc, rawOcr=raw,
                        boxes=boxes, tokens=tokens, semanticChunks=[], isKeySentence=False)
            line["targets"] = attach_targets(line, line, unit["words"], {})
            section["sentences"].append(line)
        if not section["sentences"]:
            raise ValueError(f"Empty dialogue in {uid}")
        unit["sections"].append(section)


def bubble_prompt(text: str) -> str:
    """Close blanks explicitly in voice prompts so TTS doesn't finish the exercise."""
    text = re.sub(r"\s*\.{3,}\s*([?!])", r"\1", text)
    text = re.sub(r"\s*\.{3,}(?=\s+[A-Z])", ".", text)
    return re.sub(r",\s*\.{3,}", ",", text)


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser(description="List printed page and uncovered OCR line numbers for review")
    cli.add_argument("manifest", type=Path)
    cli.add_argument("ocr", type=Path)
    args = cli.parse_args()
    book = read_json(args.manifest)
    sections = [s for u in book["units"] for s in u["sections"]]
    for key, page in book["pages"].items():
        if page["printedPage"] is None:
            continue
        lines = _page(args.ocr, int(key))
        indices = missing_lines(lines, sections, int(key))
        if len(indices) >= 2:
            print(page["printedPage"], *indices)
