"""HEIC photo to JPEG, at most 1600 px: python heic.py in.heic out.jpg"""
import sys

from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()
img = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")
img.thumbnail((1600, 1600))
img.save(sys.argv[2], "JPEG", quality=90)
