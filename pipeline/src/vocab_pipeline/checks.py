"""Automatic content checks (spec 11.4). Rule 2 (CMUdict) and 6 (model re-check) arrive in M6."""

from __future__ import annotations

from collections.abc import Sequence

from .models import BlockType, ContentPack
from .tts_say import TOKEN


def _tokens(s: str) -> list[str]:
    return [t.lower().replace("’", "'") for t in TOKEN.findall(s)]


def target_spans(tokens: list[str], word: str, inflected_forms: Sequence[str] = ()) -> list[range]:
    target = _tokens(word)
    if not target:
        return []
    last = target[-1]
    stem = last[:-1] if last.endswith("e") else last
    regular = {last, last + "s", last + "es", stem + "ing", stem + "ed"}
    forms = {(*target[:-1], ending) for ending in regular}
    forms.update(tuple(_tokens(form)) for form in inflected_forms)
    ordered = sorted((form for form in forms if form), key=lambda form: (-len(form), form))
    return [
        range(i, i + len(form))
        for i in range(len(tokens))
        for form in ordered
        if tuple(tokens[i:i + len(form)]) == form
    ]


_SUFFIXES = ("s", "es", "ed", "d", "ing", "er", "r", "est", "st", "ly", "y", "ful", "ness", "less", "ish")
_PREFIXES = ("un", "re", "dis")


def _stems(w: str) -> set[str]:
    w = w.lower()
    out = {w}
    for suf in _SUFFIXES:
        if w.endswith(suf) and len(w) - len(suf) >= 2:
            base = w[: -len(suf)]
            if suf in ("d", "r", "st") and not base.endswith("e"):
                continue  # used/user/latest come from use/late; hold/odd/first do not
            out |= {base, base + "e"}
            if len(base) > 2 and base[-1] == base[-2]:
                out.add(base[:-1])  # bigger -> big
            if base.endswith("i"):
                out.add(base[:-1] + "y")  # happier -> happy
    for pre in _PREFIXES:
        if w.startswith(pre) and len(w) - len(pre) >= 3:
            out.add(w[len(pre):])
    return out


def is_word_variant(a: str, b: str) -> bool:
    """True when one word is just an inflection/derivation of the other (tall/taller, quick/quickly)."""
    return bool(_stems(a) & _stems(b))


def _meaning_cores(zh: str) -> set[str]:
    """Same rule as the quiz (web MCQuestion.sameMeaning): drop bracketed notes, split alternatives."""
    import re
    zh = re.sub(r"（[^）]*）|\([^)]*\)", "", zh)
    return {x.strip() for x in re.split(r"[；;，,、/]", zh) if x.strip()}


def same_meaning(a: str, b: str) -> bool:
    return a == b or bool(_meaning_cores(a) & _meaning_cores(b))


def check_choice_options(w) -> list[str]:
    """meaningOptions / wordOptions: 0 or 3 each; distinct; never the word itself, a form of it,
    or something that means the same (the child must be able to rule every option out)."""
    issues = []
    for field in ("meaning_options", "word_options"):
        opts = getattr(w.review_distractors, field)
        if not opts:
            continue
        if len(opts) != 3:
            issues.append(f"{field}: need 3 options, got {len(opts)}")
        if len({o.text.lower() for o in opts}) != len(opts) or any(
            same_meaning(a.zh, b.zh) for i, a in enumerate(opts) for b in opts[i + 1:]
        ):
            issues.append(f"{field}: options repeat a word or a meaning")
        for o in opts:
            if o.text.lower() == w.text.lower() or is_word_variant(o.text, w.text):
                issues.append(f"{field}: '{o.text}' is a form of '{w.text}'")
            if same_meaning(o.zh, w.zh):
                issues.append(f"{field}: '{o.text}' ({o.zh}) means the same as {w.zh}")
    return issues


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
            for part in w.word_parts:
                span = w.reading_chunks[part.chunk_start:part.chunk_end]
                if not part.chunk_start < part.chunk_end <= len(w.reading_chunks) or (
                        part.chunk_start == 0 and part.chunk_end == len(w.reading_chunks)):
                    issues.append(f"{p}: word part '{part.text}' has a bad chunk range")
                elif "".join(c.text for c in span).strip().lower() != part.text.lower():
                    issues.append(f"{p}: word part '{part.text}' does not match its chunks")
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
        issues.extend(f"{p}: {i}" for i in check_choice_options(w))
        for cid in w.confusable_word_ids:
            if cid == w.id:
                issues.append(f"{p}: confusable with itself")
        if w.example_sentence_id and w.example_sentence_id not in sentence_ids:
            issues.append(f"{p}: example sentence {w.example_sentence_id} not found")
        if w.example is not None:
            if not target_spans(_tokens(w.example.text), w.text, w.inflected_forms):
                issues.append(f"{p}: own example sentence does not use the word")
            if w.example.word_timings and _tokens(" ".join(x.token for x in w.example.word_timings)) != _tokens(w.example.text):
                issues.append(f"{p}: own example sentence wordTimings do not match text")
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
                elif not target_spans(toks, w.text, w.inflected_forms):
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
