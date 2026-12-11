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
    # Sticker awarded when the unit is completed (spec 9.5); path relative to content root.
    sticker: str | None = None


class PhonicsBlock(_Model):
    grapheme: str = Field(min_length=1)
    # Empty string for silent letters / magic e.
    phoneme: str
    type: BlockType


class Morpheme(_Model):
    text: str = Field(min_length=1)
    role: Literal["root", "prefix", "suffix"]
    # the whole word this part comes from when its spelling changed (wider: text "wid", base "wide")
    base: str | None = None


class ReadingChunk(_Model):
    """A pronounceable reading unit (syllable / morpheme), used by S2 拆分朗读.

    Reading chunks are independent of the spelling blocks (`phonics`): e.g. rabbit is
    spelled r-a-bb-i-t but read rab|bit. `blocks` is how the chunk is blended
    (j-u-m-p -> jump). `atomic` chunks (e.g. the suffix "ing") are read as one unit and
    not split further.
    """

    text: str = Field(min_length=1)
    ipa: str
    blocks: list[PhonicsBlock] = Field(min_length=1)
    atomic: bool = False
    # Audio of the chunk on its own. Empty for single-chunk words (the word audio is used).
    audio: str | None = None
    # Already opened into its sounds in an earlier word of the book (grand in grandpa after
    # grandma): the read-through reads it whole; tapping it still opens it (decisions.md #74).
    seen: bool = False


class WordPart(_Model):
    """A run of reading chunks that is a course word on its own and sounds the same (father in
    grand|fa|ther, tall in tall|er): S2 points it out with that word's picture and recording
    before sounding it out (decisions.md #74). chunk_start/chunk_end index reading_chunks
    (end exclusive)."""

    text: str = Field(min_length=1)
    zh: str
    chunk_start: int = Field(ge=0)
    chunk_end: int = Field(ge=1)
    audio: str
    image: str | None = None


class ChoiceOption(_Model):
    """A quiz option that need not be a word of this unit: an English word and its gloss."""
    text: str = Field(min_length=1)
    zh: str = Field(min_length=1)
    # word class (n. / v. / adj. ...), shown on the quiz option like the unit's own words
    pos: str | None = None


class ReviewDistractors(_Model):
    spelling: list[str] = Field(min_length=3, max_length=3)
    meaning_word_ids: list[str] = Field(min_length=3, max_length=3)
    # Word -> meaning questions (options shown in Chinese): glosses of words that look or
    # sound like this one but are not its inflections or derivations (tall: tail, tell, ball).
    # Empty = fall back to the unit's other words.
    meaning_options: list[ChoiceOption] = Field(default_factory=list, max_length=3)
    # Meaning -> word questions (options shown in English): words whose Chinese is close
    # (高的: long, big) or that sound alike (tell) - never another correct translation.
    word_options: list[ChoiceOption] = Field(default_factory=list, max_length=3)


class FormPronunciation(_Model):
    text: str = Field(min_length=1)
    label_zh: str = Field(min_length=1)
    textbook_ipa: str = Field(min_length=1)
    printed_page: int = Field(ge=1)
    audio: str


class Word(_Model):
    id: str
    text: str = Field(min_length=1)
    # Editorially verified surface forms in this unit, e.g. child -> children.
    inflected_forms: list[str] = Field(default_factory=list, exclude_if=lambda forms: not forms)
    form_pronunciations: list[FormPronunciation] = Field(default_factory=list, exclude_if=lambda forms: not forms)
    zh: str
    pos: str
    ipa: str
    phonics: list[PhonicsBlock] = Field(min_length=1)
    is_exception: bool = False
    irregular_block_indexes: list[int] = []
    is_proper_noun: bool = False
    # High-frequency word learned as a whole (a, I, the...): S2–S4 are skipped.
    is_sight_word: bool = False
    reading_chunks: list[ReadingChunk] = []
    word_parts: list[WordPart] = []
    morphemes: list[Morpheme] = []
    default_blank_order: list[int]
    # key = phonics block index (as string); value = distractor graphemes
    block_alternatives: dict[str, list[str]] = {}
    confusable_word_ids: list[str] = []
    review_distractors: ReviewDistractors
    example_sentence_id: str | None = None
    # A sentence of its own for a word the unit's texts do not use (or use badly): written for
    # the word, read by the sentence voice. Wins over example_sentence_id.
    example: Sentence | None = None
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
    # letter (a-z) -> audio of its name, for spelling a block out after a corrected mistake
    letter_audio: dict[str, str] = {}


class UnitIndexEntry(_Model):
    unit: UnitRef
    book: Ref
    word_count: int
    pack: str  # path of the hashed pack file relative to content root


class ContentIndex(_Model):
    schema_version: Literal["1.0"] = SCHEMA_VERSION
    textbook: Ref
    units: list[UnitIndexEntry]


Word.model_rebuild()  # Word.example refers to Sentence, defined after it
