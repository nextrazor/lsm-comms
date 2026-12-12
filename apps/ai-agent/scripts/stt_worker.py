#!/usr/bin/env python3
"""Persistent JSONL Server STT worker (GigaAM v3/v2 ONNX int8 via onnx-asr)."""
import base64, ctypes, gc, io, json, os, select, subprocess, sys, time, wave
import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
DEFAULT_MODEL = os.environ.get("PLUSHKIN_GIGAAM_MODEL", "gigaam-v3-e2e-ctc")
FALLBACK_MODEL = "gigaam-v2-ctc"
CACHE_DIR = os.environ.get("PLUSHKIN_STT_CACHE_DIR", "")
IDLE_UNLOAD_SEC = max(1, int(os.environ.get("PLUSHKIN_STT_IDLE_UNLOAD_SEC", "300")))
STT_THREADS = int(os.environ.get("PLUSHKIN_STT_THREADS", str(min(4, max(2, (os.cpu_count() or 4) // 2)))))
CHUNK_WINDOW_SEC, SAMPLE_RATE = 24.0, 16000
WINDOW_BYTES = int(CHUNK_WINDOW_SEC * SAMPLE_RATE) * 2
OVERLAP_BYTES = SAMPLE_RATE * 2
MIN_FIRST_BYTES = int(SAMPLE_RATE * 0.2) * 2
MIN_WIN_BYTES = int(SAMPLE_RATE * 0.25) * 2
_MODEL_CACHE: dict[str, tuple[object, str]] = {}
_LAST_USED_AT: float = 0.0

def _trim_heap() -> None:
    gc.collect()
    try: ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception: pass

def _pcm16_bytes_to_float32(raw_bytes: bytes) -> np.ndarray:
    if not raw_bytes: return np.zeros(0, dtype=np.float32)
    samples = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32)
    samples *= 1.0 / 32768.0
    return samples

def _write_response(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()

def _resolve_gigaam_model_name(requested: str | None) -> str:
    raw = (requested or "").strip()
    if not raw or raw.lower() in ("whisper-1", "auto", "default", "gigaam", "gigaam-v3"):
        return DEFAULT_MODEL
    return raw if raw.lower().startswith(("gigaam-", "nemo-", "vosk-", "alphacep/", "onnx-")) else DEFAULT_MODEL

def _unload_idle_models() -> bool:
    global _LAST_USED_AT
    if _LAST_USED_AT > 0 and time.monotonic() - _LAST_USED_AT >= IDLE_UNLOAD_SEC:
        _MODEL_CACHE.clear(); _trim_heap(); _LAST_USED_AT = 0.0
        return True
    return False

def _load_onnx_asr_model(requested_model: str | None):
    global _LAST_USED_AT
    model_name = _resolve_gigaam_model_name(requested_model)
    if model_name in _MODEL_CACHE:
        _LAST_USED_AT = time.monotonic()
        return _MODEL_CACHE[model_name]
    import onnx_asr, onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads, so.inter_op_num_threads = max(1, STT_THREADS), 1
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True); os.environ.setdefault("HF_HOME", CACHE_DIR)
    if _MODEL_CACHE:
        _MODEL_CACHE.clear(); _trim_heap()
    candidates = [model_name] + ([FALLBACK_MODEL] if model_name != FALLBACK_MODEL else [])
    hub_dir = os.path.join(CACHE_DIR, "hub") if CACHE_DIR else ""
    try: has_local = bool(hub_dir and os.path.isdir(hub_dir) and any(n.startswith("models--") for n in os.listdir(hub_dir)))
    except Exception: has_local = False
    prev_off, last_err = os.environ.get("HF_HUB_OFFLINE"), None
    try:
        for offline in ((True, False) if has_local else (False,)):
            if offline: os.environ["HF_HUB_OFFLINE"] = "1"
            elif prev_off is None: os.environ.pop("HF_HUB_OFFLINE", None)
            else: os.environ["HF_HUB_OFFLINE"] = prev_off
            for cand in candidates:
                for quant in ("int8", None):
                    try:
                        kw = {"providers": ["CPUExecutionProvider"], "sess_options": so, **({"quantization": quant} if quant else {})}
                        model = onnx_asr.load_model(cand, **kw)
                    except TypeError:
                        try: model = onnx_asr.load_model(cand, quantization=quant) if quant else onnx_asr.load_model(cand)
                        except Exception as exc: last_err = exc; continue
                    except Exception as exc: last_err = exc; continue
                    _MODEL_CACHE[model_name] = (model, cand); _LAST_USED_AT = time.monotonic()
                    return model, cand
    finally:
        os.environ.pop("HF_HUB_OFFLINE", None) if prev_off is None else os.environ.__setitem__("HF_HUB_OFFLINE", prev_off)
    raise RuntimeError(f"Failed to load onnx-asr model ({model_name}): {last_err}")

def _decode_wav_fast(raw_bytes: bytes) -> np.ndarray | None:
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            if wf.getnchannels() == 1 and wf.getsampwidth() == 2 and wf.getframerate() == SAMPLE_RATE:
                return _pcm16_bytes_to_float32(wf.readframes(wf.getnframes()))
    except Exception: return None
    return None

def _decode_via_ffmpeg(input_arg: str, timeout_sec: int, raw_bytes: bytes | None = None) -> np.ndarray:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", input_arg, "-ar", str(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"]
    proc = subprocess.run(cmd, input=raw_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout_sec, check=False)
    if proc.returncode != 0: raise RuntimeError(f"ffmpeg decode failed: {proc.stderr.decode('utf-8', errors='ignore').strip() or proc.returncode}")
    return _pcm16_bytes_to_float32(proc.stdout)

def _read_exact(read_fn, n: int) -> bytes:
    chunks, rem = [], n
    while rem > 0 and (part := read_fn(rem)):
        chunks.append(part); rem -= len(part)
    return chunks[0] if len(chunks) == 1 else (b"".join(chunks) if chunks else b"")

def _transcribe_pcm_stream(model, read_fn) -> str:
    parts, tail, min_b = [], b"", MIN_FIRST_BYTES
    while True:
        need = WINDOW_BYTES - len(tail)
        fresh = _read_exact(read_fn, need)
        buf = tail + fresh
        if len(buf) >= min_b:
            pcm = _pcm16_bytes_to_float32(buf[: len(buf) - (len(buf) % 2)])
            if float(np.sqrt(np.mean(np.square(pcm)))) >= 0.0015 and (out := model.recognize(pcm, sample_rate=SAMPLE_RATE)) and str(out).strip():
                parts.append(str(out).strip())
        if len(fresh) < need: break
        tail, min_b = buf[-OVERLAP_BYTES:], MIN_WIN_BYTES
    return " ".join(parts).strip()

def _transcribe_file_streaming(model, file_path: str) -> str:
    if file_path.lower().endswith(".wav"):
        try:
            with wave.open(file_path, "rb") as wf:
                if wf.getnchannels() == 1 and wf.getsampwidth() == 2 and wf.getframerate() == SAMPLE_RATE:
                    return _transcribe_pcm_stream(model, lambda nb: wf.readframes(nb // 2))
        except Exception: pass
    proc = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", file_path, "-ar", str(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        text = _transcribe_pcm_stream(model, proc.stdout.read)
        proc.stdout.close(); err = proc.stderr.read().decode("utf-8", errors="ignore").strip(); proc.stderr.close()
        if (rc := proc.wait(timeout=30)) != 0: raise RuntimeError(f"ffmpeg decode failed: {err or rc}")
        return text
    finally:
        if proc.poll() is None: proc.kill(); proc.wait(timeout=5)

def _recognize_pcm(model, pcm: np.ndarray) -> str:
    if pcm.size < int(SAMPLE_RATE * 0.2) or float(np.sqrt(np.mean(np.square(pcm)))) < 0.0015: return ""
    max_s = int(CHUNK_WINDOW_SEC * SAMPLE_RATE)
    if pcm.size <= max_s:
        out = model.recognize(pcm, sample_rate=SAMPLE_RATE)
        return str(out).strip() if out else ""
    parts, step, off = [], int((CHUNK_WINDOW_SEC - 1.0) * SAMPLE_RATE), 0
    while off < pcm.size and (win := pcm[off : off + max_s]).size >= int(SAMPLE_RATE * 0.25):
        if float(np.sqrt(np.mean(np.square(win)))) >= 0.0015 and (out := model.recognize(win, sample_rate=SAMPLE_RATE)) and str(out).strip():
            parts.append(str(out).strip())
        off += step
    return " ".join(parts).strip()

def _handle_request(req: dict) -> dict:
    global _LAST_USED_AT
    req_id, action, model_req, started = req.get("id", ""), req.get("action", "transcribe"), req.get("model"), time.perf_counter()
    ms = lambda: int((time.perf_counter() - started) * 1000)
    try:
        if action == "health":
            model, used = _load_onnx_asr_model(model_req)
            model.recognize(np.zeros(int(SAMPLE_RATE * 0.5), dtype=np.float32), sample_rate=SAMPLE_RATE)
            _LAST_USED_AT = time.monotonic()
            return {"id": req_id, "ok": True, "engine": "gigaam_onnx", "model": used, "threads": STT_THREADS, "latencyMs": ms()}
        if action == "transcribe":
            b64 = req.get("audioBase64") or ""
            if not b64: return {"id": req_id, "ok": False, "error": "Empty audioBase64"}
            raw = base64.b64decode(b64)
            pcm = _decode_wav_fast(raw)
            if pcm is None: pcm = _decode_via_ffmpeg("pipe:0", 30, raw)
            model, used = _load_onnx_asr_model(model_req)
            text = _recognize_pcm(model, pcm)
        elif action == "transcribe_file":
            fp = req.get("filePath") or ""
            if not fp or not os.path.exists(fp): return {"id": req_id, "ok": False, "error": "Audio file not found"}
            model, used = _load_onnx_asr_model(model_req)
            text = _transcribe_file_streaming(model, fp)
        else:
            return {"id": req_id, "ok": False, "error": f"Unknown action: {action}"}
        _LAST_USED_AT = time.monotonic()
        return {"id": req_id, "ok": True, "engine": "gigaam_onnx", "model": used, "text": text, "latencyMs": ms()}
    except Exception as exc:
        return {"id": req_id, "ok": False, "engine": "gigaam_onnx", "latencyMs": ms(), "error": str(exc)}

def _process_line(raw_line: bytes) -> None:
    if not (line := raw_line.decode("utf-8", errors="replace").strip()): return
    try: _write_response(_handle_request(json.loads(line)))
    except json.JSONDecodeError as exc: _write_response({"id": "", "ok": False, "error": f"Invalid JSON: {exc}"})

def main() -> None:
    global _LAST_USED_AT
    _LAST_USED_AT = time.monotonic()
    stdin_fd, buf, eof = sys.stdin.fileno(), bytearray(), False
    sel_timeout = min(30.0, max(0.2, IDLE_UNLOAD_SEC / 2.0))
    while True:
        while (nl := buf.find(b"\n")) != -1:
            raw_line = bytes(buf[:nl]); del buf[: nl + 1]; _process_line(raw_line)
        if eof:
            if buf: _process_line(bytes(buf))
            break
        try: ready, _, _ = select.select([stdin_fd], [], [], sel_timeout)
        except InterruptedError: continue
        except (OSError, ValueError): break
        if not ready:
            if _unload_idle_models(): break
            continue
        try: chunk = os.read(stdin_fd, 65536)
        except InterruptedError: continue
        except OSError: break
        if not chunk: eof = True
        else: buf.extend(chunk)

if __name__ == "__main__":
    main()