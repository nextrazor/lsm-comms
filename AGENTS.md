# AGENTS.md — LSM.Comms

FOSS-платформа: **ВКС**, **чаты** и **звонки** с единым UX и real-time ИИ-агентом.

## 1. Принципы и документация

- **FOSS-first & On-premise:** OSI-лицензии (Apache-2.0/MIT/BSD/MPL-2.0; AGPL/GPL проверять), без open-core lock-in; self-hosted стек (SFU/TURN, запись, S3, PostgreSQL, Redis, локальные LLM/STT/TTS).
- **Единый UX & AI-ready:** общие SSO, чаты встреч, звонок из чата, адресная книга; ИИ-агент — real-time участник встречи (аудио + чат + транскрибация).
- **Docs & Spec:** `docs/SPEC.md` — источник истины (обновлять до кода). Решения — `docs/adr/NNNN-short-title.md`. В `docs/research/` указывать лицензию/open-core, зрелость, покрытие `SPEC.md` и риски (NAT/TURN, push/CallKit, SFU, egress, ИИ). Язык доков — русский; код/API — английский.
- **Прототипы и безопасность:** новые связки сначала проверять на `docker-compose.yml`. Никаких секретов, `.env` и приватных доменов в git.

## 2. Карта репозитория

```text
packages/shared/          # SSOT: типы, Zod, AI Connector v1, url-guard
apps/api/                 # Fastify + Drizzle + Socket.IO   -> apps/api/AGENTS.md
apps/web/                 # Web + Mobile PWA (React/Vite)
apps/desktop/             # Electron macOS/Windows          -> apps/desktop/AGENTS.md
apps/mobile/              # Expo / RN (standalone npm)      -> apps/mobile/AGENTS.md
apps/ai-agent/            # Плюшкин (Node + Python STT/TTS) -> apps/ai-agent/AGENTS.md
apps/mock-ai-agent/       # Mock AI Connector v1
infra/ docs/ scripts/     # LiveKit/deploy, SPEC/ADR, guardrails/e2e/unit runners
.githooks/                # pre-commit (Biome/Ruff/Pyright/guardrails --staged), pre-push
.github/workflows/ci.yml  # CI pipeline
```

## 3. Детерминированные сенсоры

Конфиги: `biome.json`, `ruff.toml`, `pyrightconfig.json`, `.editorconfig`, `knip.json`, `apps/mobile/knip.json`, `scripts/guardrails.mjs`, `.githooks/`.

- `pnpm run check` — 7-workspace `tsc` (вкл. тесты и `apps/mobile`), `biome check --error-on-warnings` (format + lint + `organizeImports` + `noRestrictedImports`), Ruff + Pyright, `guardrails.mjs` (7 гейтов, вкл. `test-quality` и `ui-antipatterns`), `knip`, `test:unit`. Фиксы: `pnpm run lint:fix`, `pnpm run format:py`.
- `pnpm run test:affected` — маппинг `git diff` в нужные `test:unit` и `test:e2e:*`.
- `pnpm run ci` — build `@lsm/shared`, `check` и production `build`.

**Запрещено:** `--no-verify`; поднимать ratchet (`--allow-raise` только для человека; сжимать — `pnpm run guardrails:update`); suppressions (`biome-ignore`, `eslint-disable`, `@ts-*`, `# type: ignore`, `# pyright: ignore`, `# noqa`, `any`); искусственно сжимать строки или удалять полезные комментарии. Гейты `test-quality` и `ui-antipatterns` в `guardrails.mjs` блокируют skipped/zero-assert/existence-only/тавтологичные/copy-paste тесты, пустые `catch`/`except: pass`, тесты без импорта SUT, рост тестовых файлов сверх лимита (650 строк), вложенные `<button>` и `absolute inset-0` button-оверлеи поверх `pointer-events-none`.

## 4. Паритет клиентов

Фичи, фиксы и UX делаются **синхронно** в `apps/web`, `apps/desktop` и `apps/mobile`. Ограничения ОС фиксировать явно с ближайшим нативным эквивалентом.

## 5. Доказательства и Continuous Ratcheting

- **Evidence before confidence:** `tsc`/`build` — не доказательство. Проверяй запущенное приложение (релевантные `test:unit`/`test:e2e:*`, логи, WebRTC/API-метрики) и давай отчёт с ручным чек-листом.
- **Continuous Ratcheting:** при повторяющемся баге сначала добавляй тест, правило Biome/Ruff или проверку в `scripts/guardrails.mjs`; прозу в `AGENTS.md` — только для немашинопроверяемого.

## 6. Чек-лист ревью (Author -> Reviewer)

1. Минимальный дифф без лишних правок и AI-slop.
2. Паритет `web` / `desktop` / `mobile` (или явный лимит ОС).
3. Ноль suppressions, `any`, `--no-verify` и theatre/copy-paste/ослабленных тестов (проходит гейт `test-quality`).
4. Границы модулей и SSOT контрактов в `@lsm/shared`.
5. Соблюдён file-size ratchet (`scripts/guardrails-baseline.json`).
6. Пройдены `pnpm run check` и затронутые тесты (`pnpm run test:affected`) с runtime-доказательствами.

## 7. Инфраструктура и серверы

Сведения о серверах, доступах, продуктивном развёртывании и автодеплое хранятся локально в базе знаний **Fleet** (`/Users/romannovikov/GitHub/fleet/servers/lsm-comms.md`). IP-адреса, домены, пути к ключам и секреты в этот репозиторий не коммитятся.
