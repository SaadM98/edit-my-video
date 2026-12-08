"""Words and their times with Whisper, for computers without an Apple chip.
python transcribe.py audio.wav words.json     (or --download to fetch the model ahead of time)"""
import json
import os
import sys

from faster_whisper import WhisperModel

model = WhisperModel(os.environ.get("EMV_WHISPER_NAME", "small.en"), device="cpu", compute_type="int8")
if sys.argv[1] != "--download":
    segments, _ = model.transcribe(
        sys.argv[1],
        word_timestamps=True,
        vad_filter=True,
        condition_on_previous_text=False,
        initial_prompt="Um, so, uh, I was like, you know, hmm. Okay.",
    )
    words = [
        {"text": w.word.strip(), "start": round(float(w.start), 3), "end": round(float(w.end), 3)}
        for s in segments
        for w in (s.words or [])
        if w.word.strip()
    ]
    with open(sys.argv[2], "w", encoding="utf-8") as out:
        json.dump(words, out)
