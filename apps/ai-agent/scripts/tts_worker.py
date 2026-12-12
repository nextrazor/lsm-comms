#!/usr/bin/env python3
"""Persistent JSONL TTS worker: teratts_v2, silero_v5, piper, edge_neural."""

from __future__ import annotations

import asyncio
import base64
import ctypes
import gc
import importlib
import inspect
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import wave
from collections.abc import Mapping
from pathlib import Path
from typing import Protocol, cast


class _TerattsModule(Protocol):
    def load_model(self, release: Path, **kwargs: object) -> object: ...
    def generate_speech(
        self,
        model: object,
        text: str,
        *,
        voice: str,
        duration_scale: float,
    ) -> object: ...


class _AudioTensor(Protocol):
    def cpu(self) -> _AudioTensor: ...
    def numpy(self) -> object: ...


class _SileroModel(Protocol):
    def to(self, device: object) -> object: ...
    def apply_tts(self, **kwargs: object) -> _AudioTensor: ...


os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
TTS_THREADS = int(
    os.environ.get("PLUSHKIN_TTS_THREADS", str(min(4, max(2, (os.cpu_count() or 4) // 2))))
)
TTS_MODELS_DIR = Path(os.environ.get("PLUSHKIN_TTS_MODELS_DIR", "/opt/tts-models"))
TERATTS_DIR_ENV = os.environ.get("PLUSHKIN_TERATTS_DIR", "").strip()
TERATTS_RUACCENT_MODE = (
    os.environ.get("PLUSHKIN_TERATTS_RUACCENT_MODE", "dictionary").strip() or "dictionary"
)
SILERO_MODEL_ENV = os.environ.get("PLUSHKIN_SILERO_MODEL", "").strip()
IDLE_UNLOAD_SEC = max(1, int(os.environ.get("PLUSHKIN_TTS_IDLE_UNLOAD_SEC", "300")))
TERATTS_VOICES, SILERO_VOICES = (
    ("ru_m5", "ru_m1", "ru_f1", "ru_f2"),
    ("eugene", "aidar", "xenia", "baya", "kseniya"),
)
SILERO_V5_URL = "https://models.silero.ai/models/tts/ru/v5_ru.pt"

_PIPER_VOICES: dict[str, object] = {}
_teratts_module: _TerattsModule | None = None
_teratts_loaded: object | None = None
_silero_model: _SileroModel | None = None
_last_used_at: float = 0.0
_synth_lock: asyncio.Lock | None = None


def _get_lock() -> asyncio.Lock:
    global _synth_lock
    if _synth_lock is None:
        _synth_lock = asyncio.Lock()
    return _synth_lock


def _trim_heap() -> None:
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass


def _write_response(payload: Mapping[str, object]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _clamp_speed(speed: object) -> float:
    if isinstance(speed, bool) or not isinstance(speed, (int, float, str)):
        return 1.0
    try:
        return max(0.5, min(2.0, float(speed)))
    except ValueError:
        return 1.0


def _clamp_timeout(timeout_sec: object) -> float:
    if isinstance(timeout_sec, bool) or not isinstance(timeout_sec, (int, float, str)):
        return 12.0
    try:
        return max(1.5, min(20.0, float(timeout_sec)))
    except ValueError:
        return 12.0


def _unload_heavy(target: str = "all") -> None:
    global _silero_model, _teratts_loaded
    changed = False
    if target in ("silero", "both", "all") and _silero_model is not None:
        _silero_model = None
        changed = True
    if target in ("teratts", "both", "all") and _teratts_loaded is not None:
        _teratts_loaded = None
        clear_cache = getattr(_teratts_module, "clear_session_cache", None)
        if callable(clear_cache):
            try:
                clear_cache()
            except Exception:
                pass
        changed = True
    if target in ("piper", "both", "all") and _PIPER_VOICES:
        _PIPER_VOICES.clear()
        changed = True
    if changed:
        _trim_heap()


def _is_writable_dir(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except Exception:
        return False


def _pcm_float_to_audio_bytes(
    waveform: object,
    sample_rate: int,
    speed: float = 1.0,
    apply_atempo: bool = False,
    preferred_format: str = "mp3",
) -> tuple[str, str]:
    np = importlib.import_module("numpy")

    arr = np.asarray(waveform, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        raise RuntimeError("TTS engine returned empty audio waveform")
    raw_pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    want_wav, needs_atempo, ffmpeg_bin = (
        preferred_format == "wav",
        apply_atempo and abs(speed - 1.0) > 0.03,
        shutil.which("ffmpeg"),
    )
    if ffmpeg_bin and (not want_wav or needs_atempo):
        cmd = [
            ffmpeg_bin,
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
        ]
        if needs_atempo:
            cmd.extend(["-filter:a", f"atempo={round(_clamp_speed(speed), 3)}"])
        cmd.extend(
            ["-f", "wav", "pipe:1"]
            if want_wav
            else ["-codec:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "pipe:1"]
        )
        proc = subprocess.run(cmd, input=raw_pcm, capture_output=True, timeout=15)
        if proc.returncode == 0 and len(proc.stdout) >= 128:
            return base64.b64encode(proc.stdout).decode(
                "ascii"
            ), "audio/wav" if want_wav else "audio/mpeg"
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(raw_pcm)
    return base64.b64encode(buf.getvalue()).decode("ascii"), "audio/wav"


def _has_teratts(p: Path) -> bool:
    return (
        p.is_dir()
        and (p / "teratts.py").is_file()
        and (p / "models" / "sampler_distilled_cfg3_8step.onnx").is_file()
    )


def _resolve_teratts_release() -> Path:
    if TERATTS_DIR_ENV and _has_teratts(Path(TERATTS_DIR_ENV)):
        return Path(TERATTS_DIR_ENV)
    default_dir = TTS_MODELS_DIR / "teratts-v2"
    if _has_teratts(default_dir):
        return default_dir
    target = (
        default_dir
        if _is_writable_dir(default_dir.parent)
        else Path("/tmp/plushkin-tts-models/teratts-v2")
    )
    if _has_teratts(target):
        return target
    snapshot_download = importlib.import_module("huggingface_hub").snapshot_download

    return Path(
        snapshot_download(
            "TeraSpace/TeraTTSv2",
            local_dir=str(target),
            ignore_patterns=["models/sampler_teacher*", "examples/*", "*.mp3", "*.wav"],
        )
    )


def _normalize_voice(voice: str | None, valid: tuple[str, ...], fem: str, male: str) -> str:
    raw = (voice or "").strip().lower()
    if raw in valid:
        return raw
    return fem if any(k in raw for k in ("ru_f", "irina", "svetlana", "xenia", "female")) else male


def _normalize_teratts_voice(v: str | None) -> str:
    return _normalize_voice(v, TERATTS_VOICES, "ru_f1", "ru_m5")


def _normalize_silero_voice(v: str | None) -> str:
    return _normalize_voice(v, SILERO_VOICES, "xenia", "eugene")


def _prepare_teratts_text(text: str) -> str:
    body = re.sub(
        r"\s+",
        " ",
        re.sub(r"\s*[—–]\s*", ", ", text)
        .replace("%", " процентов")
        .replace("<", " ")
        .replace(">", " "),
    ).strip()
    return f"<ru>{body or 'Готово.'}</ru>"


def _synth_teratts(
    text: str, voice: str | None, speed: float, preferred_format: str = "mp3"
) -> tuple[str, str, str]:
    global _teratts_module, _teratts_loaded, _last_used_at
    _unload_heavy("silero")
    _unload_heavy("piper")
    if _teratts_module is None or _teratts_loaded is None:
        release = _resolve_teratts_release()
        if str(release) not in sys.path:
            sys.path.insert(0, str(release))
        if _teratts_module is None:
            _teratts_module = cast(_TerattsModule, importlib.import_module("teratts"))
        kw: dict[str, object] = {"provider": "CPUExecutionProvider", "threads": max(1, TTS_THREADS)}
        try:
            if "ruaccent_mode" in inspect.signature(_teratts_module.load_model).parameters:
                kw["ruaccent_mode"] = TERATTS_RUACCENT_MODE
        except Exception:
            pass
        _teratts_loaded = _teratts_module.load_model(release, **kw)
    used_voice, dur_scale = (
        _normalize_teratts_voice(voice),
        round(max(0.55, min(1.8, 1.0 / _clamp_speed(speed))), 3),
    )
    wf = _teratts_module.generate_speech(
        _teratts_loaded, _prepare_teratts_text(text), voice=used_voice, duration_scale=dur_scale
    )
    _last_used_at = time.monotonic()
    return (*_pcm_float_to_audio_bytes(wf, 44100, preferred_format=preferred_format), used_voice)


def _resolve_silero_model_path() -> Path:
    for p in ([Path(SILERO_MODEL_ENV)] if SILERO_MODEL_ENV else []) + [
        TTS_MODELS_DIR / "silero" / "v5_ru.pt"
    ]:
        if p.is_file() and p.stat().st_size > 10_000_000:
            return p
    default_parent = TTS_MODELS_DIR / "silero"
    target_dir = (
        default_parent
        if _is_writable_dir(default_parent)
        else Path("/tmp/plushkin-tts-models/silero")
    )
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / "v5_ru.pt"
    if not (target.is_file() and target.stat().st_size > 10_000_000):
        tmp = target.with_suffix(".pt.tmp")
        urllib.request.urlretrieve(SILERO_V5_URL, str(tmp))
        os.replace(tmp, target)
    return target


def _synth_silero(
    text: str, voice: str | None, speed: float, preferred_format: str = "mp3"
) -> tuple[str, str, str]:
    global _silero_model, _last_used_at
    _unload_heavy("teratts")
    _unload_heavy("piper")
    torch = importlib.import_module("torch")

    if _silero_model is None:
        torch.set_num_threads(max(1, TTS_THREADS))
        loaded = cast(
            _SileroModel,
            torch.package.PackageImporter(str(_resolve_silero_model_path())).load_pickle(
                "tts_models", "model"
            ),
        )
        loaded.to(torch.device("cpu"))
        _silero_model = loaded
    used_voice, safe = (
        _normalize_silero_voice(voice),
        re.sub(r"\s*[—–]\s*", ", ", text).strip() or "Готово.",
    )
    try:
        audio = _silero_model.apply_tts(
            text=safe,
            speaker=used_voice,
            sample_rate=48000,
            put_accent=True,
            put_yo=True,
            put_stress_homo=True,
            put_yo_homo=True,
        )
    except (ValueError, TypeError):
        fb = re.sub(r"[^0-9A-Za-zА-Яа-яЁё\s.,!?;:\-]+", " ", safe).strip() or "Готово."
        audio = _silero_model.apply_tts(
            text=fb, speaker=used_voice, sample_rate=48000, put_accent=True, put_yo=True
        )
    _last_used_at = time.monotonic()
    return (
        *_pcm_float_to_audio_bytes(
            audio.cpu().numpy(),
            48000,
            speed=_clamp_speed(speed),
            apply_atempo=True,
            preferred_format=preferred_format,
        ),
        used_voice,
    )


def _format_edge_rate(speed: float) -> str:
    pct = int(round((_clamp_speed(speed) - 1.0) * 100))
    return f"+{pct}%" if pct >= 0 else f"{pct}%"


async def _synth_edge_neural(
    text: str, voice: str, speed: float, timeout_sec: float = 12.0
) -> tuple[str, str]:
    edge_tts = importlib.import_module("edge_tts")

    comm = edge_tts.Communicate(
        re.sub(r"\s*[—–]\s*", " - ", text).strip() or text,
        voice or "ru-RU-DmitryNeural",
        rate=_format_edge_rate(speed),
    )
    buf = io.BytesIO()

    async def _collect() -> None:
        async for chunk in comm.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                buf.write(chunk["data"])

    await asyncio.wait_for(_collect(), timeout=_clamp_timeout(timeout_sec))
    raw = buf.getvalue()
    if len(raw) < 100:
        raise RuntimeError("edge-tts returned empty audio stream")
    return base64.b64encode(raw).decode("ascii"), "audio/mpeg"


def _load_piper_voice(model_path: str) -> object:
    if model_path in _PIPER_VOICES:
        return _PIPER_VOICES[model_path]
    if _PIPER_VOICES:
        _PIPER_VOICES.clear()
        _trim_heap()
    try:
        piper_voice_cls = importlib.import_module("piper_tts").PiperVoice
    except (ImportError, AttributeError):
        piper_voice_cls = importlib.import_module("piper").PiperVoice
    _PIPER_VOICES[model_path] = piper_voice_cls.load(model_path)
    return _PIPER_VOICES[model_path]


def _synth_piper(text: str, model_path: str, speed: float) -> tuple[str, str]:
    _unload_heavy("teratts")
    _unload_heavy("silero")
    if not model_path or not os.path.exists(model_path):
        raise FileNotFoundError(f"Piper model not found: {model_path}")
    voice, length_scale, wav_io = (
        _load_piper_voice(model_path),
        round(1.0 / _clamp_speed(speed), 3),
        io.BytesIO(),
    )
    with wave.open(wav_io, "wb") as wf:
        synthesize_wav = getattr(voice, "synthesize_wav", None)
        if callable(synthesize_wav):
            syn_cfg = None
            try:
                try:
                    synthesis_config_cls = importlib.import_module(
                        "piper_tts.config"
                    ).SynthesisConfig
                except (ImportError, AttributeError):
                    synthesis_config_cls = importlib.import_module("piper.config").SynthesisConfig
                syn_cfg = synthesis_config_cls(length_scale=length_scale)
            except Exception:
                pass
            kw: dict[str, object] = (
                {"syn_config": syn_cfg}
                if syn_cfg is not None
                and "syn_config" in inspect.signature(synthesize_wav).parameters
                else {}
            )
            synthesize_wav(text, wf, **kw)
        else:
            synthesize = getattr(voice, "synthesize", None)
            if not callable(synthesize):
                raise RuntimeError("Piper voice missing synthesize method")
            kw = (
                {"length_scale": length_scale}
                if "length_scale" in inspect.signature(synthesize).parameters
                else {}
            )
            synthesize(text, wf, **kw)
    raw = wav_io.getvalue()
    if len(raw) < 100:
        raise RuntimeError("piper returned empty WAV")
    return base64.b64encode(raw).decode("ascii"), "audio/wav"


async def _idle_unload_loop(idle_stop: asyncio.Event) -> None:
    interval = min(30.0, max(0.2, IDLE_UNLOAD_SEC / 2.0))
    while not idle_stop.is_set():
        await asyncio.sleep(interval)
        if _last_used_at > 0 and time.monotonic() - _last_used_at >= IDLE_UNLOAD_SEC:
            if not (lock := _get_lock()).locked():
                async with lock:
                    if _last_used_at > 0 and time.monotonic() - _last_used_at >= IDLE_UNLOAD_SEC:
                        _unload_heavy("all")
                        idle_stop.set()
                        return


async def _handle_request(req: Mapping[str, object]) -> dict[str, object]:
    global _last_used_at
    raw_text = req.get("text")
    raw_voice = req.get("voice")
    req_id, engine, text, speed = (
        req.get("id", ""),
        req.get("engine", ""),
        raw_text.strip() if isinstance(raw_text, str) else "",
        _clamp_speed(req.get("speed", 1.0)),
    )
    voice_opt = raw_voice if isinstance(raw_voice, str) else None
    fmt = "wav" if req.get("preferredFormat") == "wav" else "mp3"
    _last_used_at = time.monotonic()
    if not text:
        return {"id": req_id, "ok": False, "error": "empty text"}
    try:
        if engine in ("teratts_v2", "silero_v5"):
            fn = _synth_teratts if engine == "teratts_v2" else _synth_silero
            async with _get_lock():
                audio_b64, mime, used_voice = await asyncio.to_thread(
                    fn, text, voice_opt, speed, fmt
                )
        elif engine == "edge_neural":
            used_voice = voice_opt or "ru-RU-DmitryNeural"
            audio_b64, mime = await _synth_edge_neural(
                text, used_voice, speed, _clamp_timeout(req.get("timeoutSec", 12.0))
            )
        elif engine == "piper":
            raw_mp = req.get("modelPath")
            mp = raw_mp if isinstance(raw_mp, str) else ""
            used_voice = os.path.splitext(os.path.basename(mp))[0]
            async with _get_lock():
                audio_b64, mime = await asyncio.to_thread(_synth_piper, text, mp, speed)
        else:
            return {"id": req_id, "ok": False, "error": f"unsupported engine: {engine}"}
        _last_used_at = time.monotonic()
        return {
            "id": req_id,
            "ok": True,
            "engine": engine,
            "voice": used_voice,
            "audioBase64": audio_b64,
            "audioMimeType": mime,
        }
    except Exception as exc:
        return {
            "id": req_id,
            "ok": False,
            "error": (str(exc).strip() or exc.__class__.__name__)[:400],
        }


async def main() -> None:
    global _last_used_at
    _last_used_at = time.monotonic()
    loop, reader, idle_stop = asyncio.get_running_loop(), asyncio.StreamReader(), asyncio.Event()
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    idle_task = asyncio.create_task(_idle_unload_loop(idle_stop))
    stop_task = asyncio.create_task(idle_stop.wait())
    read_task = asyncio.create_task(reader.readline())
    try:
        while True:
            done, _ = await asyncio.wait(
                {read_task, stop_task}, return_when=asyncio.FIRST_COMPLETED
            )
            if read_task in done:
                line = read_task.result()
                if not line:
                    break
                if raw := line.decode("utf-8", errors="replace").strip():
                    try:
                        payload = json.loads(raw)
                    except json.JSONDecodeError:
                        payload = None
                    if isinstance(payload, dict):
                        _write_response(await _handle_request(payload))
                if idle_stop.is_set():
                    break
                read_task = asyncio.create_task(reader.readline())
            else:
                break
    finally:
        for t in (idle_task, stop_task, read_task):
            if not t.done():
                t.cancel()


if __name__ == "__main__":
    asyncio.run(main())
