#!/usr/bin/env node
// Команда базы (миграции, наполнение) с повтором после паузы, если она упала из-за соединения с пулом
// Supabase, а не из-за самой миграции (аудит 06.12, Н-71; docs/typical-mistakes.md № 115). 05.12 так
// упали 3 из 60 запусков «Migrate test»: «(ECHECKOUTTIMEOUT) unable to check out connection from the
// pool» на входе и «write CONNECTION_CLOSED» посреди наполнения — после него postgres.js роняет процесс
// своей ошибкой, поэтому повтор — всей командой, отдельным процессом.
// Повтор безопасен: новые миграции применяются одной транзакцией (оборванная откатывается, применённые
// второй раз не идут), роль приложения и наполнение досоздают только недостающее. Неверный пароль не
// повторяется никогда: каждая попытка — неудачный вход, после нескольких Supabase блокирует адрес пула.
// Запуск: node scripts/retry-db.mjs <команда> [аргументы]... (в workflows — `pnpm db:migrate`, `pnpm db:seed`).
// Команда печатается в журнал — секреты только в окружении, не в аргументах.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Паузы перед второй и третьей попыткой. */
export const PAUSES_MS = [20_000, 60_000];

const CONNECTION =
  /CONNECTION_(?:CLOSED|ENDED|DESTROYED)|CONNECT_TIMEOUT|ECHECKOUTTIMEOUT|EMAXCONN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|too many (?:clients|connections)|remaining connection slots are reserved|max client connections reached|terminating connection due to administrator command|the database system is (?:starting up|shutting down)/i;
/** Неверный вход: повтор только добавит неудачных попыток (28P01 — invalid_password). */
const AUTH = /authentication failed|28P01|invalid_password|wrong password/i;

/** Упало из-за соединения с базой — по выводу команды. */
export function isConnectionFailure(output) {
  const text = String(output ?? '');
  return CONNECTION.test(text) && !AUTH.test(text);
}

/** Запуск: вывод — сразу в журнал задания и в хвост для разбора (последние 64 КБ). */
function runOnce(cmd, args) {
  return new Promise((resolveRun) => {
    const child = spawn(cmd, args, { stdio: ['inherit', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (chunk, out) => {
      out.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-65_536);
    };
    child.stdout.on('data', (c) => keep(c, process.stdout));
    child.stderr.on('data', (c) => keep(c, process.stderr));
    child.on('error', (error) => resolveRun({ code: 1, output: `${tail}\n${error.message}` }));
    child.on('close', (code) => resolveRun({ code: code ?? 1, output: tail }));
  });
}

/**
 * Команда с повтором: упала по соединению — пауза и снова (всего 1 + PAUSES_MS.length попыток);
 * упала иначе или прошла — сразу её код.
 */
export async function runWithRetry(
  cmd,
  args,
  {
    run = runOnce,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    log = console.log,
    pauses = PAUSES_MS,
  } = {},
) {
  for (let attempt = 0; ; attempt += 1) {
    const { code, output } = await run(cmd, args);
    if (code === 0) return 0;
    if (attempt >= pauses.length || !isConnectionFailure(output)) return code;
    const sec = Math.round(pauses[attempt] / 1000);
    log(
      `::warning title=Сбой соединения с базой::«${[cmd, ...args].join(' ')}» упала из-за соединения с пулом базы — ` +
        `повтор ${attempt + 2} из ${pauses.length + 1} через ${sec} с (аудит 06.12, Н-71).`,
    );
    await sleep(pauses[attempt]);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) {
    console.error('Запуск: node scripts/retry-db.mjs <команда> [аргументы]...');
    process.exit(1);
  }
  process.exitCode = await runWithRetry(cmd, args);
}
