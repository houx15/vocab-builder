"""Stable cast for the PEP readers. Changing the cast invalidates affected clips only."""
from . import tts_remote

# A name always has the same voice and pace, including short forms used across volumes.
_CAST = [
    ("male_tim", -8, "Peter|Mike|Tom|Rick|Joe|Jack|A|Student 1|Robert|Zoom|Jeff"),
    ("male_josh_coery", -10, "John|Small bird|Han Lin"),
    ("male_jamie", -9, "Boy|Harry|Sam|Oliver|Robin|Jason|Fu Xing|Villager 1|Koala"),
    ("male_kevin", -9, "Jim|Zhang Peng|Adam|Villager 2|Fish|Teng Fei & Peter"),
    ("male_emompho", -8, "Teng Fei|Wu Binbin|Binbin|Matt|Dave|David|B|Bill|Mark"),
    ("male_tim", -14, "Yaming|Host|Police officer|Guide|Mr Yan"),
    ("male_michael", -13, "Mr Jones|Mr Liu|Mr Fu|Mr Smith|Waiter|Old man|Neighbour"),
    ("male_marcus", -12, "Dr Lu|Villager"),
    ("male_emompho", -15, "Dad|Mike's dad|Peter's father|Grandpa|Man|Dr Yang|Dr Wu|Professor|Houyi|Nian"),
    ("female_lisa", -9, "Emma|Sarah|Rose|Clarice|Girl|Anne|Nancy|Jennifer|Diana|Whale calf|Student 2"),
    ("female_myra_cmb", -10, "Meimei|Xinxin|Ella|Children|Rabbit|Villagers|Xiao Lin|Friend"),
    ("female_lisaamused", -10, "Chen Jie|Betty|Jane|Anna|Zip|Bird|Little drop|Student 3"),
    ("female_emosarah", -10, "Helen|Amy|Debbie|Lu Jiaqi|Liu Jia|Reporter|Interviewer|Nurse|Ms Gao|Chang'e"),
    ("female_mel", -10, "Ms Wu|The twins"),
    ("female_stokie", -12, "Miss White|Mrs Green|Mrs Brown|Teacher"),
    ("female_dacey", -13, "Mum|Mother whale|Mike's mum|Peter's mother|Woman"),
    ("female_dacey", -10, "Narrator|Students|Shopkeeper|Ella & Peter|Peter & Helen|Sarah and Sam|Chen Jie and Wu Binbin|Chen Jie and Amy"),
    ("female_lisaamused", -9, "Shellfish"),
]
CAST = {name: (f"multi_{voice}_v3_uranus_bigtts", rate)
        for voice, rate, names in _CAST for name in names.split("|")}


def check_cast(section: dict) -> None:
    """Fail before publication if a role fell back to narration or two speakers sound alike."""
    voices = {}
    for sentence in section["sentences"]:
        name = sentence.get("speaker")
        if not name:
            continue
        voice = sentence.get("voice")
        if name not in CAST or voice != CAST[name][0]:
            raise ValueError(f"{section['id']}: review voice for {name}")
        other = voices.setdefault(voice, name)
        if other != name:
            raise ValueError(f"{section['id']}: {name} and {other} share a voice")


def sentence_request(text: str, speaker: str | None = None) -> dict:
    request = tts_remote.request(text, "sentence")
    if speaker in CAST and request["resource"] == "seed-tts-3.0":
        request["speaker"], request["rate"] = CAST[speaker]
    return request
