# Local video tutor

This optional service is a prototype. Its Python dependencies, AIAvatar internals,
voice quality and timing have not been verified on the target laptop. It is not
started by the Campus Connect dev server. No model files are included.

## Provisioning checklist

Use a separate, trusted Python environment and an AIAvatar checkout outside the
web root. Verify the revision, package licenses, model provenance, checksums and
permissions for the depicted person before loading anything. The checkpoint and
coords.pkl are serialized model data. Do not load untrusted copies.

- [AIAvatar source](https://github.com/shibing624/AIAvatar) and
  [requirements](https://github.com/shibing624/AIAvatar/blob/main/requirements.txt).
  The upstream baseline is Python 3.10, torch 2.5.0, torchvision 0.20.0,
  torchaudio 2.5.0 and CUDA 12.4. Resolve compatibility with NumPy 2 and
  [kokoro-onnx 0.6.1](https://pypi.org/project/kokoro-onnx/0.6.1/) before installation.
  The adapter imports aiohttp, aiortc, scipy, numpy, onnxruntime and kokoro_onnx.
  It relies on AIAvatar's internal LipReal, load_model, load_avatar and HumanPlayer
  interfaces from the [upstream entry point](https://github.com/shibing624/AIAvatar/blob/main/main.py).
- [AIAvatar assets](https://huggingface.co/shibing624/ai-avatar-wav2lip/tree/main).
  Place wav2lip.pth (215 MB) in AIAvatar/models and extract
  wav2lip_avatar_long_hair_girl.zip (153 MB) under AIAvatar/data so that
  data/wav2lip_avatar_long_hair_girl contains full_imgs, face_imgs and coords.pkl.
  This follows [config.yml](https://github.com/shibing624/AIAvatar/blob/main/config.yml).
  Use --identity for another authorized, preprocessed video folder.
- [Kokoro ONNX release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0).
  Place kokoro-v1.0.int8.onnx (88.1 MB) and voices-v1.0.bin (26.9 MB) in a separate
  Kokoro folder. Confirm the af_heart English voice is present.
- The four assets total 483 MB before extraction. Source, packages, caches,
  CUDA runtime, and installed sizes are extra. No exact Windows lock is available.
  AIAvatar labels the repository and model Apache 2.0. Verify the relationship
  to [original Wav2Lip restrictions](https://github.com/Rudrabha/Wav2Lip) and
  identity rights independently. Kokoro weights are Apache 2.0, its wrapper MIT.
  Review GPL obligations for phonemizer and eSpeak NG before distribution.

## Standalone check after approval

1. Inspect the chosen source revision for network access and implicit downloads.
   In particular check AIAvatar's constructor for hosted TTS initialization.
   The adapter never requests a hosted utterance. It uses put_audio_file and
   does not run main.py, the model downloader or the upstream web application.
   Confirm no credentials or network requests are required during a trial.
2. Once provisioned, the intended invocation from the project root is
   `python local-tutor/server.py --aiavatar "C:\path\AIAvatar" --kokoro "C:\path\Kokoro"`.
   Only use the dedicated Python environment. The service listens on 127.0.0.1:8010.
   Use --campus-port to match a different local HTTP port (default 3000).
3. Open the textbook reader on http://localhost:3000. Select **Connect local video tutor**,
   then **Read replies aloud**, or play an existing reply. Confirm the browser
   receives one video and one audio track. It sends SDP and cleaned reply text
   to the local process. No webcam or microphone track is sent to the avatar.
   The existing AI answer providers, browser dictation and fallback voices may
   still use external services. They are separate from the local media path.
4. First test media without an AI request by playing an existing reply.
   Check English lip closures for P/B/M, F/V, pauses, technical terms and dates.
   Measure cold and warm connection time, each phrase's synthesis time, first
   audible speech, video FPS, frame drops and drift for a 60-second reply.
   Use the browser's WebRTC statistics and Task Manager. Target 25 delivered FPS,
   within 80 ms of audio, and stop within 250 ms. Report measured results separately.
5. Test interrupt, immediate replay, microphone handoff, textbook change,
   study-pack switch, page exit and a missing or failed service. Check two tabs
   cannot share speech. Repeat with a ten-minute conversation and record peak
   RAM and GPU use. Test local Ollama contention separately if applicable.

The service handles one session. Only the reader initiates a connection.
Stop during speech drops the peer and abandons pending audio. Replay opens a
fresh connection. Natural completion keeps the idle feed connected until
disconnect or navigation. An inactive client expires after 45 seconds.
The reader receives the whole AI answer first. Kokoro creates phrases on CPU,
then the adapter passes 16 kHz mono speech to AIAvatar. The browser plays the
paired WebRTC tracks, never a second synthesized voice over the video.

