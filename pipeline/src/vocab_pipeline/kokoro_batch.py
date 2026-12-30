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
from kokoro import KModel, KPipeline
from huggingface_hub import hf_hub_download
import torch

todo, out = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
# Checked IPA needs no English parser, spaCy model or secondary download.
repo = "hexgrad/Kokoro-82M"
pipe = None if all(it.get("phonemes") for it in todo) else KPipeline(lang_code="a", repo_id=repo)
model = KModel(repo_id=repo).eval() if pipe is None else pipe.model
voices = {}
for n, it in enumerate(todo, 1):
    dest = out / f"{it['key']}.wav"
    if dest.exists():
        continue
    if it.get("phonemes"):
        voice = it["voice"]
        if voice not in voices:
            path = hf_hub_download(repo_id=repo, filename=f"voices/{voice}.pt")
            voices[voice] = torch.load(path, weights_only=True).to(model.device)
        parts = [KPipeline.infer(model, it["phonemes"], voices[voice], it["speed"]).audio]
    else:
        parts = [audio for _, _, audio in pipe(it["text"], voice=it["voice"], speed=it["speed"])]
    parts = [p.numpy() if hasattr(p, "numpy") else p for p in parts]
    if not parts:
        sys.exit(f"kokoro: no audio for {it.get('phonemes') or it['text']!r}")
    sf.write(dest, np.concatenate(parts), 24000)
    if n % 25 == 0:
        print(f"  {n}/{len(todo)}")
