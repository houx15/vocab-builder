"""The phonics sound inventory and the names of their human recordings.

A recording at pipeline/fixtures/phonemes/<name>.<wav|m4a|mp3|aac|webm|ogg> replaces the
synthetic (espeak) sound for that phoneme. docs/phonics-recording-list.md is generated from
this table: `uv run python -m vocab_pipeline.phonics_sounds`.
"""

from __future__ import annotations

from pathlib import Path

# (IPA as used in content, recording file name, example word, how to say it — tip in Chinese)
SOUNDS: list[tuple[str, str, str, str]] = [
    # short vowels
    ("æ", "a_short", "cat", "短 a：嘴张大，像 cat 中间的音"),
    ("ɛ", "e_short", "bed", "短 e：像 bed 中间的音"),
    ("ɪ", "i_short", "sit", "短 i：像 sit 中间的音，短促"),
    ("ɑ", "o_short", "hot", "短 o（美式）：像 hot 中间的音，嘴张圆"),
    ("ʌ", "u_short", "cup", "短 u：像 cup 中间的音"),
    ("ʊ", "oo_short", "book", "短 oo：像 book 中间的音"),
    ("ə", "schwa", "about", "弱读的“呃”，很轻很短（about 开头的 a）"),
    # long vowels and vowel teams
    ("eɪ", "a_long", "cake", "长 a：说字母 A 的名字"),
    ("iː", "e_long", "see", "长 e：说字母 E 的名字"),
    ("aɪ", "i_long", "kite", "长 i：说字母 I 的名字"),
    ("oʊ", "o_long", "go", "长 o：说字母 O 的名字"),
    ("uː", "oo_long", "moon", "长 oo：像 moon 中间的音"),
    ("juː", "u_long", "cute", "长 u：说字母 U 的名字"),
    ("ɔɪ", "oy", "boy", "oy / oi：像 boy 的结尾"),
    ("aʊ", "ow", "cow", "ow / ou：像 cow 的结尾"),
    ("ɔː", "aw", "saw", "aw / au：像 saw 的结尾"),
    # r-controlled vowels
    ("ɑːr", "ar", "car", "ar：像 car 的结尾"),
    ("ɔːr", "or", "fork", "or：像 fork 中间的音"),
    ("ər", "er", "her", "er / ir / ur：像 her 的结尾"),
    ("ɪr", "ear", "ear", "ear：像 ear"),
    ("ɛr", "air", "air", "air / are：像 air"),
    # consonants
    ("b", "b", "bat", "只发辅音本身，尽量不带“呃”"),
    ("d", "d", "dog", ""),
    ("f", "f", "fish", "气流音，可以拖长一点"),
    ("g", "g", "go", ""),
    ("h", "h", "hat", "轻轻哈气"),
    ("k", "k", "kite", "c / k / ck 都读这个"),
    ("l", "l", "leg", "可以拖长一点"),
    ("m", "m", "man", "可以拖长一点"),
    ("n", "n", "net", "可以拖长一点"),
    ("p", "p", "pig", "只送气，不带“呃”"),
    ("r", "r", "red", "美式卷舌"),
    ("s", "s", "sun", "像蛇的嘶嘶声，可以拖长"),
    ("t", "t", "top", "只送气，不带“呃”"),
    ("v", "v", "van", "可以拖长一点"),
    ("w", "w", "wet", ""),
    ("j", "y", "yes", "y 的辅音（yes 开头）"),
    ("z", "z", "zoo", "像蜜蜂嗡嗡，可以拖长"),
    ("ʃ", "sh", "ship", "sh：嘘——"),
    ("tʃ", "ch", "chip", "ch"),
    ("dʒ", "j", "jam", "j / 软 g"),
    ("θ", "th", "thin", "th 清音：舌头放在牙齿间吹气"),
    ("ð", "th_voiced", "this", "th 浊音：舌头放在牙齿间振动"),
    ("ŋ", "ng", "ring", "ng：鼻音"),
    ("ʒ", "zh", "treasure", "像 treasure 中间的音"),
    # letter combinations read as one unit in our content
    ("ks", "x", "box", "x 读 /ks/"),
    ("kw", "qu", "queen", "qu 读 /kw/"),
    ("wʌ", "one_o", "one", "one 开头的“wʌ”"),
]

BY_IPA = {ipa: name for ipa, name, _, _ in SOUNDS}

# The licensed phoneme set (decisions.md #70): final files the product owner put in OSS at
# content/shared/phonemes/, used as they are (not downloaded, processed or kept in git).
# British-style symbols, as PEP teaches them; our content's IPA maps onto them. 47–50 are the
# two-part sounds, joined from the set's own clips (k+s, k+w, j+uː, w+ʌ) and uploaded there.
SET_PREFIX = "shared/phonemes/"
SET_FILES = {
    "iː": "01-iː", "ɪ": "02-ɪ", "ɛ": "03-ɛ", "ɛr": "04-ɛː", "æ": "05-a", "uː": "06-uː",
    "ə": "07-ə", "ər": "07-ə", "ɜːr": "08-əː", "ʌ": "09-ʌ", "ɑː": "10-ɑː", "ɑːr": "10-ɑː",
    "ʊ": "11-ʊ", "ɔː": "12-ɔː", "ɔːr": "12-ɔː", "ɑ": "13-ɒ", "ɪr": "14-ɪə", "eɪ": "15-eɪ",
    "aʊ": "16-aʊ", "oʊ": "17-əʊ", "aɪ": "18-ʌɪ", "ɔɪ": "19-ɔɪ",
    "f": "21-f", "v": "22-v", "θ": "23-θ", "ð": "24-ð", "s": "25-s", "z": "26-z", "ʃ": "27-ʃ",
    "ʒ": "28-ʒ", "h": "29-h", "p": "30-p", "b": "31-b", "t": "32-t", "d": "33-d", "k": "34-k",
    "g": "35-g", "tʃ": "36-tʃ", "dʒ": "37-dʒ", "w": "38-w", "r": "39-r", "j": "40-j", "l": "41-l",
    "m": "42-m", "n": "43-n", "ŋ": "44-ŋ", "əl": "46-ɫ",
    "ks": "47-ks", "kw": "48-kw", "juː": "49-juː", "wʌ": "50-wʌ",
}

REC_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "phonemes"
REC_EXTS = ("wav", "m4a", "mp3", "aac", "webm", "ogg")


def recording_for(ipa: str) -> Path | None:
    name = BY_IPA.get(ipa)
    if not name:
        return None
    for ext in REC_EXTS:
        f = REC_DIR / f"{name}.{ext}"
        if f.exists():
            return f
    return None


def markdown() -> str:
    rows = "\n".join(
        f"| {i} | `{name}` | /{ipa}/ | **{ex}** | {tip} |" for i, (ipa, name, ex, tip) in enumerate(SOUNDS, 1)
    )
    return f"""# 自然拼读音素录音清单

目前单个音素（比如 j-u-m-p 里的每个音）是用免费的机器语音合成的，听起来很生硬。
请一位发音标准的老师（美式发音）把下面每个音录一遍，程序会自动用录音替换掉机器音。

## 怎么录

1. 用手机自带的录音 App 就可以，在安静的房间里录，手机离嘴 20 厘米左右。
2. **每个音单独存一个文件**，文件名用表里“文件名”一列（扩展名随意：m4a、wav、mp3 都行），例如 `a_short.m4a`。
3. 每个文件里只读**这个音本身**，读 1 遍，清楚、自然、不要拖太长；前后留一点安静没关系，程序会自动裁掉并统一音量。
4. 辅音尽量不要带上“呃”（p 读成“破”就不对了）；能拖长的音（s、m、f…）可以稍微拖长一点点。
5. 不确定怎么读时，先读一遍例词，再单独读那个音。
6. 录好后把所有文件放进仓库的 `pipeline/fixtures/phonemes/`（或者直接发给 Claude），然后运行 `make content`。

缺哪个音都没关系：没有录音的音会继续用机器音。

## 清单（共 {len(SOUNDS)} 个）

| # | 文件名 | 音标 | 例词 | 怎么读 |
|---|---|---|---|---|
{rows}
"""


if __name__ == "__main__":
    out = Path(__file__).resolve().parents[3] / "docs" / "phonics-recording-list.md"
    out.write_text(markdown())
    print("wrote", out)
