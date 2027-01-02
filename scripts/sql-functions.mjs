#!/usr/bin/env node
// Реестр функций базы (аудит 06.12, Н-77; docs/decisions.md п. Ф-16): какие функции SQL есть после всех
// миграций, в какой миграции их последнее определение, модуль-владелец, повышенные права
// (`SECURITY DEFINER`), обращение к контексту входа (Н-58: сверку параметра с ним видно только в теле) и тесты, которые их зовут.
//   node scripts/sql-functions.mjs --write  — пересобрать docs/sql-functions.md;
//   node scripts/sql-functions.mjs --check  — реестр совпадает с миграциями (входит в pnpm check:acceptance
//   и pnpm test:scripts).
// Новая функция с новым началом имени — строка в MODULE_RULES; правило — в packages/domain, в SQL только
// то, что требует узкого обхода RLS (docs/architecture.md, «Где класть новый код»).

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Модуль-владелец по началу имени функции; первое совпадение. */
export const MODULE_RULES = [
  [
    /^app\.(current_org_id|current_user_id|current_user_created_at|org_ids|is_platform_admin|history_actor_allowed|revoke_api_roles)$/,
    'общее: RLS и роли',
  ],
  [/^app\.rate_limit_/, 'общее: пределы попыток'],
  [/^app\.(pay_|contractor_responsible)/, 'mgmt'],
  [/^app\.(maintenance_until|job_org_times)$/, 'общее: выпуск и расписание'],
  [/^app\.(auth_|password_|session_log_sync$|login_lock_stats$|request_access$)/, 'auth'],
  [
    /^app\.admin_(dict|calendar|benefit|avg_wage|ip_self_rate|law_|report_type_counts|mark_gns)/,
    'platform-dicts',
  ],
  [/^app\.(admin_|owner_access_|platform_alert|platform_notice)/, 'admin'],
  [/^app\.law_/, 'platform-dicts'],
  [/^app\.dict_change_requests_/, 'dicts'],
  [/^app\.request_/, 'requests'],
  [/^app\.contractor_(page_|pay_claim|sent_file|telegram_)/, 'contractor-page'],
  [/^app\.contractor_/, 'contractors'],
  [/^app\.(employee_substitutions|acting_for$)/, 'staff'],
  [/^app\.(site_|org_slug_)/, 'site'],
  [/^app\.reports_/, 'reports'],
  [/^app\.money_/, 'money'],
  [/^app\.projects_/, 'projects'],
  [/^app\.task_/, 'tasks'],
  [/^app\.(files?_|storage_|org_bytes_used$|org_usage$)/, 'files'],
  [/^app\.lead_/, 'admin: заявки'],
  [/^app\.(telegram_|bell_)/, 'telegram'],
  [/^app\.video_/, 'kb'],
  [/^app\.ai_/, 'ai'],
  [/^app\.subscription/, 'admin: подписки'],
  [/^(app\.dm_|dm\.)/, 'datamart'],
];

const CREATE = /create\s+(?:or\s+replace\s+)?function\s+([a-z_]+)\.([a-z0-9_]+)\s*\(/gi;
const DROP = /drop\s+function\s+(?:if\s+exists\s+)?([a-z_]+)\.([a-z0-9_]+)\s*(\()?/gi;

/** Комментарии SQL (`-- …`, `/* … *\/`) — пробелами той же длины: строка отката в комментарии не удаляет функцию. */
export function stripComments(text) {
  return text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Число параметров по тексту в скобках от `from` (без вложенных скобок типов вроде `numeric(12,2)`). */
function argCount(text, from) {
  let depth = 0;
  let commas = 0;
  let any = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return any ? commas + 1 : 0;
    } else if (depth === 1 && c === ',') commas++;
    else if (depth === 1 && !/\s/.test(c)) any = true;
  }
  return any ? commas + 1 : 0;
}

/** Тело определения от `create … function` до конца оператора (`$$ … $$` или `$fn$ … $fn$`). */
function definitionAt(text, start) {
  const rest = text.slice(start);
  const tag = /\$[a-z_]*\$/i.exec(rest);
  if (!tag) return rest.slice(0, 2000);
  const close = rest.indexOf(tag[0], tag.index + tag[0].length);
  const end = close < 0 ? rest.length : rest.indexOf(';', close);
  return rest.slice(0, end < 0 ? rest.length : end);
}

/**
 * Обращение к контексту входа: организация, пользователь или «администратор платформы» (`app.is_platform_admin()`
 * сам читает `app.current_user_id()`; ревью сборки этапа 3 аудита 06.12).
 */
const CONTEXT_CALL = /app\.(current_org_id|current_user_id|is_platform_admin)\(\)/i;

/** Почему у функции с повышенными правами нет обращения к контексту — пишется в реестр рядом с «нет». */
export const NO_CONTEXT_NOTES = {
  'app.lead_flood_take': 'заявка с лендинга без входа: общий предел на все адреса',
  'app.site_public': 'сайт организации без входа: только опубликованный и видимый',
  'app.site_map': 'карта сайта для поисковиков: адреса видимых сайтов с «Показывать в поиске»',
  'app.site_view_add': 'просмотр сайта без входа: только видимый сайт, предел по адресу',
  'app.site_moved': 'прежний адрес сайта без входа: только пока действует и сайт виден',
  'app.org_slug_history_keep': 'триггер смены адреса организации: держит прежний адрес 90 дней',
  'app.site_complaint_add': 'жалоба посетителя без входа: только на видимый сайт, предел по адресу',
};

/** Функции после всех миграций: имя → { migration, definer, guard }. */
export function functionsFromMigrations(files) {
  // имя → число параметров → определение: перегрузки (`app.lead_submit`) живут и удаляются по одной
  const byArgs = new Map();
  let seq = 0;
  for (const { name, text: raw } of files) {
    const text = stripComments(raw);
    const events = [];
    for (const m of text.matchAll(CREATE))
      events.push({
        at: m.index,
        kind: 'create',
        fn: `${m[1]}.${m[2]}`.toLowerCase(),
        args: argCount(text, m.index + m[0].length - 1),
      });
    for (const m of text.matchAll(DROP))
      events.push({
        at: m.index,
        kind: 'drop',
        fn: `${m[1]}.${m[2]}`.toLowerCase(),
        // без скобок — удаляется единственная функция с этим именем
        args: m[3] ? argCount(text, m.index + m[0].length - 1) : null,
      });
    events.sort((a, b) => a.at - b.at);
    for (const e of events) {
      const sigs = byArgs.get(e.fn) ?? new Map();
      if (e.kind === 'drop') {
        if (e.args === null) sigs.clear();
        else sigs.delete(e.args);
      } else {
        const def = definitionAt(text, e.at);
        sigs.set(e.args, {
          seq: seq++,
          migration: name.replace(/\.sql$/, ''),
          definer: /security\s+definer/i.test(def),
          guard: CONTEXT_CALL.test(def),
        });
      }
      if (sigs.size) byArgs.set(e.fn, sigs);
      else byArgs.delete(e.fn);
    }
  }
  // в реестре — последнее определение среди живых перегрузок
  const live = new Map();
  for (const [fn, sigs] of byArgs) {
    const { seq: _seq, ...last } = [...sigs.values()].sort((a, b) => b.seq - a.seq)[0];
    live.set(fn, last);
  }
  return new Map([...live.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function moduleOf(fn) {
  return MODULE_RULES.find(([re]) => re.test(fn))?.[1] ?? null;
}

/** Таблица реестра (Markdown). `tests` — имя функции → файлы тестов, где она названа. */
export function renderRegistry(live, tests) {
  const rows = [...live.entries()]
    .map(([fn, f]) => ({ fn, ...f, module: moduleOf(fn) ?? '—', tests: tests.get(fn) ?? [] }))
    .sort((a, b) => a.module.localeCompare(b.module, 'ru') || a.fn.localeCompare(b.fn));
  const definer = rows.filter((r) => r.definer);
  const noGuard = definer.filter((r) => !r.guard).length;
  const noTest = rows.filter((r) => !r.tests.length).length;
  const out = [
    '# Реестр функций базы',
    '',
    'Собран `node scripts/sql-functions.mjs --write` из `packages/db/migrations` (аудит 06.12, Н-77; `docs/decisions.md` п. Ф-16) — руками не правится; проверка, что реестр не отстал, — `pnpm check:acceptance` и `pnpm test:scripts`. Модуль — по началу имени (`MODULE_RULES` скрипта). Новую логику класть в `packages/domain`; в SQL — только узкий обход RLS. Новая функция с повышенными правами сверяет параметр с контекстом входа (скилл `db-migration`, п. 3а; Н-58).',
    '',
    `Функций: ${rows.length}; с повышенными правами (SECURITY DEFINER): ${definer.length}, из них без обращения к контексту входа (\`app.current_org_id()\` / \`app.current_user_id()\` / \`app.is_platform_admin()\`): ${noGuard} — вход, бот, расписание или справочники платформы, где сверять не с чем, либо проверка в коде сайта; без теста, который зовёт функцию по имени: ${noTest} (их проверяют тесты методов API, которые функцию используют).`,
    '',
    '«Обращается к контексту: да» значит, что в теле функции есть такой вызов; закрывает ли он доступ, видно только в теле функции (проверка — скилл `db-migration`, п. 3а).',
    '',
    '| Функция | Модуль | Последнее определение | Права | Обращается к контексту | Тесты |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| \`${r.fn}\` | ${r.module} | ${r.migration} | ${r.definer ? 'definer' : 'invoker'} | ${r.definer ? (r.guard ? 'да' : NO_CONTEXT_NOTES[r.fn] ? `нет — ${NO_CONTEXT_NOTES[r.fn]}` : 'нет') : '—'} | ${r.tests.length ? r.tests.map((t) => `\`${t}\``).join(', ') : 'нет'} |`,
    ),
    '',
  ];
  return out.join('\n');
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(root, 'packages/db/migrations');
export const REGISTRY = path.join(root, 'docs/sql-functions.md');

export function readMigrations() {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(MIGRATIONS, name), 'utf8') }));
}

/** Файлы тестов, где функция названа по имени (без схемы — так её зовут и в `sql\`…\``). */
export function testsOf(live) {
  const out = new Map();
  for (const fn of live.keys()) {
    const bare = fn.split('.')[1];
    let files;
    try {
      files = execFileSync(
        'git',
        ['grep', '-lw', bare, '--', '*.test.ts', '*.test.mjs', 'e2e/*.ts'],
        {
          cwd: root,
          encoding: 'utf8',
        },
      )
        .split('\n')
        .filter(Boolean);
    } catch {
      files = [];
    }
    out.set(fn, files.slice(0, 3));
  }
  return out;
}

/**
 * Что сверяет `--check`: функции, модули, миграции и права. Столбец «Тесты» и строка счёта — справка:
 * новый тест, назвавший функцию, не должен ронять чужой PR.
 */
export function comparable(text) {
  return text
    .split('\n')
    .filter((l) => !l.startsWith('Функций: '))
    .map((l) => (l.startsWith('| `') ? l.replace(/\|[^|]*\|\s*$/, '|') : l))
    .join('\n');
}

/** `withTests: false` — без `git grep` (для `--check`: столбец «Тесты» не сверяется). */
export function buildRegistry({ withTests = true } = {}) {
  const live = functionsFromMigrations(readMigrations());
  return { live, text: renderRegistry(live, withTests ? testsOf(live) : new Map()) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { live, text } = buildRegistry({ withTests: !process.argv.includes('--check') });
  const unowned = [...live.keys()].filter((fn) => !moduleOf(fn));
  if (unowned.length) {
    console.error(
      `Нет модуля-владельца (MODULE_RULES в scripts/sql-functions.mjs): ${unowned.join(', ')}`,
    );
    process.exit(1);
  }
  if (process.argv.includes('--write')) {
    writeFileSync(REGISTRY, text);
    console.log(`docs/sql-functions.md: ${live.size} функций.`);
  } else if (process.argv.includes('--check')) {
    if (comparable(readFileSync(REGISTRY, 'utf8')) !== comparable(text)) {
      console.error(
        'docs/sql-functions.md отстал от миграций: node scripts/sql-functions.mjs --write',
      );
      process.exit(1);
    }
    console.log(`docs/sql-functions.md: ${live.size} функций, реестр совпадает с миграциями.`);
  }
}
