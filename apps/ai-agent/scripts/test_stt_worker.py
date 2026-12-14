#!/usr/bin/env python3
"""Unit & stdin-pipe concurrency tests for stt_worker.py."""

import array
import base64
import importlib.util
import io
import json
import math
import os
import select
import subprocess
import sys
import tempfile
import time
import types
import unittest
import wave
from typing import Any, Protocol


class _SizedPcm(Protocol):
    @property
    def size(self) -> int: ...


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
WORKER_PATH = os.path.join(SCRIPT_DIR, "stt_worker.py")
HAS_REAL_NUMPY = importlib.util.find_spec("numpy") is not None

FAKE_NUMPY_CODE = """
import array, math
float32, int16 = "float32", "int16"
class ndarray:
    def __init__(self, data, dtype=float32): self._data, self.dtype = list(data), dtype
    @property
    def size(self): return len(self._data)
    def __len__(self): return len(self._data)
    def __getitem__(self, item):
        if isinstance(item, slice):
            return ndarray(self._data[item], self.dtype)
        return self._data[item]
    def astype(self, dtype):
        data = [float(x) for x in self._data] if dtype == float32 else self._data
        return ndarray(data, dtype)
    def __truediv__(self, other): return ndarray([x / other for x in self._data], float32)
    def __imul__(self, other): self._data = [x * other for x in self._data]; return self
    def __iter__(self): return iter(self._data)
zeros = lambda n, dtype=float32: ndarray([0.0 if dtype == float32 else 0] * int(n), dtype)
def frombuffer(buf, dtype=int16):
    arr = array.array("h"); arr.frombytes(buf); return ndarray(arr, dtype)
square = lambda arr: ndarray([x * x for x in arr], float32)
def mean(arr):
    d = list(arr)
    return (sum(d) / len(d)) if d else 0.0
sqrt = math.sqrt
"""
FAKE_ORT_CODE = (
    "class GraphOptimizationLevel:\n    ORT_ENABLE_ALL = 99\nclass SessionOptions:\n    pass\n"
)
FAKE_ONNX_ASR_CODE = """
class _FakeModel:
    def __init__(self, name): self.name = name
    def recognize(self, pcm, sample_rate=16000): return "плюшкин проверь статус"
load_model = lambda name, **kw: _FakeModel(name)
"""


def build_wav(sr: int = 16000, dur: float = 0.35, amp: int = 8000) -> bytes:
    n, buf = int(sr * dur), io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(
            b"\x00\x00" * n
            if amp == 0
            else array.array(
                "h", (int(amp * math.sin(2 * math.pi * 440 * i / sr)) for i in range(n))
            ).tobytes()
        )
    return buf.getvalue()


def read_jsonl_until(
    stdout_fd: int, raw_buf: bytearray, count: int, timeout_sec: float = 2.0
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    deadline = time.monotonic() + timeout_sec
    while len(out) < count:
        rem = deadline - time.monotonic()
        assert rem > 0, f"Timed out waiting for {count} responses (got {len(out)}): {out}"
        if not select.select([stdout_fd], [], [], rem)[0]:
            continue
        chunk = os.read(stdout_fd, 65536)
        if not chunk:
            break
        raw_buf.extend(chunk)
        while b"\n" in raw_buf:
            nl = raw_buf.find(b"\n")
            line = bytes(raw_buf[:nl]).decode("utf-8").strip()
            del raw_buf[: nl + 1]
            if line:
                out.append(json.loads(line))
    return out


class TestSttWorker(unittest.TestCase):
    _saved: dict[str, types.ModuleType | None]
    worker: types.ModuleType

    @classmethod
    def setUpClass(cls) -> None:
        cls._saved = {n: sys.modules.get(n) for n in ("numpy", "onnx_asr", "onnxruntime")}
        mocks = {
            "onnxruntime": FAKE_ORT_CODE,
            "onnx_asr": FAKE_ONNX_ASR_CODE,
            **({} if HAS_REAL_NUMPY else {"numpy": FAKE_NUMPY_CODE}),
        }
        for name, code in mocks.items():
            mod = types.ModuleType(name)
            exec(code, mod.__dict__)
            sys.modules[name] = mod
        spec = importlib.util.spec_from_file_location("stt_worker_under_test", WORKER_PATH)
        assert spec is not None and spec.loader is not None
        cls.worker = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.worker)

    @classmethod
    def tearDownClass(cls) -> None:
        for n, prev in cls._saved.items():
            sys.modules.pop(n, None) if prev is None else sys.modules.__setitem__(n, prev)

    def test_resolve_model_name(self) -> None:
        r = self.worker._resolve_gigaam_model_name
        self.assertEqual(
            [r(None), r("auto"), r("whisper-1"), r("unknown")], [self.worker.DEFAULT_MODEL] * 4
        )
        self.assertEqual(
            [r("gigaam-v2-ctc"), r("nemo-fastconformer")], ["gigaam-v2-ctc", "nemo-fastconformer"]
        )

    def test_decode_wav_fast_and_recognize_guards(self) -> None:
        pcm = self.worker._decode_wav_fast(build_wav(16000, 0.35, 6000))
        self.assertIsNotNone(pcm)
        self.assertGreaterEqual(pcm.size, int(16000 * 0.3))
        self.assertIsNone(self.worker._decode_wav_fast(build_wav(48000, 0.25, 6000)))
        self.assertIsNone(self.worker._decode_wav_fast(b"not-a-wav"))

        class FailModel:
            def recognize(self, *a: object, **kw: object) -> str:
                raise AssertionError("should not run for short/silent audio")

        self.assertEqual(
            self.worker._recognize_pcm(
                FailModel(), self.worker.np.zeros(100, dtype=self.worker.np.float32)
            ),
            "",
        )
        self.assertEqual(
            self.worker._recognize_pcm(
                FailModel(), self.worker._decode_wav_fast(build_wav(16000, 0.4, 0))
            ),
            "",
        )

        class FakeModel:
            def recognize(self, *a: object, **kw: object) -> str:
                return "  тест распознавания  "

        self.assertEqual(self.worker._recognize_pcm(FakeModel(), pcm), "тест распознавания")

    def test_handle_request_actions(self) -> None:
        h = self.worker._handle_request({"id": "h1", "action": "health"})
        self.assertEqual((h["ok"], h["id"], h["engine"]), (True, "h1", "gigaam_onnx"))
        self.assertIn(
            "Empty audioBase64",
            self.worker._handle_request({"id": "t0", "action": "transcribe", "audioBase64": ""})[
                "error"
            ],
        )
        b64 = base64.b64encode(build_wav(16000, 0.35, 9000)).decode("ascii")
        tr = self.worker._handle_request({"id": "t1", "action": "transcribe", "audioBase64": b64})
        self.assertEqual((tr["ok"], tr["text"]), (True, "плюшкин проверь статус"))
        self.assertFalse(
            self.worker._handle_request(
                {"id": "f1", "action": "transcribe_file", "filePath": "/tmp/missing-12345.wav"}
            )["ok"]
        )
        self.assertFalse(self.worker._handle_request({"id": "u1", "action": "unknown_cmd"})["ok"])

    def test_back_to_back_jsonl_on_open_stdin_pipe_has_zero_select_deadlock(self) -> None:
        with tempfile.TemporaryDirectory(prefix="lsm-stt-test-") as d:
            for fname, code in [
                ("onnx_asr.py", FAKE_ONNX_ASR_CODE),
                ("onnxruntime.py", FAKE_ORT_CODE),
                *([] if HAS_REAL_NUMPY else [("numpy.py", FAKE_NUMPY_CODE)]),
            ]:
                with open(os.path.join(d, fname), "w", encoding="utf-8") as f:
                    f.write(code)
            env = {
                **os.environ,
                "PYTHONUNBUFFERED": "1",
                "PYTHONPATH": f"{d}{os.pathsep}{os.environ.get('PYTHONPATH', '')}".strip(
                    os.pathsep
                ),
            }
            proc = subprocess.Popen(
                [sys.executable, "-u", WORKER_PATH],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
            )
            assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
            stdin, stdout, stderr = proc.stdin, proc.stdout, proc.stderr
            try:
                v_b64 = base64.b64encode(build_wav(16000, 0.35, 7500)).decode("ascii")
                s_b64 = base64.b64encode(build_wav(16000, 0.35, 0)).decode("ascii")
                reqs = [
                    {"id": "req-1", "action": "health", "model": "gigaam-v3-e2e-ctc"},
                    {"id": "req-2", "action": "transcribe", "audioBase64": v_b64},
                    {"id": "req-3", "action": "transcribe", "audioBase64": s_b64},
                    {"id": "req-4", "action": "transcribe", "audioBase64": v_b64},
                    {"id": "req-5", "action": "transcribe", "audioBase64": ""},
                    {"id": "req-6", "action": "transcribe", "audioBase64": v_b64},
                ]
                t0, buf, fd = time.monotonic(), bytearray(), stdout.fileno()
                os.write(
                    stdin.fileno(),
                    ("\n".join(json.dumps(r) for r in reqs) + "\n").encode("utf-8"),
                )
                resps = read_jsonl_until(fd, buf, len(reqs), 2.0)
                self.assertLess(time.monotonic() - t0, 2.0)
                self.assertEqual([r["id"] for r in resps], [r["id"] for r in reqs])
                self.assertTrue(resps[0]["ok"])
                self.assertEqual(
                    [resps[1]["text"], resps[2]["text"], resps[3]["text"], resps[5]["text"]],
                    [
                        "плюшкин проверь статус",
                        "",
                        "плюшкин проверь статус",
                        "плюшкин проверь статус",
                    ],
                )
                self.assertFalse(resps[4]["ok"])

                line1 = json.dumps(
                    {"id": "req-7", "action": "transcribe", "audioBase64": v_b64}
                ).encode("utf-8")
                line2 = json.dumps({"id": "req-8", "action": "health"}).encode("utf-8")
                os.write(stdin.fileno(), line1[: len(line1) // 2])
                time.sleep(0.02)
                os.write(stdin.fileno(), line1[len(line1) // 2 :] + b"\n" + line2 + b"\n")
                self.assertEqual(
                    [r["id"] for r in read_jsonl_until(fd, buf, 2, 2.0)], ["req-7", "req-8"]
                )

                stdin.close()
                self.assertEqual(proc.wait(timeout=2.0), 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=2.0)
                stdin.close()
                stdout.close()
                stderr.close()

    def test_decode_via_ffmpeg_uses_seekable_temp_file_for_raw_bytes(self) -> None:
        captured: dict[str, Any] = {}

        class _FakeProc:
            returncode = 0
            stdout = array.array("h", [1000, -1000, 2000, -2000]).tobytes()
            stderr = b""

        orig_run = self.worker.subprocess.run

        def fake_run(cmd: list[str], **kw: Any) -> _FakeProc:
            input_idx = cmd.index("-i") + 1
            captured["input_path"] = cmd[input_idx]
            captured["stdin_input"] = kw.get("input")
            captured["existed_during_run"] = os.path.exists(cmd[input_idx])
            with open(cmd[input_idx], "rb") as f:
                captured["file_bytes"] = f.read()
            return _FakeProc()

        self.worker.subprocess.run = fake_run
        try:
            pcm = self.worker._decode_via_ffmpeg("pipe:0", 30, b"fake-m4a-payload")
        finally:
            self.worker.subprocess.run = orig_run

        self.assertEqual(pcm.size, 4)
        self.assertIsNone(captured["stdin_input"])
        self.assertNotEqual(captured["input_path"], "pipe:0")
        self.assertTrue(captured["existed_during_run"])
        self.assertEqual(captured["file_bytes"], b"fake-m4a-payload")
        self.assertFalse(os.path.exists(captured["input_path"]))

    def test_streaming_transcribe_file_windows_and_idle_exit(self) -> None:
        with tempfile.TemporaryDirectory(prefix="lsm-stt-stream-") as d:
            wav_path = os.path.join(d, "long.wav")
            with open(wav_path, "wb") as f:
                f.write(build_wav(16000, 26.0, 5000))
            seen_sizes: list[int] = []

            class WindowModel:
                def recognize(self, pcm: _SizedPcm, sample_rate: int = 16000) -> str:
                    seen_sizes.append(pcm.size)
                    return f"win-{len(seen_sizes)}"

            text = self.worker._transcribe_file_streaming(WindowModel(), wav_path)
            self.assertEqual(text, "win-1 win-2")
            self.assertEqual(seen_sizes, [24 * 16000, 3 * 16000])

            exact_wav_path = os.path.join(d, "exact24s.wav")
            with open(exact_wav_path, "wb") as f:
                f.write(build_wav(16000, 24.0, 5000))
            exact_sizes: list[int] = []

            class ExactWindowModel:
                def recognize(self, pcm: _SizedPcm, sample_rate: int = 16000) -> str:
                    exact_sizes.append(pcm.size)
                    return f"exact-{len(exact_sizes)}"

            exact_text = self.worker._transcribe_file_streaming(ExactWindowModel(), exact_wav_path)
            self.assertEqual(exact_text, "exact-1")
            self.assertEqual(exact_sizes, [24 * 16000])

            for fname, code in [
                ("onnx_asr.py", FAKE_ONNX_ASR_CODE),
                ("onnxruntime.py", FAKE_ORT_CODE),
                *([] if HAS_REAL_NUMPY else [("numpy.py", FAKE_NUMPY_CODE)]),
            ]:
                with open(os.path.join(d, fname), "w", encoding="utf-8") as f:
                    f.write(code)
            env = {
                **os.environ,
                "PYTHONUNBUFFERED": "1",
                "PLUSHKIN_STT_IDLE_UNLOAD_SEC": "1",
                "PYTHONPATH": f"{d}{os.pathsep}{os.environ.get('PYTHONPATH', '')}".strip(
                    os.pathsep
                ),
            }
            proc = subprocess.Popen(
                [sys.executable, "-u", WORKER_PATH],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
            )
            assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
            stdin, stdout, stderr = proc.stdin, proc.stdout, proc.stderr
            try:
                self.assertEqual(proc.wait(timeout=3.5), 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=2.0)
                stdin.close()
                stdout.close()
                stderr.close()


if __name__ == "__main__":
    unittest.main()
