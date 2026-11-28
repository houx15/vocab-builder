"""Content pack models — the single source of truth for schemas/content.schema.json.

Field names are snake_case in Python and camelCase in JSON (via alias generator).
Run `uv run python -m vocab_pipeline.export_schema` (or `make generate`) after changing.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

SCHEMA_VERSION = "1.0"


class _Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class BlockType(str, Enum):
    consonant = "consonant"
    consonant_digraph = "consonant_digraph"
    consonant_blend = "consonant_blend"
    short_vowel = "short_vowel"
    long_vowel = "long_vowel"
    vowel_team = "vowel_team"
    r_controlled = "r_controlled"
    magic_e = "magic_e"
    silent = "silent"
    irregular = "irregular"


class Ref(_Model):
    id: str
    name: str


class UnitRef(_Model):
    id: str
    title: str
    order: int


class PhonicsBlock(_Model):
    grapheme: str = Field(min_length=1)
    # Empty string for silent letters / magic e.
    phoneme: str
    type: BlockType


class Morpheme(_Model):
    text: str = Field(min_length=1)
    role: Literal["root", "prefix", "suffix"]


class ReviewDistractors(_Model):
    spelling: list[str] = Field(min_length=3, max_length=3)
    meaning_word_ids: list[str] = Field(min_length=3, max_length=3)


class Word(_Model):
    id: str
    text: str = Field(min_length=1)
    zh: str
    pos: str
    ipa: str
    phonics: list[PhonicsBlock] = Field(min_length=1)
    is_exception: bool = False
    irregular_block_indexes: list[int] = []
    is_proper_noun: bool = False
    morphemes: list[Morpheme] = []
    default_blank_order: list[int]
    # key = phonics block index (as string); value = distractor graphemes
    block_alternatives: dict[str, list[str]] = {}
    confusable_word_ids: list[str] = []
    review_distractors: ReviewDistractors
    example_sentence_id: str | None = None
    image: str | None = None
    audio: str
    imageless: bool = False


class WordTiming(_Model):
    token: str
    start_ms: int
    end_ms: int


class Chunk(_Model):
    en: str
    zh: str


class Substitution(_Model):
    word: str
    audio: str


class KeyExplanation(_Model):
    chunks: list[Chunk] = Field(min_length=1)
    pattern: str
    substitutions: list[Substitution] = []
    note_zh: str


class Sentence(_Model):
    id: str
    speaker: str | None = None
    text: str
    zh: str
    audio: str
    word_timings: list[WordTiming] = []
    target_word_ids: list[str] = []
    is_key_sentence: bool = False
    key_explanation: KeyExplanation | None = None


class Text(_Model):
    id: str
    kind: Literal["dialogue", "passage"]
    title: str
    speakers: list[str] = []
    sentences: list[Sentence] = Field(min_length=1)


class ContentPack(_Model):
    schema_version: Literal["1.0"] = SCHEMA_VERSION
    pack_version: str
    textbook: Ref
    book: Ref
    unit: UnitRef
    words: list[Word] = Field(min_length=1)
    texts: list[Text] = []
    # IPA phoneme -> audio path (shared phoneme library, relative to content root)
    phoneme_audio: dict[str, str] = {}


class UnitIndexEntry(_Model):
    unit: UnitRef
    book: Ref
    word_count: int
    pack: str  # path of the hashed pack file relative to content root


class ContentIndex(_Model):
    schema_version: Literal["1.0"] = SCHEMA_VERSION
    textbook: Ref
    units: list[UnitIndexEntry]
