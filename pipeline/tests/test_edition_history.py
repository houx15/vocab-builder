import unittest

from vocab_pipeline.stage_textbooks import check_editions, preserve_history


class EditionHistoryTests(unittest.TestCase):
    def setUp(self):
        self.word = dict(id="key", text="sample", zh="original", pos="n.")
        self.packs = {"old": {"words": [self.word]}, "empty": {"words": []}}
        self.previous = {"units": [{"unit": {"id": "one"}, "pack": "old"}]}

    def check(self, *entries):
        check_editions(self.previous, {"units": entries}, self.packs.__getitem__)

    def test_active_and_retired_ids_keep_both_wordings(self):
        for changed in [dict(text="other"), dict(zh="edited")]:
            word = dict(self.word, **changed)
            self.packs["new"] = {"words": [word]}
            for unit in ["one", "two"]:
                for retired in [False, True]:
                    entry = {"unit": {"id": unit}, "pack": "new"}
                    if retired:
                        entry.update(pack="empty", historyWords=[word])
                    with self.subTest(entry=entry), self.assertRaises(ValueError) as error:
                        self.check(entry)
                    for value in ["key", "sample", "original", *changed.values()]:
                        self.assertIn(value, str(error.exception))

    def test_retirement_survives_further_editions(self):
        entry = {"unit": {"id": "one"}, "pack": "empty"}
        preserve_history(entry, self.packs["old"], self.packs["empty"])
        self.check(entry)
        self.previous = {"units": [entry]}
        next_entry = {"unit": {"id": "one"}, "pack": "empty"}
        with self.assertRaises(ValueError):
            self.check(next_entry)
        preserve_history(next_entry, self.packs["empty"], self.packs["empty"], entry)
        self.check(next_entry)
        self.packs["different"] = {"words": [dict(self.word, zh="edited")]}
        with self.assertRaisesRegex(ValueError, "original.*edited"):
            self.check(next_entry, {"unit": {"id": "two"}, "pack": "different"})

    def test_duplicate_ids_are_rejected(self):
        self.packs["duplicate"] = {"words": [self.word, self.word]}
        with self.assertRaises(ValueError):
            self.check({"unit": {"id": "one"}, "pack": "duplicate"})
