import unittest
from copy import deepcopy

from vocab_pipeline.checked_readings import Reading, check_word, compile_word, parts
from vocab_pipeline.reading_speech import Speech


class CheckedReadingTest(unittest.TestCase):
    def setUp(self):
        self.table = {"bunny": Reading(("bun", "ny"), ("bʌn", "nɪ"))}
        self.speech = Speech({}, {})
        self.word = {
            "text": "bunny",
            "ipa": "/bʌniː/",
            "phonics": [
                {"grapheme": g, "phoneme": p, "type": t}
                for g, p, t in [
                    ("b", "b", "consonant"),
                    ("u", "ʌ", "short_vowel"),
                    ("nn", "n", "consonant_digraph"),
                    ("y", "iː", "long_vowel"),
                ]
            ],
            "readingChunks": [],
        }

    def test_gate(self):
        with self.assertRaises(ValueError):
            check_word(self.word, self.table, self.speech)
        compile_word(self.word, self.table, self.speech)
        self.assertEqual(self.word["ipa"], "/bʌnɪ/")
        self.assertEqual(self.word["phonics"][-1]["type"], "short_vowel")
        self.assertEqual(self.word["readingChunks"][1]["blocks"][0]["phoneme"], "n")
        for key, bad in [("audio", "old.mp3"), ("text", "y"), ("ipa", "ɪ")]:
            changed = deepcopy(self.word)
            changed["readingChunks"][1][key] = bad
            with self.assertRaises(ValueError):
                check_word(changed, self.table, self.speech)
        for key, bad in [("phoneme", "iː"), ("grapheme", "z"), ("type", "long_vowel")]:
            changed = deepcopy(self.word)
            changed["readingChunks"][1]["blocks"][-1][key] = bad
            with self.assertRaises(ValueError):
                check_word(changed, self.table, self.speech)

    def test_invalid_sources(self):
        for text, chunks, sounds in [
            ("bunny", ("bu", "ny"), ("bʌ", "nɪ")),
            ("bunny", ("bun", "ny"), ("bʌn", "ɪ")),
            ("bunny", ("bun", "ny"), ("bʌn", "niː")),
            ("bunny", ("bun", "ny"), ("bʌn", "n")),
            ("bunny", ("bun", "ny"), ("bʌn", "nɪə")),
            ("rocket", ("roc", "ket"), ("rɑː", "kɪt")),
            ("afloat", ("af", "loat"), ("æf", "loʊt")),
            ("rocket", ("rocket",), ("rɑːk",)),
        ]:
            with (
                self.subTest(chunks=chunks, sounds=sounds),
                self.assertRaises(ValueError),
            ):
                Reading(chunks, sounds).check(text, {2})

    def test_spaces_are_not_read_alone(self):
        self.assertEqual(
            parts("bunny / bunny!", self.table),
            [["bun", "bʌn"], ["ny / ", "nɪ"], ["bun", "bʌn"], ["ny!", "nɪ"]],
        )

    def test_preserves_slots_when_a_weak_vowel_occurs_after_a_diphthong(self):
        table = {"bake": Reading(("bake",), ("beɪk",)), "a": Reading(("a",), ("ə",))}
        slots = [("b", "b"), ("a", "eɪ"), ("k", "k"), ("e", ""), (" ", ""), ("a", "eɪ")]
        word = {
            "text": "bake a",
            "readingChunks": [],
            "phonics": [
                {"grapheme": g, "phoneme": p, "type": "irregular"} for g, p in slots
            ],
        }
        compile_word(word, table, self.speech)
        self.assertEqual([b["grapheme"] for b in word["phonics"]], list("bake a"))
        self.assertEqual(
            [b["phoneme"] for b in word["phonics"]], ["b", "eɪ", "k", "", "", "ə"]
        )
        word["phonics"][1]["phoneme"] = "ə"
        with self.assertRaisesRegex(ValueError, "spelling pronunciation"):
            check_word(word, table, self.speech)

    def test_different_parts_of_speech_do_not_overwrite_one_another(self):
        table = {
            "use::n.": Reading(("use",), ("juːs",)),
            "use::v.": Reading(("use",), ("juːz",)),
        }
        self.assertEqual(parts("use", table, "n."), [["use", "juːs"]])
        self.assertEqual(parts("use", table, "v."), [["use", "juːz"]])
        with self.assertRaises(KeyError):
            parts("use", table)


class LetterGateTest(unittest.TestCase):
    def test_letter_ownership_even_when_whole_string_matches(self):
        from vocab_pipeline.checked_readings import alignment_issues

        def blocks(*pairs):
            return [{"grapheme": g, "phoneme": p} for g, p in pairs]

        for letters, row, problem in [
            (blocks(("b", "d"), ("a", "æ")), None, "consonant mismatch"),
            (blocks(("e", "əl"), ("l", "")), None, "silent neighbour carries sound"),
            (
                blocks(("i", "aɪ"), ("r", "ər")),
                blocks(("i", "aɪə"), ("r", "r")),
                "different letter alignment",
            ),
        ]:
            word = {
                "text": "".join(b["grapheme"] for b in letters),
                "phonics": letters,
                "readingChunks": [
                    {
                        "ipa": "".join(b["phoneme"] for b in letters),
                        "blocks": row or letters,
                    }
                ],
            }
            self.assertIn(problem, alignment_issues(word))

    def test_same_rhotic_block_cannot_use_two_notations(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory

        from vocab_pipeline.checked_readings import read_table

        with TemporaryDirectory() as d:
            path = Path(d) / "table.csv"
            dictionary = Path(d) / "pronunciations"
            dictionary.write_text("")
            path.write_text(
                "word,split,sounds,note\nbyre,byre,baɪr,\nbyres,byre|s,baɪər|z,suffix\n"
            )
            with self.assertRaisesRegex(ValueError, "conflicting rhotic"):
                read_table(path, dictionary)

    def test_dg_is_not_two_independent_consonants(self):
        with self.assertRaisesRegex(ValueError, "split digraph"):
            Reading(("bad", "ger"), ("bæd", "gər")).check("badger", {2})

    def test_approved_compound_overrides_only_exact_context(self):
        table = {
            "test": Reading(("test",), ("tɛst",)),
            "a": Reading(("a",), ("eɪ",)),
            "a test": Reading(("a ", "test"), ("ə", "tɛst")),
        }
        self.assertEqual(parts("a test", table), [["a ", "ə"], ["test", "tɛst"]])
        self.assertEqual(parts("a", table), [["a", "eɪ"]])

    def test_missing_or_modified_local_cut_is_not_substituted(self):
        import hashlib
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace

        from vocab_pipeline.stage_readings import ReviewedSpeech

        key = hashlib.sha256(b"reviewed").hexdigest()[:20]
        speech = ReviewedSpeech(SimpleNamespace(clips={"bɪ": key}))
        self.assertEqual(speech.ipa("bɪ"), key)
        self.assertFalse(speech.jobs)
        with TemporaryDirectory() as d:
            root = Path(d)
            with self.assertRaises(FileNotFoundError):
                speech.validate(root)
            clip = root / (key + ".mp3")
            clip.write_bytes(b"different")
            with self.assertRaises(ValueError):
                speech.validate(root)
            clip.write_bytes(b"reviewed")
            speech.validate(root)

    def test_blank_order_prefers_a_spoken_vowel_over_silent_letters(self):
        from vocab_pipeline.checked_readings import blank_order

        blocks = [
            {"type": "silent", "phoneme": ""},
            {"type": "consonant", "phoneme": "b"},
            {"type": "magic_e", "phoneme": ""},
            {"type": "long_vowel", "phoneme": "iː"},
        ]
        self.assertEqual(blank_order(blocks), [3, 1, 2, 0])
