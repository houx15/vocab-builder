import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from vocab_pipeline.dialogue import add_dialogues, missing_lines
from vocab_pipeline.reader_release import prepare_lines, sentence_key


class Dialogues(unittest.TestCase):
    def test_only_bubble_audio_closes_an_unfinished_prompt(self):
        speech = Mock()
        line = dict(id="p-bubble1-s1", text="Go ...?", speaker="A")
        sentence_key(speech, line)
        speech.sentence.assert_called_with("Go?", "A")
        sentence_key(speech, line, {"text": "Go ... Stop!"})
        speech.sentence.assert_called_with("Go. Stop!", "A")
        sentence_key(speech, {**line, "id": "old"})
        speech.sentence.assert_called_with("Go ...?", "A")

    def test_word_anchors_do_not_replace_missing_turns(self):
        rows = [{"text": t, "box": [.2, y, .3, .02], "tokens": []}
                for t, y in [("A: Fly?", .3), ("B: Fly!", .4)]]
        labels = dict(kind="labels", sentences=[dict(id="label", pdfPage=7, boxes=[r["box"] for r in rows], targets=[])])
        unit = dict(id="u", start=1, end=3, sections=[labels], words=[])
        manifest = dict(book=dict(edition="test"), pages={"7": dict(printedPage=1)}, units=[unit])
        self.assertEqual(missing_lines(rows, unit["sections"], 7), [1, 2])
        turns = [dict(locator=str(i), text=r["text"][3:], speaker=r["text"][0],
                      ocr=r["text"], zh="飞") for i, r in enumerate(rows, 1)]
        with patch("vocab_pipeline.dialogue.read_json", return_value=rows):
            add_dialogues(manifest, [dict(page=1, turns=turns)], Path("."))
            turns[0]["ocr"] = "stale"
            with self.assertRaises(ValueError):
                add_dialogues(manifest, [dict(page=1, turns=turns)], Path("."))
        prepare_lines(unit, {})
        self.assertIs(unit["sections"][0], labels)
        self.assertEqual(missing_lines(rows, unit["sections"], 7), [])
