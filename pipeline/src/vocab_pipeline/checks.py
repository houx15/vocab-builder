"""Automatic content checks (spec 11.4). Rule 2 (CMUdict) and 6 (model re-check) arrive in M6."""

from __future__ import annotations

from .models import BlockType, ContentPack
from .tts_say import TOKEN


def _tokens(s: str) -> list[str]:
    return [t.lower().replace("’", "'") for t in TOKEN.findall(s)]


def target_spans(tokens: list[str], word: str) -> list[range]:
    target = _tokens(word)
    if not target:
        return []
    last = target[-1]
    stem = last[:-1] if last.endswith("e") else last
    forms = {last, last + "s", last + "es", stem + "ing", stem + "ed"}
    return [
        range(i, i + len(target))
        for i in range(len(tokens) - len(target) + 1)
        if tokens[i:i + len(target) - 1] == target[:-1] and tokens[i + len(target) - 1] in forms
    ]


def check_pack(pack: ContentPack) -> list[str]:
    issues: list[str] = []
    ids = {w.id for w in pack.words}
    sentence_ids = {s.id for t in pack.texts for s in t.sentences}

    for w in pack.words:
        p = f"word {w.id} ({w.text})"
        joined = "".join(b.grapheme for b in w.phonics)
        if joined != w.text:
            issues.append(f"{p}: graphemes join to '{joined}', expected '{w.text}'")
        n = len(w.phonics)
        for i in w.irregular_block_indexes:
            if not 0 <= i < n:
                issues.append(f"{p}: irregular block index {i} out of range")
        if w.is_exception and not w.irregular_block_indexes:
            issues.append(f"{p}: exception word without irregular blocks")
        for i in w.irregular_block_indexes:
            if 0 <= i < n and w.phonics[i].type != BlockType.irregular:
                issues.append(f"{p}: irregular index {i} has type {w.phonics[i].type.value}")
        if sorted(w.default_blank_order) != list(range(n)):
            issues.append(f"{p}: defaultBlankOrder must be a permutation of block indexes")
        for k, alts in w.block_alternatives.items():
            if not k.isdigit() or int(k) >= n:
                issues.append(f"{p}: blockAlternatives key {k} invalid")
                continue
            g = w.phonics[int(k)].grapheme
            if g in alts or len(set(alts)) != len(alts):
                issues.append(f"{p}: blockAlternatives[{k}] contains answer or duplicates")
        if w.reading_chunks:
            if "".join(c.text for c in w.reading_chunks) != w.text:
                issues.append(f"{p}: reading chunks do not join to the word")
            for c in w.reading_chunks:
                if "".join(b.grapheme for b in c.blocks) != c.text:
                    issues.append(f"{p}: chunk '{c.text}' blocks do not join to the chunk")
        elif not w.is_sight_word and len(w.phonics) > 1:
            issues.append(f"{p}: no reading chunks (needed for S2 unless it is a sight word)")
        if w.morphemes and "".join(m.text for m in w.morphemes) != w.text:
            issues.append(f"{p}: morphemes do not join to the word")
        sp = w.review_distractors.spelling
        if w.text.lower() in (s.lower() for s in sp) or len({s.lower() for s in sp}) != len(sp):
            issues.append(f"{p}: spelling distractors contain answer or duplicates")
        for mid in w.review_distractors.meaning_word_ids:
            if mid not in ids or mid == w.id:
                issues.append(f"{p}: meaning distractor {mid} invalid")
        for cid in w.confusable_word_ids:
            if cid == w.id:
                issues.append(f"{p}: confusable with itself")
        if w.example_sentence_id and w.example_sentence_id not in sentence_ids:
            issues.append(f"{p}: example sentence {w.example_sentence_id} not found")
        if not w.imageless and not w.image:
            issues.append(f"{p}: no image and not imageless")

    words_by_id = {w.id: w for w in pack.words}
    for t in pack.texts:
        for s in t.sentences:
            toks = _tokens(s.text)
            for wid in s.target_word_ids:
                w = words_by_id.get(wid)
                if w is None:
                    issues.append(f"sentence {s.id}: unknown target {wid}")
                elif not target_spans(toks, w.text):
                    issues.append(f"sentence {s.id}: target '{w.text}' not found in text")
            if s.word_timings:
                timing_toks = _tokens(" ".join(x.token for x in s.word_timings))
                if timing_toks != toks:
                    issues.append(f"sentence {s.id}: wordTimings tokens do not match text")
            if s.is_key_sentence and s.key_explanation is None:
                issues.append(f"sentence {s.id}: key sentence without explanation")
            if t.kind == "dialogue" and s.speaker not in t.speakers:
                issues.append(f"sentence {s.id}: speaker '{s.speaker}' not in speakers")
    return issues
