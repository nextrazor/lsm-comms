# Пилотное и Production-развертывание LSM.Comms (Docker Compose + Caddy TLS)

**Русский** | [English](DEPLOY_VDS.en.md)

Этот документ описывает развертывание **LSM.Comms** на Linux-сервере с Docker и внешним reverse proxy (Caddy). Сайзинг серверов, матрица фаервола и план горизонтального масштабирования описаны в [docs/PRODUCTION_INFRA_REQUEST.md](PRODUCTION_INFRA_REQUEST.md).

## 1. Подготовка DNS и портов

Создайте 2 A-записи на IP сервера (например):

- `comms.<your-domain>` — Web-клиент, REST API, Socket.IO, PWA
- `rtc.<your-domain>` — LiveKit SFU WebSocket (`wss://rtc.<your-domain>`)

Откройте в фаерволе:

- `80/tcp`, `443/tcp+udp` — Caddy (TLS + HTTP/3)
- `7881/tcp` — WebRTC over TCP fallback
- `7882/udp` — WebRTC media UDP mux
- `3478/udp` — LiveKit STUN/TURN UDP

## 2. Подготовка секретов и конфигов на сервере

```bash
# 1. Создать .env с уникальными production-секретами
cp .env.example .env
# Задайте случайные значения для:
#   JWT_SECRET, EXCHANGE_ENCRYPTION_KEY, POSTGRES_PASSWORD,
#   S3_ACCESS_KEY, S3_SECRET_KEY, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
#   WEB_URL=https://comms.<your-domain>
#   API_PUBLIC_URL=https://comms.<your-domain>
#   LIVEKIT_PUBLIC_URL=wss://rtc.<your-domain>

# 2. Создать production-конфиги LiveKit и SeaweedFS из шаблонов
cp infra/livekit/livekit.prod.yaml.example infra/livekit/livekit.prod.yaml
cp infra/livekit/egress.prod.yaml.example infra/livekit/egress.prod.yaml
cp infra/seaweedfs/s3.config.json infra/seaweedfs/s3.prod.config.json
# Обновите ключи и домен в этих файлах в соответствии с .env
```

> **Безопасность:** `NODE_ENV=production` в `apps/api/src/env.ts` принудительно запрещает запуск с dev-секретами по умолчанию.

## 3. Сборка, миграция БД и запуск

```bash
# Запуск базового пилотного стека (без тяжелого видеокодирования Egress):
docker compose -f docker-compose.prod.yml up -d --build

# Применение схемы БД (одноразово при деплое / обновлении):
docker compose -f docker-compose.prod.yml exec api pnpm --filter @lsm/api db:push

# Опционально: включить серверную запись (рекомендуется на пилоте разрешать audio_only в Админ-панели):
docker compose -f docker-compose.prod.yml --profile recording up -d
```

## 4. Настройка Caddy

Добавьте блоки из [`infra/caddy/Caddyfile.example`](../infra/caddy/Caddyfile.example) в `Caddyfile` на сервере (подставив свои поддомены) и перезагрузите Caddy (`caddy reload`).

## 5. Первичная настройка после запуска

1. Откройте `https://comms.<your-domain>` и зарегистрируйте первого пользователя — он автоматически получит роль `admin`.
2. Перейдите в **Админ-панель → Квоты и политики**:
   - Для пилота на сервере с ограниченным диском/RAM задайте глобальную квоту (например `10–15 ГБ`) и при необходимости отключите видеозапись (`audio_video`), оставив легкую аудиозапись (`audio_only`).
3. Проверьте `https://comms.<your-domain>/api/v1/push/vapid-public-key` (PWA Web Push заработает автоматически по HTTPS).

## 6. Сборка и публикация релизов Desktop и Android (Self-Hosted Release Hub)

Платформа включает встроенный Release Hub для распространения обновлений с проверкой `SHA-256` без зависимости от внешних сторов:

- **Windows Desktop (`desktop_win_x64` NSIS и `desktop_win_portable`):** при включённом автодеплое сервер автоматически собирает (через `Dockerfile.desktop-builder` на базе Wine) и публикует актуальные `.exe`-инсталляторы в Release Hub.
- **macOS Desktop (`.dmg`) и Android (`.apk`):** собираются локально на профильных ОС и публикуются администратором через **Админ-панель → Обновления клиентов** или CLI `pnpm release:publish`.

```bash
# 1. Поднять версию в манифестах Desktop и Android
pnpm release:bump 0.2.0

# 2. Собрать Desktop-дистрибутивы (macOS arm64 DMG / Windows x64 NSIS & Portable)
npm --prefix apps/desktop run pack:mac
npm --prefix apps/desktop run pack:win

# 3. Собрать подписанный Android APK (стабильный pilot keystore создаётся в ~/.lsm-comms/)
npm --prefix apps/mobile run build:android

# 4. Опубликовать релизы на сервер LSM.Comms (или загрузить через Админ-панель → Обновления клиентов)
pnpm release:publish
```

## 7. Автодеплой при пуше в `main` (systemd-поллер без GitHub Actions)

Для автоматического обновления сборки на сервере при каждом пуше в `main` используется локальный `systemd`-таймер на VDS (`infra/deploy/`), опрашивающий репозиторий каждые 60 секунд через **read-only GitHub Deploy Key** — без GitHub Actions и без открытия входящих вебхуков.

1. **Подготовьте каталоги и read-only Deploy Key на сервере:**

   ```bash
   sudo mkdir -p /var/lib/lsm-comms-autodeploy/{bin,ssh,state,repo,docker}
   sudo chown -R <deploy-user>:<deploy-user> /var/lib/lsm-comms-autodeploy
   chmod 700 /var/lib/lsm-comms-autodeploy/ssh

   ssh-keygen -t ed25519 -N "" -C "lsm-comms-vds-autodeploy" -f /var/lib/lsm-comms-autodeploy/ssh/id_ed25519
   ssh-keyscan -t ed25519 github.com > /var/lib/lsm-comms-autodeploy/ssh/known_hosts
   ```

   Добавьте содержимое `/var/lib/lsm-comms-autodeploy/ssh/id_ed25519.pub` в **Settings → Deploy keys** репозитория без права записи (`read-only`).

2. **Настройте конфиг и скрипты:**

   ```bash
   cp infra/deploy/autodeploy.env.example /var/lib/lsm-comms-autodeploy/config.env
   chmod 600 /var/lib/lsm-comms-autodeploy/config.env
   # Заполните REPO_URL=git@github.com:<org>/<repo>.git и HEALTHCHECK_URL=https://comms.<your-domain>/api/v1/auth/providers

   install -m 755 infra/deploy/autodeploy.sh infra/deploy/deploy-local.sh infra/deploy/build-publish-clients.sh infra/deploy/check-active-calls.sh /var/lib/lsm-comms-autodeploy/bin/
   install -m 644 infra/deploy/rsync-exclude /var/lib/lsm-comms-autodeploy/bin/
   ```

3. **Установите `systemd`-юниты:**
   Скопируйте шаблоны из `infra/deploy/systemd/` в `/etc/systemd/system/` (подставив `<deploy-user>`), затем включите таймер:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now lsm-comms-autodeploy.timer
   ```

4. **Ручной запуск и проверка логов:**

   ```bash
   # Запустить внеплановую проверку/деплой вручную:
   sudo systemctl start lsm-comms-autodeploy.service

   # Посмотреть статус таймера и логи:
   systemctl list-timers lsm-comms-autodeploy.timer --no-pager
   journalctl -u lsm-comms-autodeploy.service -n 100 --no-pager
   ```

При обновлении `autodeploy.sh` переносит изменения в `/opt/lsm-comms`, сохраняя `.env`, `docker-compose.override.yml` и production-конфиги (`infra/deploy/rsync-exclude`), а `deploy-local.sh` пересобирает и перезапускает только `api` (после `db:push` и проверки `/health` + `APP_REVISION`), `web` (`--force-recreate`) и `ai-agent`, не затрагивая `postgres`, `redis`, `seaweedfs`, `livekit` и `livekit-egress`.

### Защита идущих созвонов при обновлении (Call-Safe Deploy)

Чтобы деплой никогда не прерывал идущие встречи, звонки, серверные записи и сессии ИИ-агента «Плюшкин», в контуре обновления действует двухступенчатый барьер (`infra/deploy/check-active-calls.sh` + внутренний loopback-эндпоинт API `GET /internal/deploy-readiness`):

1. **До сборки (Gate 1):** `autodeploy.sh` (и `deploy-local.sh`) проверяет активные комнаты LiveKit (`numParticipants > 0` или `activeRecording`), активные записи Egress (`starting`/`active`), свежие дозвоны (`ringing`), залы ожидания (`waiting`), активные сессии Плюшкина и in-memory присутствие в звонках. Если есть хотя бы один активный созвон (или LiveKit временно недоступен — режим fail-safe), сборка `docker compose build` и перезапуск **не запускаются**, коммит **не помечается как `failed`**, а сохраняется в `/var/lib/lsm-comms-autodeploy/state/deferred_deploy.json`. Таймер `lsm-comms-autodeploy.timer` повторно проверяет готовность каждые 60 секунд и автоматически выполняет обновление сразу после завершения всех встреч.
2. **Перед заменой контейнеров (Gate 2):** если новая встреча началась, пока собирались Docker-образы, `deploy-local.sh` останавливается до `db:push` и перезапуска `api`/`web`/`ai-agent`, ждёт завершения (опрос каждые `DEPLOY_WAIT_POLL_SEC=15` с до `DEPLOY_POST_BUILD_WAIT_MAX_SEC=600` с) либо выходит с кодом `75` (отложено) с кэшированием уже собранного коммита, а при освобождении дополнительно подтверждает «окно тишины» (`DEPLOY_QUIET_CONFIRM_SEC=5` с), чтобы не разорвать момент переподключения.
3. **Аварийный обход:** для экстренного ручного деплоя во время активных созвонов передайте `--force-during-calls` в `autodeploy.sh` / `deploy-local.sh` (или задайте `FORCE_DEPLOY_DURING_CALLS=true`). Проверить текущую готовность вручную можно командой `docker exec lsm-prod-api wget -qO- http://127.0.0.1:4000/internal/deploy-readiness` или через админский эндпоинт `GET /api/v1/admin/deploy-readiness`.

После успешного rollout-а серверных контейнеров `deploy-local.sh` вызывает `infra/deploy/build-publish-clients.sh`:

- При изменении исходников Desktop (`packages/shared`, `apps/desktop`, `Dockerfile.desktop-builder` или URL сервера) или отсутствии активных релизов в `/api/v1/updates/latest?channel=stable` воркер автоматически собирает Windows-инсталляторы (`desktop_win_x64` и `desktop_win_portable`) с предзаданным адресом сервера и номером сборки и публикует их в Release Hub через внутреннюю Docker-сеть (`http://api:4000`).
- Сбой клиентской сборки логируется как `WARNING` и не влияет на уже развёрнутые серверные сервисы (`api`, `web`, `ai-agent`).
- Для отключения автосборки Windows-релизов задайте `AUTO_BUILD_CLIENT_RELEASES=false` в `/opt/lsm-comms/.env` или `/var/lib/lsm-comms-autodeploy/config.env` (принудительная пересборка без изменений — `FORCE_CLIENT_BUILD=true`).
- Релизы macOS (`.dmg`) и Android (`.apk`) публикуются администратором отдельно через **Админ-панель → Обновления клиентов** или `pnpm release:publish`.
