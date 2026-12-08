"""Faces and people for computers without Apple Vision. Same output as detect.swift:
name H[x,y,w,h cConfidence] F[x,y,w,h]  (fractions of the picture, y counted from the BOTTOM).
People are only searched for when no face is visible (somebody turned away or far off)."""
import os
import sys

import cv2
import numpy as np

CACHE = os.path.join(os.path.expanduser("~"), ".cache", "edit-my-video")
FACE_MODEL = os.path.join(CACHE, "face_detection_yunet_2023mar.onnx")
PEOPLE_MODEL = os.path.join(CACHE, "object_detection_yolox_2022nov.onnx")
SIDE = 640


def box(x: float, y: float, w: float, h: float, width: int, height: int) -> str:
    return "%.2f,%.2f,%.2f,%.2f" % (x / width, 1 - (y + h) / height, w / width, h / height)


def people(net, img: np.ndarray) -> list[str]:
    height, width = img.shape[:2]
    scale = SIDE / max(height, width)
    canvas = np.full((SIDE, SIDE, 3), 114, np.float32)
    small = cv2.resize(img, (int(width * scale), int(height * scale)))
    canvas[: small.shape[0], : small.shape[1]] = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
    net.setInput(canvas.transpose(2, 0, 1)[np.newaxis])
    out = net.forward()[0]
    grids, strides = [], []
    for stride in (8, 16, 32):
        n = SIDE // stride
        xv, yv = np.meshgrid(np.arange(n), np.arange(n))
        grids.append(np.stack((xv, yv), 2).reshape(-1, 2))
        strides.append(np.full((n * n, 1), stride))
    grid, stride = np.concatenate(grids), np.concatenate(strides)
    centre = (out[:, :2] + grid) * stride
    size = np.exp(out[:, 2:4]) * stride
    score = out[:, 4] * out[:, 5]  # class 0 is "person"
    boxes = np.concatenate((centre - size / 2, size), 1) / scale
    keep = cv2.dnn.NMSBoxes(boxes.tolist(), score.tolist(), 0.55, 0.5)
    return ["H[%s c%.2f]" % (box(*boxes[i], width, height), score[i]) for i in np.array(keep).reshape(-1)]


def main(paths: list[str]) -> None:
    # Loaded from memory: OpenCV cannot open files under a user name with accents on Windows.
    face = cv2.FaceDetectorYN.create(
        "onnx", np.fromfile(FACE_MODEL, np.uint8), np.empty(0, np.uint8), (320, 320), 0.7, 0.3, 50
    )
    body = cv2.dnn.readNetFromONNX(np.fromfile(PEOPLE_MODEL, np.uint8))
    if paths == ["--check"]:
        return
    for path in paths:
        img = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
        name = os.path.basename(path)
        if img is None:
            print(name, "load-fail")
            continue
        scale = min(1.0, SIDE / max(img.shape[:2]))
        small = cv2.resize(img, None, fx=scale, fy=scale) if scale < 1 else img
        h, w = small.shape[:2]
        face.setInputSize((w, h))
        _, found = face.detect(small)
        faces = ["F[%s]" % box(f[0], f[1], f[2], f[3], w, h) for f in (found if found is not None else [])]
        print(name, " ".join(faces or people(body, img)))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:])
