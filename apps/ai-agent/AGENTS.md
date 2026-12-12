# AGENTS.md — `apps/ai-agent`

ИИ-агент Плюшкин: Fastify + Node worker pool (`src/index.ts`, `src/pool-supervisor.ts`, `src/worker.ts`, `src/session-manager.ts`) + Python JSONL stdio-воркеры (`scripts/stt_worker.py`, `scripts/tts_worker.py`, клиент `src/lib/jsonl-worker.ts`).

## Команды проверки

- `pnpm --filter @lsm/ai-agent typecheck`, `pnpm --filter @lsm/ai-agent build`.
- Python lint & typecheck: `pnpm run lint:py` / `pnpm run format:py` (`ruff.toml`, py311); `pnpm exec pyright` (`pyrightconfig.json`, py311; опциональные ML-либы грузятся через `importlib.import_module`, без `# type: ignore`).
- Тесты: `pnpm run test:unit ai-agent` (`tests/agent.test.ts` + `unittest` для `scripts/test_stt_worker.py`, `scripts/test_tts_worker.py`).

## Инварианты

- **Python stdlib-тесты:** `test_stt_worker.py` и `test_tts_worker.py` обязаны проходить без опциональных `numpy`/`onnx_asr`/TTS-зависимостей.
- **Queue & barge-in (`src/priority-queue.ts`, `src/worker.ts`):** приоритеты `0` floor/lifecycle (`coalesceKey: "floor"`), `1` direct wake, `2` passive/heartbeat (`maxPendingForPriority`); при `bargeIn` синхронный `fastPathFloorBargeIn` до очереди.
- **Prefetch & LiveKit (`src/session-manager.ts`, `src/livekit-publisher.ts`):** сохранять generation guard (`gen`/`isStale()`) в `SentenceTtsPrefetcher` при `rearm()`/`cancel()`; всегда `await dropPublisher(...)` при реконнекте/остановке; на shutdown — `disposeRtcIfLoaded()`.
- **SSRF & prompt-injection (`src/tools/web.ts`, `src/tools/registry.ts`):** URL через `@lsm/shared/url-guard` (`validateOutboundUrl`/`validatePublicWebUrl`, `fetchPinnedUrlOnce`), веб-ответы в `wrapUntrustedWebContent(...)`, права по `speakerTier`.
