import unittest
from copy import deepcopy

from vocab_pipeline.reading_lines import playback_groups, split_english, split_sentence


def passage():
    """The first row contains a speaker label, a sentence, and the start of the next one."""
    def token(text, x, y):
        return {"text": text, "box": [x, y, 0.08, 0.02]}

    words = [token("Tom", 0.08, 0.20), token("Wait", 0.20, 0.20),
             token("Please", 0.32, 0.20), token("sit", 0.44, 0.20), token("down", 0.20, 0.25)]
    return {
        "id": "p4-s3", "speaker": "Tom", "text": "Wait! Please sit down.", "zh": "等等！请坐下。",
        "pdfPage": 8, "printedPage": 4, "tokens": words,
        "boxes": [[0.08, 0.20, 0.44, 0.02], [0.20, 0.25, 0.08, 0.02]],
        "targets": [{"wordId": "sit-down", "start": 2, "end": 4, "surface": "sit down",
                     "boxes": [words[3]["box"], words[4]["box"]]}],
        "targetWordIds": ["sit-down"],
        "semanticChunks": [
            {"en": "Wait!", "zh": "等等！", "audio": "wait.mp3"},
            {"en": "Please", "zh": "请", "audio": "please.mp3"},
            {"en": "sit down.", "zh": "坐下。", "audio": "sit.mp3"},
        ],
    }


class ReadingLineTests(unittest.TestCase):
    def test_bubble_has_one_recording_and_keeps_original_word_positions(self):
        source = passage()
        lines = split_sentence(source)
        before = deepcopy(lines)
        playback_groups(source, lines, "dialogue")
        turn = lines[0].pop("turn")
        self.assertEqual(turn["count"], 2)
        self.assertEqual(turn["text"], source["text"])
        self.assertEqual(len(turn["boxes"]), 2)
        self.assertEqual(lines, before)

    def test_keep_long_readings_manageable(self):
        source = passage()
        lines = split_sentence(source)
        lines.append({**lines[1], "text": "This is a third sentence."})
        source["text"] = " ".join(["a"] * 25)
        playback_groups(source, lines, "passage")
        self.assertEqual(lines[0]["turn"]["text"], "Wait! Please sit down.")
        self.assertNotIn("turn", lines[2])

    def test_abbreviations_quotes_numbers_and_ellipses(self):
        cases = [
            ["1. Ask Dr. Lee about I.M. Pei.", "Is he here?"],
            ["We leave at 3 p.m. on Friday.", "It is 2.5 miles away."],
            ['"Wait!" she said.', '"Look!"', "We stopped."],
            ["It's … .", "Many people are working."],
            ["First, second, ... fifth!", "Let's go."],
            ["No.", "My parents will come."],
        ]
        for parts in cases:
            with self.subTest(parts=parts):
                self.assertEqual(split_english(" ".join(parts)), parts)

    def test_split_preserves_source_and_rebases_hits_across_rows(self):
        source = passage()
        original = deepcopy(source)
        first, second = split_sentence(source)
        self.assertEqual(source, original)
        self.assertEqual((first["id"], second["id"]), ("p4-s3-line1", "p4-s3-line2"))
        self.assertEqual((first["zh"], second["zh"]), ("等等！", "请坐下。"))
        self.assertEqual(first["boxes"], [[0.20, 0.20, 0.08, 0.02]])
        self.assertEqual(second["boxes"], [[0.32, 0.20, 0.20, 0.02], [0.20, 0.25, 0.08, 0.02]])
        self.assertEqual(first["targets"], [])
        self.assertEqual(first["targetWordIds"], [])
        self.assertEqual(second["targetWordIds"], ["sit-down"])
        self.assertEqual(second["targets"], [{**source["targets"][0], "start": 1, "end": 3}])
        self.assertEqual(first["semanticChunks"], source["semanticChunks"][:1])
        self.assertEqual(second["semanticChunks"], source["semanticChunks"][1:])
        for line in (first, second):
            self.assertEqual((line["speaker"], line["pdfPage"], line["printedPage"]), ("Tom", 8, 4))

    def test_merged_translation_uses_complete_chunks_or_a_paragraph_note(self):
        source = {**passage(), "zh": "等一等，请坐下。", "sourceNoteZh": "原文有填空。"}
        self.assertEqual([line["zh"] for line in split_sentence(source)], ["等等！", "请坐下。"])
        for line in split_sentence({**source, "semanticChunks": []}):
            self.assertEqual(line["zh"], "")
            self.assertIn(source["zh"], line["sourceNoteZh"])
            self.assertIn(source["sourceNoteZh"], line["sourceNoteZh"])

    def test_listening_blank_has_its_own_click_target_without_ocr(self):
        source = passage()
        source["tokens"] = source["tokens"][1:3]
        gap = [0.41, 0.20, 0.25, 0.02]
        source["boxes"].append(gap)
        source["targets"][0]["boxes"] = [gap]
        first, second = split_sentence(source)
        self.assertNotIn(gap, first["boxes"])
        self.assertIn(gap, second["boxes"])

    def test_sentence_boundary_inside_one_ocr_box_does_not_hide_short_reply(self):
        shared = [0.22, 0.37, 0.10, 0.02]
        source = {
            "id": "s12", "text": "OK. Once it clears!", "zh": "好。等天晴！",
            "boxes": [[0.22, 0.37, 0.23, 0.02]],
            "tokens": [
                {"text": "OK", "box": shared}, {"text": "Once", "box": shared},
                {"text": "it", "box": [0.33, 0.37, 0.03, 0.02]},
                {"text": "clears", "box": [0.37, 0.37, 0.08, 0.02]},
            ],
            "targets": [{"wordId": "once", "start": 1, "end": 2, "surface": "once", "boxes": [shared]}],
        }
        before = deepcopy(source)
        first, second = split_sentence(source)
        self.assertEqual(source, before)
        a, b = first["boxes"][0], second["boxes"][0]
        self.assertEqual(a[0], shared[0])
        self.assertGreater(a[2], 0)
        self.assertAlmostEqual(a[0] + a[2], b[0])
        word = second["targets"][0]["boxes"][0]
        self.assertEqual(word, second["tokens"][0]["box"])
        self.assertEqual(word[0], b[0])
        self.assertAlmostEqual(word[0] + word[2], shared[0] + shared[2])

    def test_missing_placement_and_cross_sentence_targets_keep_original(self):
        source = passage()
        for changed in ({"text": "Wait!"}, {"tokens": []}, {"tokens": source["tokens"][2:]},
                        {"targets": [{**source["targets"][0], "start": 0}]}):
            with self.subTest(changed=changed):
                entry = {**source, **changed}
                self.assertEqual(split_sentence(entry), [entry])
