# AGENTS.md — `apps/desktop`

Electron-клиент (macOS arm64 / Windows x64 + автообновление).

## Архитектура и сборка

- **Слои:** main (`src/main.ts`, `src/config.ts`, `src/updater.ts`), preload (`src/preload.ts` -> `window.lsmDesktop`, `src/dialog-preload.ts` -> `lsmConnect`/`lsmUpdater`/`lsmScreenPicker` на `file:`), диалоги (`src/ui/`).
- **Проверки:** `pnpm --filter @lsm/desktop typecheck`, `pnpm --filter @lsm/desktop build` (`scripts/build-main.mjs` -> `dist-electron/*.cjs` + `ui/`), `pnpm run test:unit desktop` (`tests/updater.test.ts`).
- **Релизы:** `pack:mac` (`pnpm run build:desktop:mac`), `pack:win` (`pnpm run build:desktop:win`) + `scripts/copy-releases.mjs`.
- **CI без Electron binary:** `.github/workflows/ci.yml` задаёт `ELECTRON_SKIP_BINARY_DOWNLOAD=1`; `typecheck`, `build` и тесты (мокают `electron` через `Module._load`) не должны требовать бинарник.

## Инварианты

- **IPC narrowing:** в `src/main.ts` (`ipcMain.on`/`handle`) все payload-ы сужать от `unknown`; в `src/preload.ts` подписки вести через `onChannel(..., guard)`.
- **Auto-updater:** изменения `src/updater.ts` (платформы, `verifyFileSha256`) покрывать в `tests/updater.test.ts`.
- **SSOT:** `normalizeServerUrl` и `LsmDesktopInfo` — из `@lsm/shared/client`; импорты из `apps/api`/`apps/ai-agent` запрещены.
