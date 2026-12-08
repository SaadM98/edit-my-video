"""Face boxes for computers without Apple Vision. Same output as detect.swift: name F[x,y,w,h]
with fractions of the picture and y counted from the BOTTOM."""
import os
import sys

import cv2
import numpy as np

MODEL = os.path.join(os.path.expanduser("~"), ".cache", "edit-my-video", "face_detection_yunet_2023mar.onnx")


def main(paths: list[str]) -> None:
    # Loaded from memory: OpenCV cannot open files under a user name with accents on Windows.
    weights = np.fromfile(MODEL, np.uint8)
    detector = cv2.FaceDetectorYN.create("onnx", weights, np.empty(0, np.uint8), (320, 320), 0.7, 0.3, 50)
    if paths == ["--check"]:
        return
    for path in paths:
        img = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
        name = os.path.basename(path)
        if img is None:
            print(name, "load-fail")
            continue
        scale = min(1.0, 640 / max(img.shape[:2]))
        if scale < 1:
            img = cv2.resize(img, None, fx=scale, fy=scale)
        h, w = img.shape[:2]
        detector.setInputSize((w, h))
        _, faces = detector.detect(img)
        boxes = [
            "F[%.2f,%.2f,%.2f,%.2f]" % (f[0] / w, 1 - (f[1] + f[3]) / h, f[2] / w, f[3] / h)
            for f in (faces if faces is not None else [])
        ]
        print(name, " ".join(boxes))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:])
