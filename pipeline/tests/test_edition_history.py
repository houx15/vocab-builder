import unittest

from vocab_pipeline.stage_textbooks import check_editions, preserve_history


class EditionHistoryTests(unittest.TestCase):
    def test_gloss_edits_keep_first_identity_and_retired_ids_cannot_be_reused(self):
        def pack(text, zh):
            return {"words": [{"id": "x", "text": text, "pos": "n.", "zh": zh}]}

        first = pack("sample", "original")
        second = pack("sample", "revised")
        third = pack("sample", "updated")
        old = {"units": [{"unit": {"id": "u"}, "pack": "old"}]}
        entry = {"unit": {"id": "u"}, "pack": "new"}
        candidate = {"units": [entry]}
        files = {"old": first, "new": second}
        with self.assertRaisesRegex(ValueError, "leafMeanings"):
            check_editions(old, candidate, files.get)
        preserve_history(entry, first, second)
        check_editions(old, candidate, files.get)
        updated = {}
        preserve_history(updated, second, third, entry)
        self.assertEqual(updated["leafMeanings"], {"x": "original"})
        files["new"] = pack("different", "original")
        with self.assertRaisesRegex(ValueError, "different spelling"):
            check_editions(old, candidate, files.get)
        retired = {}
        preserve_history(retired, third, {"words": []}, updated)
        with self.assertRaisesRegex(ValueError, "different spelling"):
            preserve_history({}, {"words": []}, files["new"], retired)
