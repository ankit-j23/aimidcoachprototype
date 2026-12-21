"""Voice microservice: speech-to-text (faster-whisper) + text-to-speech (edge-tts).

Only the Node backend talks to this service; it binds to localhost.
"""
import os
import re
import tempfile
import time

import edge_tts
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

VOICE_SECRET = os.getenv("VOICE_SECRET", "")  # if set, callers must send it as x-voice-secret
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")      # tiny/base/small/medium/large-v3-turbo
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "auto")     # auto/cpu/cuda
WHISPER_COMPUTE = os.getenv("WHISPER_COMPUTE", "int8")   # int8 on CPU, float16 on GPU

# Nudges Whisper to write Hindi in Roman script and to expect code-mixed speech.
HINGLISH_PROMPT = (
    "Hinglish conversation. Haan, main thoda stressed hoon about my job, "
    "mujhe samajh nahi aa raha ki kya karoon. Okay, let's talk."
)

ALLOWED_VOICES = {
    "en-IN-NeerjaNeural",    # female, Indian English
    "en-IN-PrabhatNeural",   # male, Indian English
    "hi-IN-SwaraNeural",
    "hi-IN-MadhurNeural",
}

models = {}


def require_secret(x_voice_secret: str = Header(default="")):
    if VOICE_SECRET and x_voice_secret != VOICE_SECRET:
        raise HTTPException(401, "Unauthorized")


def get_whisper():
    """Loaded on first use: Whisper is only a fallback now (Groq/Gemini do STT), so don't pay for it at startup."""
    if "whisper" not in models:
        try:
            from faster_whisper import WhisperModel  # optional: not installed in the slim deploy
        except ImportError:
            raise HTTPException(501, "Local Whisper is not installed on this deployment")
        t = time.time()
        models["whisper"] = WhisperModel(WHISPER_MODEL, device=WHISPER_DEVICE, compute_type=WHISPER_COMPUTE)
        print(f"[voice] whisper '{WHISPER_MODEL}' loaded in {time.time() - t:.1f}s")
    return models["whisper"]


app = FastAPI()


@app.get("/health")
def health():
    return {"ok": True, "whisper_loaded": "whisper" in models, "model": WHISPER_MODEL}


@app.post("/stt", dependencies=[Depends(require_secret)])
def stt(audio: UploadFile = File(...)):
    data = audio.file.read()
    if len(data) < 1000:
        return {"text": "", "language": None}
    suffix = ".webm" if "webm" in (audio.content_type or "") else ".ogg" if "ogg" in (audio.content_type or "") else ".wav"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
        f.write(data)
        path = f.name
    try:
        t = time.time()
        segments, info = get_whisper().transcribe(
            path,
            language=None,            # auto-detect; handles English and Hindi
            multilingual=True,        # per-segment language -> code-switching friendly
            task="transcribe",
            beam_size=5,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            initial_prompt=HINGLISH_PROMPT,
            condition_on_previous_text=False,
            no_speech_threshold=0.6,
        )
        text = " ".join(s.text.strip() for s in segments if s.no_speech_prob < 0.8).strip()
        print(f"[stt] {time.time() - t:.1f}s lang={info.language}({info.language_probability:.2f}) -> {text!r}")
        return {"text": text, "language": info.language}
    finally:
        try:
            os.remove(path)
        except OSError:
            pass


class TTSRequest(BaseModel):
    text: str
    voice: str = "en-IN-NeerjaNeural"
    rate: str = "+0%"
    pitch: str = "+0Hz"


_EMOJI = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F000-\U0001F2FF\U0000FE0F\U0000200D]+", flags=re.UNICODE
)


def clean_for_speech(text: str) -> str:
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = _EMOJI.sub(" ", text)
    text = re.sub(r"[*_#`>~|]+", "", text)
    text = re.sub(r"^\s*[-•]\s+", "", text, flags=re.M)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


@app.post("/tts", dependencies=[Depends(require_secret)])
async def tts(req: TTSRequest):
    if req.voice not in ALLOWED_VOICES:
        raise HTTPException(400, "Unknown voice")
    if not re.fullmatch(r"[+-]\d{1,2}%", req.rate):
        raise HTTPException(400, "Bad rate")
    if not re.fullmatch(r"[+-]\d{1,2}Hz", req.pitch):
        raise HTTPException(400, "Bad pitch")
    text = clean_for_speech(req.text)[:1500]
    if not text:
        raise HTTPException(400, "Nothing to say")
    audio = bytearray()
    try:
        async for chunk in edge_tts.Communicate(text, req.voice, rate=req.rate, pitch=req.pitch).stream():
            if chunk["type"] == "audio":
                audio.extend(chunk["data"])
    except Exception as e:  # network / service errors
        raise HTTPException(502, f"TTS failed: {e}")
    if not audio:
        raise HTTPException(502, "TTS returned no audio")
    return Response(bytes(audio), media_type="audio/mpeg")
