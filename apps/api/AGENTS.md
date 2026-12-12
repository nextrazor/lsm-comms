# AGENTS.md — `apps/api`

Core API: Fastify (`src/index.ts`, `src/routes/*.ts`), Drizzle + PostgreSQL (`src/db/`), Socket.IO (`src/realtime/socket.ts`), сервисы (`src/services/*.ts`).

## Команды проверки

- `pnpm --filter @lsm/api typecheck`, `pnpm --filter @lsm/api build`.
- Unit-тесты: `pnpm run test:unit api` (`tests/breakouts.test.ts`, `tests/contracts.test.ts`, `tests/presence-calls.test.ts`, `tests/services.test.ts`).
- Схема БД: `pnpm run db:push` (`src/scripts/ensure-extensions.ts` + `drizzle-kit push`, `drizzle.config.ts`).

## Инварианты

- **Контракты SSOT:** Zod-схемы, DTO и Socket.IO-события брать из `@lsm/shared`; вход валидировать через `parseBody(...)` / `assertUuid(...)` (`src/lib/http.ts`).
- **Auth (`src/services/auth.ts`):** `UserTokenPayload`, `GuestTokenPayload`, `ConnectorTokenPayload` объявлять только здесь; при смене роли/блокировки вызывать `invalidateUserAuthCache(userId)`.
- **Socket.IO (`src/realtime/socket.ts`):** в `io.use` сохранять single-settlement guard (`settled` + `finish`) для однократного `next()`; в `call:join` проверять `callJoinGen`.
- **Drizzle & таймеры:** Biome `drizzle` domain (без `delete`/`update` без `where`); все `setInterval` — с `.unref?.()` и остановкой в `src/index.ts`.
- **SSRF и границы:** исходящие URL через `@lsm/shared/url-guard` (`src/services/url-guard.ts`); ноль клиентских/UI импортов (`react`, `react-native`, `electron`, `apps/web|desktop|mobile`).
