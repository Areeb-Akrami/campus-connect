"""Optional, single-user Campus Connect media service. No model provisioning."""
import argparse
import asyncio
import io
import os
from pathlib import Path
import secrets
import sys
import time
import wave

from aiohttp import web
from aiortc import RTCPeerConnection, RTCConfiguration, RTCSessionDescription, RTCIceServer
from aiortc.rtcrtpsender import RTCRtpSender
import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly
from kokoro_onnx import Kokoro


def synthesize(voice, text):
    samples, rate = voice.create(text, voice="af_heart", speed=1.0, lang="en-us")
    # AIAvatar consumes mono 16 kHz PCM in 20 ms packets. Preserve the last packet.
    samples = resample_poly(np.asarray(samples).reshape(-1), 16000, int(rate))
    return encode_audio(samples)


def encode_audio(samples):
    if not 0 < len(samples) <= 16000 * 45 or not np.isfinite(samples).all():
        raise ValueError("Invalid speech output")
    samples = np.pad(samples, (0, (-len(samples)) % 320))
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())
    return buffer.getvalue(), len(pcm) / 16000


class Session:
    def __init__(self):
        self.token = secrets.token_urlsafe(32)
        relay = os.environ.get("CAMPUS_TURN_URL")
        ice = [RTCIceServer(urls=relay, username=os.environ.get("CAMPUS_TURN_USER"),
                            credential=os.environ.get("CAMPUS_TURN_PASSWORD"))] if relay else []
        self.peer = RTCPeerConnection(configuration=RTCConfiguration(iceServers=ice))
        self.actor = None
        self.deadline = 0.0
        self.last_active = time.monotonic()


def external_speech(raw):
    with wave.open(io.BytesIO(raw), "rb") as wav:
        rate = wav.getframerate()
        if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or rate not in (16000, 22050, 24000, 48000):
            raise web.HTTPBadRequest()
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
    if not 0 < samples.size <= 45 * rate:
        raise web.HTTPBadRequest()
    samples = resample_poly(samples.astype(np.float32) / 32768, 16000, rate)
    return encode_audio(samples)


def build_app(root, model_dir, identity, port):
    checkpoint = root / "models" / "wav2lip.pth"
    avatar = root / "data" / identity
    onnx = model_dir / "kokoro-v1.0.int8.onnx"
    voices = model_dir / "voices-v1.0.bin"
    for path in (checkpoint, avatar / "coords.pkl", avatar / "full_imgs",
                 avatar / "face_imgs", onnx, voices):
        if not path.exists():
            raise FileNotFoundError(path)

    # Use the renderer only. Do not call upstream main.py or its auto-downloader.
    os.chdir(root)
    sys.path.insert(0, str(root))
    from src.lipreal import LipReal, load_model, load_avatar
    from src.webrtc import HumanPlayer

    cpu = ort.SessionOptions()
    cpu.intra_op_num_threads = 3
    voice = Kokoro.from_session(
        ort.InferenceSession(str(onnx), cpu, providers=["CPUExecutionProvider"]), str(voices)
    )
    model = load_model(str(checkpoint))
    frames = load_avatar(identity)
    current = None
    render_lock = asyncio.Lock()
    origins = {f"http://{host}:{port}" for host in ("localhost", "127.0.0.1", "[::1]")}

    @web.middleware
    async def local_only(request, handler):
        origin = request.headers.get("Origin")
        if request.host != "127.0.0.1:8010" or origin not in origins:
            raise web.HTTPForbidden()
        if request.method == "OPTIONS":
            result = web.Response(status=204)
        elif request.headers.get("X-Campus-Tutor") != "1" or request.content_type != (
            "audio/wav" if request.path == "/audio" else "application/json"
        ):
            raise web.HTTPForbidden()
        else:
            try:
                result = await handler(request)
            except web.HTTPException as exc:
                result = web.Response(status=exc.status)
        result.headers.update({
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, X-Campus-Tutor, X-Tutor-Session",
            "Cache-Control": "no-store",
            "Vary": "Origin",
        })
        return result

    app = web.Application(middlewares=[local_only], client_max_size=5 * 1024 * 1024)

    async def close(session):
        nonlocal current
        if current is not session:
            return
        current = None
        try:
            if session.actor is not None:
                session.actor.flush_talk()
        finally:
            await session.peer.close()

    async def offer(request):
        nonlocal current
        data = await request.json()
        if current is not None:
            raise web.HTTPConflict()
        session = current = Session()
        pc = session.peer

        @pc.on("connectionstatechange")
        async def state_changed():
            if pc.connectionState in ("failed", "closed"):
                await close(session)

        try:
            options = argparse.Namespace(
                avatar_id=identity, sessionid=secrets.randbelow(1000000),
                fps=50, l=10, m=8, r=10, W=450, H=450, batch_size=4,
                customvideo_config="", customopt=[], gpu_server_url="",
                # Upstream constructs a TTS object. Never queue text to it.
                tts="doubao3", REF_FILE="", REF_TEXT=None, TTS_SERVER="",
                max_session=1, port=8010,
            )
            session.actor = LipReal(options, model, frames)
            player = HumanPlayer(session.actor)
            pc.addTrack(player.audio)
            pc.addTrack(player.video)
            codecs = RTCRtpSender.getCapabilities("video").codecs
            pc.getTransceivers()[1].setCodecPreferences(
                [codec for name in ("H264", "VP8", "rtx") for codec in codecs if codec.name == name]
            )
            await pc.setRemoteDescription(RTCSessionDescription(sdp=data["sdp"], type="offer"))
            await pc.setLocalDescription(await pc.createAnswer())
            return web.json_response({"token": session.token, "sdp": pc.localDescription.sdp})
        except BaseException:
            await close(session)
            raise

    async def control(request):
        external = request.path == "/audio"
        data = {"token": request.headers.get("X-Tutor-Session")} if external else await request.json()
        session = current
        if session is None or data.get("token") != session.token or session.actor is None:
            raise web.HTTPGone()
        session.last_active = time.monotonic()
        action = request.match_info["action"]
        if action == "close":
            await close(session)
            return web.json_response({})
        if action == "status":
            return web.json_response({"speaking": bool(session.actor.is_speaking())})

        text = data.get("text")
        if not external and (not isinstance(text, str) or not text.strip() or len(text) > 400):
            raise web.HTTPBadRequest()
        async with render_lock:
            if session is not current:
                raise web.HTTPGone()
            if external:
                audio, seconds = await asyncio.to_thread(external_speech, await request.read())
            else:
                audio, seconds = await asyncio.to_thread(synthesize, voice, text)
            # Hold at most one upcoming phrase. A closed turn cannot feed its successor.
            await asyncio.sleep(max(0, session.deadline - time.monotonic() - 0.35))
            if session is not current:
                raise web.HTTPGone()
            session.actor.put_audio_file(audio)
            session.deadline = max(session.deadline, time.monotonic()) + seconds
            return web.json_response({"seconds": seconds})

    async def reap():
        while True:
            await asyncio.sleep(5)
            if current and time.monotonic() - current.last_active > 45:
                await close(current)

    async def lifetime(_app):
        task = asyncio.create_task(reap())
        yield
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        if current:
            await close(current)

    app.cleanup_ctx.append(lifetime)
    app.router.add_post("/offer", offer)
    app.router.add_post("/{action:phrase|status|close|audio}", control)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--aiavatar", required=True, type=Path)
    parser.add_argument("--kokoro", required=True, type=Path)
    parser.add_argument("--identity", default="wav2lip_avatar_long_hair_girl")
    parser.add_argument("--campus-port", type=int, default=3000)
    args = parser.parse_args()
    if not args.identity.replace("_", "").isalnum():
        parser.error("Expected an avatar directory name")
    service = build_app(args.aiavatar.resolve(), args.kokoro.resolve(), args.identity, args.campus_port)
    web.run_app(service, host="127.0.0.1", port=8010)

