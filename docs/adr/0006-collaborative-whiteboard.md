# ADR-0006: Интерактивная совместная доска для рисования (Whiteboard)

- **Статус:** Accepted
- **Дата:** 2026-12-17
- **Связанные документы:** [docs/SPEC.md](../SPEC.md) (`VCS-18`), [ADR-0001](./0001-composable-foss-architecture.md), [ADR-0004](./0004-breakout-rooms-architecture.md)

## Контекст

Согласно требованию `VCS-18` в [docs/SPEC.md](../SPEC.md), корпоративной платформе **LSM.Comms** необходима встроенная интерактивная доска для совместного рисования в стиле Miro / Excalidraw со следующими условиями:

1. **FOSS-first & On-premise:** открытая OSI-лицензия без open-core lock-in и без сетевых зависимостей от публичных CDN (шрифты, иконки и статика раздаются локально из `/excalidraw-assets/`).
2. **Единый жизненный цикл (Встречи + Раздел «Доски» + Артефакты):**
   - Несколько досок (вкладок) внутри активной встречи с созданием, переименованием, прикреплением существующей и удалением/откреплением.
   - Отдельный раздел **«Доски»** в навигации для создания самостоятельных досок вне звонков, публикации ссылки `/b/:slug` в чаты с выдачей доступа участникам диалога и запуска мгновенной/запланированной встречи сразу с предприкреплённой и открытой на сцене доской.
   - Сохранение в PostgreSQL + SeaweedFS S3 (изображения на холсте) и доступность в карточке завершённой встречи (`MeetingDetailsPane`) и по ссылке `/m/:slug` (`MeetingLinkArtifactsPage`, read-only для гостей).
3. **Совместная работа и управление:**
   - По умолчанию рисуют все участники встречи (`all_participants`, включая внешних гостей); организатор / модератор / владелец доски / `admin` может переключить режим на `moderators_only` (read-only для остальных) и включать режим **«Следовать за мной»** (Follow-me viewport sync).
   - Быстрые шаблоны в стиле Miro (стикеры, канбан-доска, ретроспектива, блок-схема, mind map), лазерная указка, экспорт PNG/SVG и «Отправить снимок в чат».
4. **Строгие границы Breakout Rooms и LiveKit Egress:**
   - Доски, созданные внутри сессионного зала (`breakoutRoomId !== null`), полностью изолированы от основного зала, от артефактов завершённой встречи и от серверной записи Egress.
   - Открытая доска в основном зале отображается в студийной серверной записи LiveKit Egress (`/egress-recorder`) в раскладке Side-by-Side (уступая приоритет активному показу экрана).
5. **Паритет клиентов (`apps/web`, `apps/desktop`, `apps/mobile`):** единый UX с поддержкой Dark (**Midnight Slate**) / Light (**Daylight**) и локали `ru-RU`.

## Рассмотренные варианты

1. **`@excalidraw/excalidraw` (`^0.18.1`, MIT) + Socket.IO LWW + PostgreSQL + SeaweedFS S3:**
   - _Плюсы:_ чистая MIT-лицензия, поддержка React 19, встроенные инструменты рисования, стрелки/фигуры/текст, лазерная указка, коллаборативные курсоры, тёмная/светлая тема, `ru-RU` локализация, нативный экспорт PNG/SVG и `EXCALIDRAW_ASSET_PATH` для 100% self-hosted шрифтов.
   - _Минусы (управляемые):_ при одновременном редактировании нужно детерминированное LWW-слияние элементов и защита от эхо-петель `onChange` (`CaptureUpdateAction.NEVER`); для React Native требуется встроенный `WebView` (`/whiteboard-embed`).
2. **`tldraw` SDK:**
   - _Отклонён:_ проприетарная/не-OSI лицензия с требованием лицензионного ключа и водяным знаком в production-сборке — нарушает принцип FOSS-first.
3. **Собственный Canvas/SVG-движок с нуля:**
   - _Отклонён:_ кратно выше объём кода и риск регрессий (текст, связывание стрелок, отмена/повтор, выделение, масштабирование, экспорт).

## Решение

### 1. Движок и self-hosted поставка (`@excalidraw/excalidraw`)

- В `apps/web` подключается `@excalidraw/excalidraw` (выделен в ленивый чанк `vendor-excalidraw`).
- Плагин сборки в `apps/web/vite.config.ts` и правила `infra/nginx/web.conf` обслуживают `/excalidraw-assets/*` напрямую из `node_modules/@excalidraw/excalidraw/dist/prod/` (в dev и prod-сборке); на клиенте до инициализации выставляется `window.EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/"`. Обращения во внешние CDN полностью исключены.

### 2. Модель данных и права доступа (`PostgreSQL` + `SeaweedFS S3`)

- Таблицы в `apps/api/src/db/schema-whiteboards.ts`:
  - `whiteboards` — сущность доски (`id`, `slug`, `title`, `scope`: `standalone | meeting | breakout`, `ownerId`, `editPolicy`: `all_participants | moderators_only`, `accessPolicy`, `elementsJson`, `appStateJson`, `revision`, `elementCount`, `lastEditedBy*`);
  - `meeting_whiteboards` — связь «встреча / сессионный зал ↔ доска» (`callSessionId`, `breakoutRoomId`, `whiteboardId`, `sortOrder`, `isActiveOnStage`);
  - `whiteboard_shares` — персональные и чат-доступы к доске (`targetType`: `user | conversation`, `canEdit`);
  - `whiteboard_files` — метаданные загруженных на холст изображений (`id`, `whiteboardId`, `s3Key`, `mimeType`, `sizeBytes`).
- **Breakout Room изоляция:** при `breakoutRoomId !== null` доступ к доске проверяется строго по принадлежности к конкретному сессионному залу (либо ролям `admin` / организатор / `moderator`). Доски сессионных залов никогда не возвращаются в основном зале, в `/m/:slug` артефактах и в `/egress-recorder`.

### 3. Синхронизация в реальном времени (`Socket.IO` + LWW)

- В `@lsm/shared/whiteboard-reconcile` реализовано чистое LWW-слияние элементов Excalidraw (`version` выше выигрывает; при равном `version` побеждает меньший `versionNonce`; `isDeleted` сохраняется как tombstone).
- На сервере (`apps/api/src/services/whiteboard-state.ts` и `apps/api/src/realtime/socket-whiteboard.ts`) держится hot in-memory кэш активных досок с проверкой прав `canEdit` на каждом `whiteboard:delta`, эфемерным присутствием курсоров (`whiteboard:pointer`), синхронизацией вида **Follow-me** (`whiteboard:follow_set` / `whiteboard:viewport`) и отложенной записью снапшота в PostgreSQL (debounce 1.5 сек, maxWait 10 сек + обязательный flush на остановке сервера).

### 4. Серверная запись LiveKit Egress (`/egress-recorder`)

- `EgressRecorderPage` аутентифицируется на эндпоинте `POST /api/v1/whiteboards/egress-auth`, передавая LiveKit JWT рекордера, полученный из `EgressHelper.getAccessToken()`.
- API проверяет подпись JWT ключом `LIVEKIT_API_SECRET`, наличие права `video.recorder === true` (или префикс `EG_`) и привязку к `video.room`, после чего выдаёт read-only `GuestTokenPayload` (`readonly: true`) для чтения состояния активной доски основного зала по Socket.IO и REST.
- В `computeEgressScene` (`apps/web/src/lib/egressLayout.ts`) активная доска основного зала отображается в основной области (~80% ширины, Side-by-Side с участниками); активный показ экрана сохраняет более высокий приоритет над доской.

### 5. Мобильный паритет (`apps/mobile`)

- В `apps/mobile` добавлены нативный экран «Доски» (`WhiteboardsScreen`), вкладка «Доски» в карточке/артефактах встречи и глубокие ссылки `/b/:slug`.
- Редактирование и просмотр холста выполняются через выделенный легковесный маршрут Web-приложения `/whiteboard-embed` внутри `react-native-webview` с передачей JWT-токена исключительно через `postMessage` после события `READY` и проверкой `origin` (токен никогда не попадает в URL).
- Внутри активного звонка доска открывается как встроенный в дерево экрана оверлей (`StyleSheet.absoluteFillObject`, без наслоения нативных `<Modal>` на iOS), не прерывающий аудио/видео LiveKit.

## Последствия

- **Плюсы:** быстрое достижение функциональности уровня Miro/Excalidraw без внешних зависимостей, полная автономность в закрытых корпоративных контурах, единая кодовая база холста для Web, Desktop и Mobile.
- **Минусы и митигация:** увеличение клиентского бандла Web на ленивый чанк `vendor-excalidraw` (загружается только при открытии доски, не влияет на старт чатов/звонков); требуется регулярная очистка старых tombstones (`compactDeletedElements`) при длительном использовании доски.
