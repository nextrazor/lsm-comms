#!/usr/bin/env python3
"""Unit & JSONL stdio protocol tests for tts_worker.py."""

import asyncio
import base64
import importlib.util
import json
import os
import subprocess
import sys
import types
import unittest
from unittest.mock import patch

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
WORKER_PATH = os.path.join(SCRIPT_DIR, "tts_worker.py")


class TestTtsWorker(unittest.TestCase):
    w: types.ModuleType

    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("tts_worker_under_test", WORKER_PATH)
        assert spec is not None and spec.loader is not None
        cls.w = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.w)

    def test_voice_resolution_and_rate_helpers(self) -> None:
        self.assertEqual(self.w._normalize_teratts_voice("ru_m1"), "ru_m1")
        self.assertEqual(self.w._normalize_teratts_voice("irina"), "ru_f1")
        self.assertEqual(self.w._normalize_teratts_voice("unknown"), "ru_m5")

        self.assertEqual(self.w._normalize_silero_voice("aidar"), "aidar")
        self.assertEqual(self.w._normalize_silero_voice("ru_f1"), "xenia")
        self.assertEqual(self.w._normalize_silero_voice(None), "eugene")

        self.assertEqual(self.w._clamp_speed("bad"), 1.0)
        self.assertEqual(self.w._clamp_speed(5.0), 2.0)
        self.assertEqual(self.w._clamp_speed(0.1), 0.5)
        self.assertEqual(self.w._format_edge_rate(1.25), "+25%")
        self.assertEqual(self.w._format_edge_rate(0.8), "-20%")
        self.assertEqual(
            self.w._prepare_teratts_text("Привет — 100% <test>"),
            "<ru>Привет, 100 процентов test</ru>",
        )

    def test_handle_request_validation_and_mocked_engines(self) -> None:
        run = asyncio.run
        empty = run(self.w._handle_request({"id": "e1", "engine": "teratts_v2", "text": "   "}))
        self.assertEqual((empty["ok"], empty["error"]), (False, "empty text"))

        bad_eng = run(self.w._handle_request({"id": "u1", "engine": "nope", "text": "Привет"}))
        self.assertFalse(bad_eng["ok"])
        self.assertIn("unsupported engine", bad_eng["error"])

        no_piper = run(
            self.w._handle_request(
                {
                    "id": "p0",
                    "engine": "piper",
                    "text": "Привет",
                    "modelPath": "/tmp/no-such-model.onnx",
                }
            )
        )
        self.assertFalse(no_piper["ok"])

        wav_b64 = base64.b64encode(b"RIFF" + b"\x00" * 120).decode("ascii")
        with patch.object(self.w, "_synth_teratts", return_value=(wav_b64, "audio/wav", "ru_f1")):
            r1 = run(
                self.w._handle_request(
                    {
                        "id": "t1",
                        "engine": "teratts_v2",
                        "text": "Привет",
                        "voice": "irina",
                        "preferredFormat": "wav",
                    }
                )
            )
            self.assertEqual(
                (r1["ok"], r1["engine"], r1["voice"], r1["audioMimeType"]),
                (True, "teratts_v2", "ru_f1", "audio/wav"),
            )

        with patch.object(self.w, "_synth_silero", return_value=(wav_b64, "audio/mpeg", "xenia")):
            r2 = run(
                self.w._handle_request(
                    {"id": "s1", "engine": "silero_v5", "text": "Привет", "voice": "ru_f1"}
                )
            )
            self.assertEqual((r2["ok"], r2["engine"], r2["voice"]), (True, "silero_v5", "xenia"))

        async def fake_edge(
            text: str, voice: str, speed: float, timeout_sec: float = 12.0
        ) -> tuple[str, str]:
            return ("bXAz", "audio/mpeg")

        with patch.object(self.w, "_synth_edge_neural", side_effect=fake_edge):
            r3 = run(
                self.w._handle_request({"id": "g1", "engine": "edge_neural", "text": "Привет"})
            )
            self.assertEqual(
                (r3["ok"], r3["voice"], r3["audioMimeType"]),
                (True, "ru-RU-DmitryNeural", "audio/mpeg"),
            )

    def test_jsonl_stdio_subprocess_errors_and_clean_exit(self) -> None:
        proc = subprocess.Popen(
            [sys.executable, "-u", WORKER_PATH],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env={**os.environ, "PYTHONUNBUFFERED": "1"},
        )
        try:
            reqs = [
                {"id": "j1", "engine": "teratts_v2", "text": ""},
                {"id": "j2", "engine": "unknown_tts", "text": "Тест"},
                {
                    "id": "j3",
                    "engine": "piper",
                    "text": "Тест",
                    "modelPath": "/tmp/missing-piper.onnx",
                },
            ]
            out, _ = proc.communicate(
                "\n".join(json.dumps(r) for r in reqs).encode("utf-8") + b"\n", timeout=5.0
            )
            self.assertEqual(proc.returncode, 0)
            lines = [json.loads(line) for line in out.decode("utf-8").splitlines() if line.strip()]
            self.assertEqual([r["id"] for r in lines], ["j1", "j2", "j3"])
            self.assertTrue(all(not r["ok"] for r in lines))
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=2.0)

    def test_lazy_piper_clear_and_idle_exit(self) -> None:
        self.w._PIPER_VOICES["dummy.onnx"] = object()
        self.w._unload_heavy("all")
        self.assertEqual(len(self.w._PIPER_VOICES), 0)
        self.assertEqual(self.w.IDLE_UNLOAD_SEC, 300)

        proc = subprocess.Popen(
            [sys.executable, "-u", WORKER_PATH],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env={
                **os.environ,
                "PYTHONUNBUFFERED": "1",
                "PLUSHKIN_TTS_IDLE_UNLOAD_SEC": "1",
                "PLUSHKIN_PIPER_MODEL": "/tmp/missing-lazy-piper.onnx",
            },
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
