import unittest

from vocab_pipeline.textbook import attach_targets, belongs_in_pack, headword_stems


class TextbookTests(unittest.TestCase):
    def test_hyphenated_and_spaced_headwords(self):
        words = ["face to face", "face-to-face", "face"]
        entries = [{"word": word} for word in words]
        stems = headword_stems({"u1": entries, "u2": entries[:1]})
        self.assertNotEqual(stems["u1", words[0]], stems["u1", words[1]])
        self.assertEqual(stems["u2", words[0]], "face-to-face")
        self.assertEqual(stems, headword_stems({"u1": entries[::-1], "u2": entries[:1]}))
        candidates = [{"text": w, "id": stems["u1", w]} for w in words]
        sentence = {"text": "We met face to face for a face-to-face interview."}
        hits = attach_targets(sentence, {"tokens": [], "locator": "1"}, candidates, {})
        self.assertEqual([h["wordId"] for h in hits], [c["id"] for c in candidates[:2]])

    def test_only_selected_supplementary_pages_are_packed(self):
        unit = {"start": 1, "end": 10, "supplementaryReadingPages": [93, 94]}
        text = {"sentences": [{"id": "s1"}]}
        for page in (1, 10, 11, 93, 94, 95, 111):
            with self.subTest(page=page):
                self.assertEqual(belongs_in_pack(text, {"s1": {"printedPage": page}}, unit),
                                 page in (1, 10, 93, 94))
