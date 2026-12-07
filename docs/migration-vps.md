# Переезд на свой VPS

Инструкция обновляется вместе с кодом. Репетиция — на тестовом стенде до первого выпуска и раз в квартал. Можно переезжать частями: только файлы (меняются переменные `S3_*`), только приложение (база пока в Supabase) или только база (меняются `DATABASE_URL` и `DATABASE_ADMIN_URL`).

## Сервер
- Один VPS: 4 ядра, 8 ГБ памяти, 160 ГБ диска, Ubuntu 24.04 LTS — приложение, worker, PostgreSQL, MinIO, Caddy.
- Сайт держит простаивающее соединение 125 с (`KEEP_ALIVE_TIMEOUT` образа `web`, docs/decisions.md п. О-55): обратный прокси перед ним должен держать соединение с сайтом меньше (у Caddy — 2 мин по умолчанию), иначе возможны 502. Другой прокси или свой `keepalive` в `docker/Caddyfile` — сверить с этим числом (тест `scripts/docker-image.test.mjs`).
- Второй маленький сервер или Cloudflare R2 — только для резервных копий.
- PostgreSQL в `docker-compose.prod.yml` настроен под этот сервер (аудит 06.12.2026, Н-64): кеш 2 ГБ, оценка кеша системы 4 ГБ, память на сортировку 16 МБ, до 60 соединений, план запросов под SSD, запросы дольше 2 с — в журнал базы (без значений параметров: `log_parameter_max_length=0`). Сервер другого размера — переменные `PG_SHARED_BUFFERS` (четверть памяти), `PG_EFFECTIVE_CACHE_SIZE` (половина), `PG_WORK_MEM`, `PG_MAINTENANCE_WORK_MEM`, `PG_MAX_CONNECTIONS`, `PG_LOG_SLOW_MS` в `.env`. `pg_stat_statements` не включён: расширения базы — только pg_trgm, pgcrypto и citext, новое — отдельным решением.

## Шаги
1. За неделю: уменьшить время жизни записей DNS в кабинете cctld.kg, если можно.
2. Подготовить VPS: Docker, файрвол (открыты только 80, 443 и SSH по ключу), пользователь без root.
3. Склонировать репозиторий, создать `.env` с переменными из `docker-compose.prod.yml` (`DOMAIN`, `APP_VERSION`, `DB_ADMIN_PASSWORD`, `DB_APP_USER` (имя вида `buhuchet_web`), `DB_APP_PASSWORD`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `CRON_SECRET`, `TELEGRAM_*`, `SENTRY_DSN`).
   - Без обязательных переменных `docker compose` не запустится и назовёт, чего не хватает. Пароль владельца базы получает только сервис `migrate`.
   - Подписанные ссылки на файлы (скачивание и загрузка из браузера) подписываются по `S3_PUBLIC_ENDPOINT`: браузеру MinIO не виден по внутреннему `http://minio:9000`. Задать свой поддомен по https (например, `https://files.<домен>`) и добавить его в `docker/Caddyfile` с проксированием на `minio:9000`; разрешить в MinIO CORS для адреса сайта и запросов `PUT` и `GET` (браузер кладёт файл запросом `PUT` и читает его для окна просмотра запросом `GET`, docs/deviations.md п. И-12). Поддомен на том же сайте, что и приложение, поэтому Caddy отдаёт с него `X-Content-Type-Options: nosniff` и `Content-Security-Policy: sandbox`: загруженный файл не откроется как страница.
   - Приложение пока ходит в MinIO ключами владельца MinIO; при репетиции переезда завести отдельного пользователя MinIO с доступом только к корзине `buhuchet` (`mc admin user add` + политика) и указать его ключи в `S3_*`.
4. `SOURCE_COMMIT=$(git rev-parse HEAD) docker compose -f docker-compose.prod.yml up -d --build` (коммит — для строки версии и ссылок на код в «Технической документации» Админки: в образе git нет) и проверить `curl -fsS http://127.0.0.1:3000/api/health` внутри сервера.
5. Файлы заранее: `rclone sync supabase:<корзина> minio:buhuchet` (оба — как S3-хранилища в настройках rclone).
6. Окно переезда (ночь, 30–60 минут):
   1. Включить режим «Идут технические работы», остановить запись.
   2. `pg_dump --format=custom --no-owner "$SUPABASE_ADMIN_URL" > buhuchet.dump`
   3. `docker compose -f docker-compose.prod.yml stop web worker` и `pg_restore --no-owner --dbname "$VPS_ADMIN_URL" buhuchet.dump`, затем `docker compose -f docker-compose.prod.yml run --rm migrate` (догонит миграции и создаст роль приложения).
   4. Повторный `rclone sync` — только изменения.
7. Проверить: число записей по таблицам совпадает, `E2E_BASE_URL=https://<адрес VPS> pnpm test:e2e` зелёный, вход и скачивание файла работают.
8. В кабинете cctld.kg переключить запись A `buhuchet.kg` и записи `www`, `test` на адрес VPS; заново задать вебхук Telegram на новый адрес.
9. Выключить Vercel Cron (удалить crons из проекта Vercel), убедиться, что worker работает (`docker compose -f docker-compose.prod.yml logs worker`).
10. Две недели держать Vercel и Supabase в режиме «только чтение» как запасной вариант, затем отключить.

## Защита и копии на VPS
- У обычного VPS нет защиты от атак: при необходимости бесплатно подключить Cloudflare (смена NS в кабинете cctld.kg) — решение на момент переезда.
- Ночные копии `pg_dump` и `rclone` файлов на второй сервер или R2; раз в месяц — восстановление на чистый PostgreSQL в Docker и прогон тестов.
