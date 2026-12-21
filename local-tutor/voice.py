"""One JSON string per input line. Return one base64 WAV per output line."""
import base64
import io
import json
import sys
import wave

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro


options = ort.SessionOptions()
options.intra_op_num_threads = 3
engine = Kokoro.from_session(
    ort.InferenceSession("kokoro-v1.0.int8.onnx", options, providers=["CPUExecutionProvider"]),
    "voices-v1.0.bin",
)

for line in sys.stdin.buffer:
    try:
        samples, rate = engine.create(json.loads(line), voice="af_heart", speed=1.0, lang="en-us")
        if not 0 < samples.size <= rate * 45 or not np.isfinite(samples).all():
            raise ValueError("Invalid speech")
        output = io.BytesIO()
        with wave.open(output, "wb") as wav:
            wav.setparams((1, 2, int(rate), 0, "NONE", ""))
            wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
        print(base64.b64encode(output.getvalue()).decode("ascii"), flush=True)
    except Exception:
        print("error", flush=True)

