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
