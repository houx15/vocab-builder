import unittest

from vocab_pipeline.reading_speech import Speech
from vocab_pipeline.reading_voices import CAST, check_cast


class CastTests(unittest.TestCase):
    def test_cache_separates_the_same_line_by_role(self):
        speech = Speech({}, {})
        a = speech.sentence("Thank you.", "Adam")
        b = speech.sentence("Thank you.", "Peter")
        self.assertNotEqual(a, b)
        self.assertEqual(a, speech.sentence("Thank you.", "Adam"))
        self.assertEqual(speech.sentence("Hi!", "Binbin"), speech.sentence("Hi!", "Wu Binbin"))

    def test_check_a_whole_conversation(self):
        for actors in [("Adam", "Peter", "Adam"), ("Reporter", "Ms Wu", "Mr Yan"),
                       ("Peter", "Xiao Lin", "Peter's mother"), ("Woman", "Teng Fei", "Teng Fei & Peter")]:
            check_cast({"id": "dialogue", "sentences": [
                {"speaker": name, "voice": CAST[name][0]} for name in actors
            ]})

    def test_reject_unreviewed_role_and_duplicate_voice(self):
        with self.assertRaisesRegex(ValueError, "review voice"):
            check_cast({"id": "test", "sentences": [{"speaker": "New speaker"}]})
        with self.assertRaisesRegex(ValueError, "share a voice"):
            check_cast({"id": "test", "sentences": [
                {"speaker": name, "voice": CAST[name][0]} for name in ("Mike", "Peter")
            ]})
