"""Cut the speaker out on a Windows graphics chip (DirectML): same model and same maths as the normal
processor route. It checks itself first and exits with code 3 ("use the normal route") unless the graphics
chip gives the same answer AND is clearly faster.
python cutout.py in.mp4 out.webm width height fps crf"""
import os
import subprocess
import sys
import time

import numpy as np
import onnxruntime as ort
from PIL import Image

MODEL = os.path.join(os.path.expanduser("~"), ".cache", "edit-my-video", "u2net_human_seg.onnx")
SIDE = 320
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
USE_NORMAL_ROUTE = 3


def prepare(frame: Image.Image) -> np.ndarray:
    small = np.asarray(frame.resize((SIDE, SIDE), Image.LANCZOS), np.float32)
    small = (small / max(small.max(), 1.0) - MEAN) / STD
    return small.transpose(2, 0, 1)[np.newaxis].astype(np.float32)


def mask_of(session: ort.InferenceSession, tensor: np.ndarray) -> np.ndarray:
    raw = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
    return (raw - raw.min()) / ((raw.max() - raw.min()) or 1.0)


def timed(session: ort.InferenceSession, tensor: np.ndarray) -> tuple[np.ndarray, float]:
    mask_of(session, tensor)  # warm-up
    started = time.perf_counter()
    return mask_of(session, tensor), time.perf_counter() - started


def main(source: str, target: str, width: int, height: int, fps: str, crf: str) -> int:
    if "DmlExecutionProvider" not in ort.get_available_providers() or not os.path.exists(MODEL):
        return USE_NORMAL_ROUTE
    options = ort.SessionOptions()
    options.enable_mem_pattern = False
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    gpu = ort.InferenceSession(MODEL, options, providers=["DmlExecutionProvider", "CPUExecutionProvider"])
    cpu = ort.InferenceSession(MODEL, providers=["CPUExecutionProvider"])

    size = width * height * 3
    decoder = subprocess.Popen(
        ["ffmpeg", "-loglevel", "error", "-i", source, "-f", "rawvideo", "-pix_fmt", "rgb24", "-an", "-"],
        stdout=subprocess.PIPE,
    )
    data = decoder.stdout.read(size)
    if len(data) < size:
        decoder.kill()
        return USE_NORMAL_ROUTE
    first = prepare(Image.frombytes("RGB", (width, height), data))
    reference, cpu_time = timed(cpu, first)
    answer, gpu_time = timed(gpu, first)
    difference = float(np.abs(answer - reference).mean())
    print(f"graphics chip {gpu_time:.3f}s a frame, processor {cpu_time:.3f}s, difference {difference:.4f}", flush=True)
    forced = os.environ.get("EMV_GPU_FORCE") == "1"  # tests
    if difference > 0.01 or (not forced and gpu_time > cpu_time * 0.7):
        decoder.kill()
        return USE_NORMAL_ROUTE

    encoder = subprocess.Popen(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{width}x{height}",
         "-r", fps, "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=neighbor",
         "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", crf, "-deadline", "good", "-row-mt", "1", "-cpu-used", "4",
         "-auto-alt-ref", "0", "-pix_fmt", "yuva420p", "-colorspace", "bt709", "-color_primaries", "bt709",
         "-color_trc", "bt709", "-color_range", "tv", "-metadata:s:v:0", "alpha_mode=1", "-an", target],
        stdin=subprocess.PIPE,
    )
    frames = 0
    while len(data) == size:
        frame = Image.frombytes("RGB", (width, height), data)
        small = np.clip(np.rint(mask_of(gpu, prepare(frame)) * 255), 0, 255).astype(np.uint8)
        frame.putalpha(Image.fromarray(small).resize((width, height), Image.LANCZOS))
        encoder.stdin.write(frame.tobytes())
        frames += 1
        data = decoder.stdout.read(size)
    encoder.stdin.close()
    if decoder.wait() != 0 or encoder.wait() != 0:
        return 1
    print(f"Removed background from {frames} frames (graphics chip)")
    return 0


if __name__ == "__main__":
    source, target, width, height, fps, crf = sys.argv[1:7]
    sys.exit(main(source, target, int(width), int(height), fps, crf))
