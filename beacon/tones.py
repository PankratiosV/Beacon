"""Beacon's built-in sounds (Chime, Bell, Ding-dong, Beeps, Alarm), made as
WAV files on the first use. The same sounds as the web app makes in the
browser (webapp/app.js), so a PC and its phones sound alike. Plain Python, no
sound files to ship."""
import math
import os
import struct
import wave

RATE = 44100
VERSION = 1          # bump when a sound changes, so old files are made again

NAMES = {"chime": "Chime", "bell": "Bell", "dingdong": "Ding-dong",
         "beeps": "Beeps", "alarm": "Alarm (loud)"}

BELL = [(1, 1), (2.0, 0.35), (2.76, 0.22), (5.4, 0.08)]


def _wave(kind, phase):
    """One sample of a waveform at `phase` (in cycles). Square and triangle
    are built from a few harmonics, like the browser's, so they aren't harsh."""
    x = 2 * math.pi * phase
    if kind == "square":
        return sum(math.sin(k * x) / k for k in (1, 3, 5, 7, 9)) * 4 / math.pi
    if kind == "triangle":
        return sum((-1) ** (i) * math.sin(k * x) / (k * k)
                   for i, k in enumerate((1, 3, 5, 7))) * 8 / math.pi ** 2
    return math.sin(x)


def _tone(buf, start, freq, dur, kind="sine", level=1.0, partials=((1, 1),)):
    """Add a note to `buf`: a quick 8 ms rise, then an exponential fade."""
    for ratio, amp in partials:
        peak = level * amp
        fade = dur / ratio ** 0.3
        f = freq * ratio
        a = int(start * RATE)
        n = int((dur + 0.05) * RATE)
        for i in range(n):
            if a + i >= len(buf):
                break
            t = i / RATE
            if t < 0.008:
                g = 0.0001 * (peak / 0.0001) ** (t / 0.008)
            elif t < 0.008 + fade:
                g = peak * (0.0001 / peak) ** ((t - 0.008) / fade)
            else:
                g = 0.0
            buf[a + i] += g * _wave(kind, f * t)


def render(name):
    """The samples (floats) of one sound."""
    if name == "chime":
        buf = [0.0] * int(2.2 * RATE)
        _tone(buf, 0.0, 1318.5, 1.4, partials=BELL, level=0.5)
        _tone(buf, 0.22, 1046.5, 1.8, partials=BELL, level=0.5)
    elif name == "bell":
        buf = [0.0] * int(3.0 * RATE)
        _tone(buf, 0.0, 880, 2.8, partials=BELL, level=0.6)
    elif name == "dingdong":
        buf = [0.0] * int(2.2 * RATE)
        _tone(buf, 0.0, 784, 1.2, partials=BELL, level=0.55)
        _tone(buf, 0.45, 622.3, 1.6, partials=BELL, level=0.55)
    elif name == "beeps":
        buf = [0.0] * int(0.7 * RATE)
        for d in (0, 0.2, 0.4):
            _tone(buf, d, 1760, 0.13, kind="triangle", level=0.5)
    elif name == "alarm":
        buf = [0.0] * int(1.8 * RATE)
        for i in range(6):
            _tone(buf, i * 0.28, 660 if i % 2 else 880, 0.26, kind="square", level=0.22)
    else:
        raise KeyError(name)
    return buf


def path_for(name, folder):
    """The WAV file for a built-in sound, made if it isn't there yet. None if
    `name` isn't one of ours or the file can't be written."""
    if name not in NAMES:
        return None
    path = os.path.join(folder, f"{name}-v{VERSION}.wav")
    if os.path.exists(path):
        return path
    try:
        os.makedirs(folder, exist_ok=True)
        buf = render(name)
        peak = max(1e-9, max(abs(v) for v in buf))
        scale = 0.85 / peak * 32767                 # as loud as it safely can be
        tmp = path + ".tmp"
        with wave.open(tmp, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(b"".join(struct.pack("<h", int(v * scale)) for v in buf))
        os.replace(tmp, path)
        return path
    except OSError:
        return None
