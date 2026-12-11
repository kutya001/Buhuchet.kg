import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Образ сайта (Dockerfile, стадия web): сервер Next.js держит простаивающее соединение дольше, чем
// обратный прокси (Caddy) и клиенты сквозных тестов, — иначе они шлют запрос в уже закрытое
// соединение («socket hang up», 502; docs/decisions.md п. О-55, docs/typical-mistakes.md № 26).

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

/** Строки стадии `FROM … AS <name>` до следующей стадии (продолжения строк `\` склеены). */
function stage(dockerfile, name) {
  const lines = dockerfile.replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/);
  const start = lines.findIndex((l) =>
    new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${name}\\s*$`, 'i').test(l),
  );
  assert.ok(start >= 0, `нет стадии ${name}`);
  const end = lines.findIndex((l, i) => i > start && /^FROM\s/i.test(l));
  return lines.slice(start, end < 0 ? undefined : end);
}

/** Значение переменной стадии: последнее `ENV` с ней (так применяет Docker), формы `K=v` и `K v`. */
function env(lines, key) {
  let value;
  for (const line of lines) {
    const m = /^ENV\s+(.*)$/i.exec(line.trim());
    if (!m) continue;
    const old = new RegExp(`^${key}\\s+(.+)$`).exec(m[1]);
    if (old) value = old[1].trim();
    for (const pair of m[1].matchAll(new RegExp(`(?:^|\\s)${key}=("[^"]*"|\\S*)`, 'g'))) {
      value = pair[1];
    }
  }
  return value?.replace(/^"(.*)"$/, '$1');
}

/** Сколько миллисекунд Caddy держит соединение с сайтом: `keepalive` в Caddyfile, иначе его 2 мин. */
function caddyKeepAliveMs(caddyfile) {
  const m = /^\s*keepalive\s+(\d+)(ms|s|m)\s*$/m.exec(caddyfile);
  if (!m) return 120_000;
  return Number(m[1]) * { ms: 1, s: 1000, m: 60_000 }[m[2]];
}

const web = stage(read('Dockerfile'), 'web');
const keepAlive = Number(env(web, 'KEEP_ALIVE_TIMEOUT'));

test('сайт держит простаивающее соединение дольше обратного прокси, но не часами', () => {
  assert.ok(Number.isInteger(keepAlive), 'KEEP_ALIVE_TIMEOUT не задан числом');
  const caddy = caddyKeepAliveMs(read('docker/Caddyfile'));
  assert.ok(keepAlive > caddy, `KEEP_ALIVE_TIMEOUT = ${keepAlive}, у Caddy — ${caddy}`);
  assert.ok(keepAlive <= 300_000, `KEEP_ALIVE_TIMEOUT = ${keepAlive}`);
});

test('Caddy убирает от клиента страну и город Vercel: их пишет журнал открытий ссылок (п. О-97)', () => {
  const caddyfile = read('docker/Caddyfile');
  for (const header of ['X-Vercel-Ip-Country', 'X-Vercel-Ip-City']) {
    assert.match(caddyfile, new RegExp(`^\\s*header_up\\s+-${header}\\s*$`, 'm'), header);
  }
});

test('переменную читает сервер образа: standalone server.js Next.js, а не `next start`', () => {
  assert.ok(
    web.some((l) => /^CMD\s+\[\s*"node"\s*,\s*"apps\/web\/server\.js"\s*\]\s*$/.test(l.trim())),
    'CMD стадии web — не node apps/web/server.js',
  );
  // Шаблон server.js сборки standalone (next build): он передаёт значение в startServer.
  const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
  const template = readFileSync(require.resolve('next/dist/build/utils.js'), 'utf8');
  assert.match(template, /process\.env\.KEEP_ALIVE_TIMEOUT/);
});

test('compose не переопределяет KEEP_ALIVE_TIMEOUT образа', () => {
  for (const file of ['docker-compose.yml', 'docker-compose.prod.yml']) {
    assert.doesNotMatch(read(file), /KEEP_ALIVE_TIMEOUT/, file);
  }
});

// Версия Node.js: строгая проверка `engines` живёт в сборке образа, а не в .npmrc — с `engine-strict`
// в .npmrc Dependabot (у него своя версия Node.js) не мог обновить ни одного пакета и молчал об этом
// (docs/decisions.md п. О-67, docs/typical-mistakes.md № 82).

/** Строки настроек без пустых и без комментариев (`#`, в .npmrc ещё `;`). */
const settings = (file) =>
  read(file)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[#;]/.test(l));

test('.npmrc и pnpm-workspace.yaml не включают engine-strict: с ним Dependabot не открывает PR с пакетами', () => {
  // pnpm читает настройку из обоих файлов, Dependabot — тоже; значение не важно: строки быть не должно.
  assert.deepEqual(
    // Строка без «=» для pnpm тоже значит true.
    settings('.npmrc').filter((l) => /^["']?engine[-_]?strict["']?\s*(=|$)/i.test(l)),
    [],
  );
  assert.deepEqual(
    settings('pnpm-workspace.yaml').filter((l) => /^["']?engine[-_]?strict["']?\s*:/i.test(l)),
    [],
  );
});

/** Значение переменной в стадии с учётом стадий, от которых она взята (`FROM base AS deps`). */
function inheritedEnv(dockerfile, name, key) {
  const lines = stage(dockerfile, name);
  const own = env(lines, key);
  if (own !== undefined) return own;
  const parent = /^FROM\s+(\S+)\s+AS\s/i.exec(lines[0])[1];
  const isStage = new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${parent}\\s*$`, 'im').test(dockerfile);
  return isStage ? inheritedEnv(dockerfile, parent, key) : undefined;
}

test('образ ставит пакеты со строгой проверкой версии Node.js, и она — из .nvmrc', () => {
  const dockerfile = read('Dockerfile');
  const base = stage(dockerfile, 'base');
  assert.equal(env(base, 'npm_config_engine_strict'), 'true');
  // Каждая стадия, где pnpm ставит или скачивает пакеты, получает настройку и не выключает её.
  const installs = [...dockerfile.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)\s*$/gim)]
    .map((m) => m[1])
    .filter((name) => stage(dockerfile, name).some((l) => /\bpnpm\s+(install|fetch)\b/.test(l)));
  assert.ok(installs.length > 0, 'в Dockerfile нет стадии с pnpm install');
  for (const name of installs) {
    assert.equal(inheritedEnv(dockerfile, name, 'npm_config_engine_strict'), 'true', name);
    assert.ok(
      !stage(dockerfile, name).some(
        (l) => /engine[-_]strict/i.test(l) && !/^(ENV|#)/i.test(l.trim()),
      ),
      `стадия ${name}: engine-strict задан в команде`,
    );
  }
  const image = /^FROM\s+node:(\d+)[.\-\s]/i.exec(base[0]);
  assert.ok(image, `образ стадии base — не node:<версия>: ${base[0]}`);
  assert.equal(image[1], read('.nvmrc').trim().replace(/^v/, '').split('.')[0]);
});

test('engines корня и сайта одинаковы и включают Node.js из .nvmrc', () => {
  const root = JSON.parse(read('package.json')).engines.node;
  const site = JSON.parse(read('apps/web/package.json')).engines.node;
  assert.equal(site, root);
  const range = /^>=(\d+)(?:\.\d+)* <(\d+)$/.exec(root);
  assert.ok(range, `engines.node — не «>=A.B <C»: ${root}`);
  const major = Number(read('.nvmrc').trim().replace(/^v/, '').split('.')[0]);
  assert.ok(major >= Number(range[1]) && major < Number(range[2]), `${major} вне ${root}`);
});

// Аудит 06.12.2026, Н-76 (docs/decisions.md п. Ф-20): при смене версии Node.js ни одно место не остаётся на старой.
test('все образы node:<N>, цель сборки исполнителя и типы @types/node — той же версии, что .nvmrc', () => {
  const major = read('.nvmrc').trim().replace(/^v/, '').split('.')[0];
  const images = [...read('Dockerfile').matchAll(/^FROM\s+node:(\d+)\b/gim)].map((m) => m[1]);
  assert.ok(images.length >= 3, 'в Dockerfile меньше трёх образов node:<N>');
  assert.deepEqual([...new Set(images)], [major]);
  assert.match(read('apps/worker/tsup.config.ts'), new RegExp(`target:\\s*'node${major}'`));
  const types = /'@types\/node':\s*\^?(\d+)\./.exec(read('pnpm-workspace.yaml'));
  assert.ok(types, 'в каталоге pnpm-workspace.yaml нет @types/node');
  assert.equal(types[1], major);
  assert.match(
    JSON.parse(read('package.json')).devDependencies['@types/node'],
    new RegExp(`^\\^${major}\\.`),
  );
});

// Аудит 06.12.2026, Н-64: PostgreSQL на VPS — с настройками под память сервера, а не по умолчанию
// (128 МБ кеша, план под вращающийся диск); размер меняется переменными PG_* (docs/migration-vps.md).
test('PostgreSQL в docker-compose.prod.yml настроен под сервер', () => {
  const prod = read('docker-compose.prod.yml');
  for (const key of [
    'shared_buffers=${PG_SHARED_BUFFERS:-',
    'effective_cache_size=${PG_EFFECTIVE_CACHE_SIZE:-',
    'work_mem=${PG_WORK_MEM:-',
    'max_connections=${PG_MAX_CONNECTIONS:-',
    'random_page_cost=1.1',
    // Медленные запросы — в журнал без значений параметров (ИНН, ФИО, хеши сеансов).
    'log_parameter_max_length=0',
    'log_parameter_max_length_on_error=0',
  ]) {
    assert.ok(prod.includes(key), `нет настройки ${key}`);
  }
  assert.match(prod, /shm_size:\s*1gb/);
});
