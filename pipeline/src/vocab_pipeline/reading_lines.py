"""Sentence-level playback units projected onto the original page's OCR word boxes."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from itertools import groupby

from .checks import _tokens


_END = re.compile(r"""[.!?…]+["'’”）)\]]*(?=\s+\S)""")
_PREFIX = re.compile(r"\b(?:Mr|Mrs|Dr|Ms|Prof|Sr|Jr|St|Rev|Capt|Gen|Lt|vs|e\.g|i\.e|Fig|Mt)\.$", re.I)
_INITIALS = re.compile(r"(?<![\w'’])(?:[A-Z]\.)+$")


def split_english(text: str) -> list[str]:
    """Retain printed punctuation and quotes, including abbreviations and numbered headings."""
    parts = []
    start = 0
    for boundary in _END.finditer(text):
        phrase = text[start:boundary.end()].strip()
        following = text[boundary.end():].lstrip()
        if not re.search(r"[A-Za-z0-9]", phrase):
            continue
        if boundary.group() == "." and (
            _PREFIX.search(phrase) or _INITIALS.search(phrase)
            or re.fullmatch(r"\d{1,2}\.", phrase)
            or (phrase.endswith("No.") and following[0].isdigit())
        ):
            continue
        # For example: 8 a.m. on Sunday, "What?" she asked, or "one, ... fourteen".
        if following[0] in ".!?…" or following[0].islower() or not re.search(r"[A-Za-z0-9]", following):
            continue
        parts.append(phrase)
        start = boundary.end()
    return [*parts, text[start:].strip()] if parts else [text]


def _translations(zh: str, count: int) -> list[str]:
    # Don't attribute an entire paragraph's translation to one particular sentence.
    for marks in ("。！？!?", "。！？!?；;"):
        pieces = re.findall(rf"""[^{marks}]*[{marks}]+[”’」』"）)]*|[^{marks}]+$""", zh)
        pieces = [piece.strip() for piece in pieces if piece.strip()]
        if len(pieces) == count:
            return pieces
    return []


def _align(tokens: list[str], ocr: list[dict]) -> list[tuple[int, dict]]:
    """Map printed token boxes to corrected word indices, omitting speaker labels."""
    raw = [" ".join(_tokens(t["text"])) for t in ocr]
    matched = SequenceMatcher(a=tokens, b=raw, autojunk=False)
    aligned = []
    for op, i, end, j, stop in matched.get_opcodes():
        if op in ("equal", "replace"):
            # Proportional assignment copes with joined, hyphenated and misspelt OCR.
            for n in range(j, stop):
                aligned.append((i + (n - j) * (end - i) // (stop - j), ocr[n]))
    return aligned


def _separate_shared_boxes(printed: list[tuple[int, dict]], targets: list[dict]):
    """OCR occasionally gives adjacent words one rectangle, even across a full stop."""
    result = []
    adjusted = {}
    for box, group in groupby(printed, key=lambda item: item[1]["box"]):
        items = list(group)
        if len(items) == 1:
            result.extend(items)
            continue
        # Estimate widths inside the existing ink bounds. Keep each word hit and the
        # sentence containing it in sync, without moving independently annotated gaps.
        x, y, width, height = box
        total = sum(len(token["text"]) + 1 for _, token in items)
        offset = 0
        for index, token in items:
            left = round(x + width * offset / total, 6)
            offset += len(token["text"]) + 1
            right = round(x + width * offset / total, 6)
            segment = [left, y, round(right - left, 6), height]
            result.append((index, {**token, "box": segment}))
            adjusted[index, tuple(box)] = segment

    hits = []
    for hit in targets:
        boxes = hit["boxes"]
        if len(boxes) == hit["end"] - hit["start"]:
            boxes = [adjusted.get((i, tuple(box)), box) for i, box in enumerate(boxes, hit["start"])]
        hits.append({**hit, "boxes": boxes})
    return result, hits


def _line_boxes(rows: list[list[float]], tokens: list[dict], targets: list[dict]) -> list[list[float]]:
    """Keep separate rows separate, including multiple fragments of one printed line."""
    groups: dict[int, list] = {}
    boxes = [t["box"] for t in tokens]
    # Manually located listening gaps are clickable even though OCR skipped them.
    boxes.extend(box for target in targets for box in target["boxes"] if box not in boxes)
    for x, y, w, h in boxes:
        cx, cy = x + w / 2, y + h / 2
        row = next((i for i, (a, b, width, height) in enumerate(rows)
                    if a <= cx <= a + width and b <= cy <= b + height), None)
        if row is None:
            row = len(rows) + len(groups)
        groups.setdefault(row, []).append((x, y, x + w, y + h))
    result = []
    for parts in groups.values():
        left, top, right, bottom = zip(*parts)
        x, y = min(left), min(top)
        result.append([x, y, round(max(right) - x, 6), round(max(bottom) - y, 6)])
    return result


def playback_groups(entry: dict, lines: list[dict], kind: str) -> None:
    """Restore the editorial speech bubble without changing sentence IDs or word offsets."""
    if len(lines) < 2:
        return
    if kind == "dialogue" or len(entry["text"].split()) <= 24:
        groups = [lines]
    else:
        # A long reading can run for over a minute. Keep normal sentence breaks
        # but attach short greetings/interjections to their neighbour.
        groups = []
        pending = []
        for line in lines:
            pending.append(line)
            if len(line["text"].split()) > 2:
                groups.append(pending)
                pending = []
        if pending:
            if groups:
                groups[-1].extend(pending)
            else:
                groups.append(pending)
    for group in groups:
        if len(group) < 2:
            continue
        boxes = _line_boxes(entry["boxes"], [token for s in group for token in s["tokens"]],
                            [hit for s in group for hit in s["targets"]])
        group[0]["turn"] = {"count": len(group), "text": " ".join(s["text"] for s in group), "boxes": boxes}


def split_sentence(s: dict) -> list[dict]:
    """Split a reader passage, keeping its page coordinates and rebasing target offsets.

    A result with a new ID requires fresh speech audio before publication. If the page
    provides no reliable location for a whole clause, keep the original playable entry.
    """
    lines = split_english(s["text"])
    if len(lines) == 1 or not s.get("tokens"):
        return [s]
    tokens = _tokens(s["text"])
    printed, hits = _separate_shared_boxes(_align(tokens, s["tokens"]), s.get("targets", []))
    translated = _translations(s["zh"], len(lines))
    chunks = []
    offset = 0
    for chunk in s.get("semanticChunks", []):
        words = _tokens(chunk["en"])
        if tokens[offset:offset + len(words)] != words:
            break
        chunks.append((offset, offset + len(words), chunk))
        offset += len(words)

    out = []
    start = 0
    for n, text in enumerate(lines, 1):
        words = _tokens(text)
        end = start + len(words)
        if not words or tokens[start:end] != words:
            return [s]
        targets = []
        for hit in hits:
            if hit["start"] < end < hit["end"]:
                return [s]  # Never cut a multiword target in half.
            if start <= hit["start"] < end:
                targets.append({**hit, "start": hit["start"] - start, "end": hit["end"] - start})
        shown = [t for i, t in printed if start <= i < end]
        boxes = _line_boxes(s["boxes"], shown, targets)
        if not boxes:
            return [s]
        relevant = [c for i, j, c in chunks if start <= i and j <= end]
        line = {
            **s, "id": f"{s['id']}-line{n}", "text": text, "zh": translated[n - 1] if translated else "",
            "boxes": boxes, "tokens": shown, "rawOcr": " ".join(t["text"] for t in shown),
            "targets": targets, "targetWordIds": list(dict.fromkeys(hit["wordId"] for hit in targets)),
            "semanticChunks": relevant,
        }
        if not translated:
            if relevant and _tokens(" ".join(c["en"] for c in relevant)) == words:
                line["zh"] = "".join(c["zh"] for c in relevant)
            else:
                line["note"] = "整段译文：" + s["zh"]
                line["sourceNoteZh"] = " ".join(filter(None, (s.get("sourceNoteZh"), line["note"])))
        out.append(line)
        start = end
    return out if start == len(tokens) else [s]
