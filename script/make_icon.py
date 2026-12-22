#!/usr/bin/env python3
"""Render native-electron/icon.svg into native-electron/icon.icns.

Only needed after editing the SVG; the .icns is kept in the project.
Requires rsvg-convert (brew install librsvg).
"""
import struct
import subprocess
from pathlib import Path

HOST = Path(__file__).resolve().parent.parent / "native-electron"
# ICNS slot -> pixel size. Every slot holds a PNG; macOS scales down for 1x 16/32.
SLOTS = {"ic11": 32, "ic12": 64, "ic07": 128, "ic13": 256, "ic08": 256,
         "ic14": 512, "ic09": 512, "ic10": 1024}


def render(size: int) -> bytes:
    return subprocess.run(
        ["rsvg-convert", "-w", str(size), "-h", str(size), str(HOST / "icon.svg")],
        check=True, capture_output=True,
    ).stdout


body = b"".join(
    slot.encode() + struct.pack(">I", len(png) + 8) + png
    for slot, png in ((slot, render(size)) for slot, size in SLOTS.items())
)
(HOST / "icon.icns").write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)
print(f"Wrote {HOST / 'icon.icns'}")
