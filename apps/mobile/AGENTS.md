# AGENTS.md — `apps/mobile`

React Native / Expo клиент (Android APK + задел iOS).

## Workspace и команды

- Standalone npm (`!apps/mobile` в `pnpm-workspace.yaml`); установка: `npm --prefix apps/mobile ci`.
- `@lsm/shared` подключён через `file:../../packages/shared` и `metro.config.js` (`watchFolders`) — после правки shared пересобирай `pnpm --filter @lsm/shared build`.
- Typecheck: `npm --prefix apps/mobile run typecheck` (`strict`, `noUncheckedIndexedAccess` — индексацию сужай явно).
- Dead-code: `pnpm exec knip -D apps/mobile` (`apps/mobile/knip.json`).
- Unit-тесты: `pnpm run test:unit mobile` (автозапуск `apps/mobile/tests/*.test.ts`).
- Android APK: `pnpm run build:mobile:android` (`scripts/build-android-apk.mjs`).

## Платформенные правила

- **Platform files:** Android-only API (включая `PermissionsAndroid`) выносить в `*.android.ts` с fallback `*.ts` (пример: `src/mediaPermissions.android.ts` / `src/mediaPermissions.ts`; Biome `useReactNativePlatformComponents`).
- **Границы:** ноль DOM/Node/web/server импортов (`apps/web`, `apps/api`, `apps/ai-agent`, `react-dom`, `electron`).
- **SSOT, Socket.IO и тесты:** типы/пресеты брать из `@lsm/shared/client` (`src/types.ts`); все Socket.IO-подписки и `emit` вести строго через типизированный `MobileSocket` / `bindMobileSocketEvents` в `src/socket.ts`; чистую логику выносить из UI и тестировать в `apps/mobile/tests/`.
