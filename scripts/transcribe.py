"""The same speech model as on Apple chips (Parakeet TDT 0.6b v3), for Windows and Intel Macs.
python transcribe.py audio16k.wav words.json     (or --download to fetch the model ahead of time)"""
import json
import os
import sys
import wave

import numpy as np
import onnx_asr

CHUNK_S, OVERLAP_S = 30, 5  # the same slicing the Apple version uses


def read_wav(path: str) -> tuple[np.ndarray, int]:
    with wave.open(path, "rb") as f:
        pcm = np.frombuffer(f.readframes(f.getnframes()), dtype=np.int16)
        return pcm.astype(np.float32) / 32768.0, f.getframerate()


FRAME_S = 0.08  # one step of the model


def record_durations(asr) -> list[int]:
    """The model predicts how long every token lasts; onnx-asr 0.12 drops that, so note it as it decodes."""
    durations: list[int] = []
    decode = asr._decode

    def wrapper(tokens, state, frame):
        logits, step, new_state = decode(tokens, state, frame)
        if logits.argmax() != asr._blank_idx:
            durations.append(step)
        return logits, step, new_state

    asr._decode = wrapper
    return durations


def words_of(result, durations: list[int], offset: float) -> list[dict]:
    words: list[dict] = []
    for token, start, steps in zip(result.tokens or [], result.timestamps or [], durations, strict=True):
        end = start + steps * FRAME_S
        piece = token.replace("▁", " ")
        if piece.startswith(" ") or not words:
            words.append({"text": piece.strip(), "start": offset + start, "end": offset + end})
        else:
            words[-1]["text"] += piece
            words[-1]["end"] = offset + end
    return [w for w in words if w["text"]]


def transcribe(model, audio: np.ndarray, rate: int) -> list[dict]:
    durations = record_durations(model.asr)
    size, step = CHUNK_S * rate, (CHUNK_S - OVERLAP_S) * rate
    words: list[dict] = []
    for first in range(0, len(audio), step):
        offset = first / rate
        durations.clear()
        result = model.recognize(audio[first:first + size], sample_rate=rate)
        chunk = words_of(result, durations, offset)
        # Where two slices overlap, take the earlier one up to the middle and the later one after it.
        middle = offset + OVERLAP_S / 2 if first else 0.0
        words = [w for w in words if (w["start"] + w["end"]) / 2 < middle] + [
            w for w in chunk if (w["start"] + w["end"]) / 2 >= middle
        ]
        if first + size >= len(audio):
            break
    return [{**w, "start": round(w["start"], 3), "end": round(w["end"], 3)} for w in words]


def main() -> None:
    model = onnx_asr.load_model(
        "nemo-parakeet-tdt-0.6b-v3",
        quantization=os.environ.get("EMV_PARAKEET_QUANT") or None,  # full precision, like the Apple version
        providers=["CPUExecutionProvider"],
    ).with_timestamps()
    if sys.argv[1] == "--download":
        return
    words = transcribe(model, *read_wav(sys.argv[1]))
    with open(sys.argv[2], "w", encoding="utf-8") as out:
        json.dump(words, out)


if __name__ == "__main__":
    main()
