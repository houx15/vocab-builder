"""Kokoro TTS batch (run by tts_kokoro.fetch in its own environment: kokoro pulls in PyTorch).

  python kokoro_batch.py <todo.json> <out_dir>
todo.json: [{"key": "...", "text": "...", "voice": "af_heart", "speed": 0.9}]
           or {"key": ..., "phonemes": "ɡɹˈænd", ...} to read Kokoro (misaki) phonemes instead of text
Writes <key>.wav per item (skips ones that exist).
"""

import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro import KPipeline

todo, out = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")  # a = American English
for n, it in enumerate(todo, 1):
    dest = out / f"{it['key']}.wav"
    if dest.exists():
        continue
    if it.get("phonemes"):
        parts = [r.audio for r in pipe.generate_from_tokens(tokens=it["phonemes"], voice=it["voice"], speed=it["speed"])]
    else:
        parts = [audio for _, _, audio in pipe(it["text"], voice=it["voice"], speed=it["speed"])]
    parts = [p.numpy() if hasattr(p, "numpy") else p for p in parts]
    if not parts:
        sys.exit(f"kokoro: no audio for {it.get('phonemes') or it['text']!r}")
    sf.write(dest, np.concatenate(parts), 24000)
    if n % 25 == 0:
        print(f"  {n}/{len(todo)}")
