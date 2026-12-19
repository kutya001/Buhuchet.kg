import { recordJobOutcome, setJobAlert, type JobState } from '@buhuchet/db';
import { formatText, UI_TEXTS } from '@buhuchet/domain';
import type { JobContext } from '../deps';
import { textsCheckSilent } from '../modules/l10n/texts';
import { alertTexts, sendPlatformAlert, type AlertTexts } from './alerts';

/*
 * Сбой базы и задачи по расписанию (доработки 19.12.2026, П3; ТЗ ред. 355): ошибка базы у задачи пишется в
 * журнал запусков и не останавливает остальные задачи запуска (runner.ts); администратору платформы — одно
 * сообщение на весь сбой («База данных не отвечает») и одно, когда база снова отвечает, а не по сообщению
 * «не выполняется» / «снова выполняется» на каждую задачу.
 *
 * Состояние сбоя — строка `scheduler_jobs` с именем `DB_OUTAGE_JOB` (не задача расписания: в Админке →
 * «Запуски» её нет): неудачи подряд — запуски расписания, в которых база не ответила; `alert = 'failing'` —
 * сообщение о сбое ушло; `last_ok_at` — конец прошлого сбоя (ключ сообщения: один сбой — одно сообщение).
 */

/** Имя строки состояния сбоя базы в `scheduler_jobs`. */
export const DB_OUTAGE_JOB = 'system.db';
// ОТКЛОНЕНИЕ: docs/deviations.md#О-194 — сообщение о сбое не сразу, а после 3 запусков подряд.
/** Запусков расписания подряд с ошибкой базы, после которых уходит сообщение о сбое (каждую минуту — ~3 минуты). */
export const DB_OUTAGE_TICKS = 3;

/** SQLSTATE «база останавливается, перезапускается или не принимает соединения». */
const SQLSTATE_DOWN = new Set(['57P01', '57P02', '57P03', '53300']);
/** Класс SQLSTATE 08 — ошибка соединения. */
const SQLSTATE_CONNECTION = /^08[0-9A-Z]{3}$/;
/**
 * Коды сети Node.js: сбой базы, только если они — причина ошибки запроса к базе. Те же коды бывают у хранилища
 * (S3) и других сервисов — их ошибка остаётся ошибкой задачи.
 */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);
/** Пул соединений Supabase (Supavisor) не выдал соединение с базой. */
const POOLER_DOWN = /ECHECKOUTTIMEOUT|EDBHANDLEREXITED|Max client connections reached/;

/**
 * Ошибка (или её причина) — база не отвечает: соединение postgres.js оборвалось или не открылось, пул не выдал
 * соединение, база останавливается или закрыла соединение, простая сверка словаря не уложилась в предел; ошибка
 * сети — только под ошибкой запроса к базе (Drizzle: `query` и `params`). Ошибка, которую исправная база
 * прислала на запрос задачи (нет строки, нарушено ограничение, предел долгого запроса), ошибка хранилища,
 * Telegram и ошибка в коде — нет.
 */
export function isDbUnavailable(err: unknown): boolean {
  if (textsCheckSilent(err)) return true;
  let underQuery = false;
  let e = err;
  for (let depth = 0; depth < 8 && e && typeof e === 'object'; depth += 1) {
    if ('query' in e && 'params' in e) underQuery = true;
    const { code, message, severity } = e as {
      code?: unknown;
      message?: unknown;
      severity?: unknown;
    };
    if (
      typeof code === 'string' &&
      (code.startsWith('CONNECTION_') ||
        code === 'CONNECT_TIMEOUT' ||
        SQLSTATE_CONNECTION.test(code) ||
        SQLSTATE_DOWN.has(code) ||
        (underQuery && NETWORK_CODES.has(code)))
    ) {
      return true;
    }
    if (severity === 'FATAL' || severity === 'PANIC') return true;
    if (typeof message === 'string' && POOLER_DOWN.test(message)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Открыто ли сообщение о сбое базы: тогда сообщения задач о том же сбое не идут. */
export const dbOutageOpen = (state: JobState | undefined | null) => state?.alert === 'failing';

/**
 * Тексты сообщений о сбое: словарь сайта, а если и он не читается (база не отвечает, словаря в памяти ещё
 * нет), — тексты по умолчанию.
 */
async function outageTexts(ctx: JobContext): Promise<AlertTexts> {
  try {
    return await alertTexts(ctx);
  } catch {
    return (key, params) => formatText(UI_TEXTS[key as keyof typeof UI_TEXTS]?.ru ?? key, params);
  }
}

/**
 * Итог запуска расписания для сбоя базы. `down` — база не ответила хоть одной задаче (или занятию слота);
 * `up` — задачи запуска прошли без ошибок базы; `before` — состояние сбоя в начале запуска (без него, когда
 * сбоя нет, запуск ничего не пишет). Сбой подряд `DB_OUTAGE_TICKS` запусков — одно сообщение; первый запуск
 * без ошибок базы после него — «снова отвечает».
 */
export async function dbOutageAfterTick(
  ctx: JobContext,
  o: { down: boolean; up: boolean; before: JobState | undefined },
): Promise<void> {
  const now = ctx.clock.now();
  if (o.down) {
    const state = await recordJobOutcome(ctx.db, {
      job: DB_OUTAGE_JOB,
      now,
      error: 'база данных не ответила',
    });
    if (state.fails < DB_OUTAGE_TICKS || dbOutageOpen(state)) return;
    const t = await outageTexts(ctx);
    // Ключ — конец прошлого сбоя: один сбой — одно сообщение, даже если два запуска увидели его разом.
    await sendPlatformAlert(ctx, {
      key: `db:down:${state.lastOkAt?.toISOString() ?? 'never'}`,
      text: t('alert.db_down'),
    });
    await setJobAlert(ctx.db, { job: DB_OUTAGE_JOB, alert: 'failing', now });
    return;
  }
  if (!o.up || !o.before || (o.before.fails === 0 && !dbOutageOpen(o.before))) return;
  await recordJobOutcome(ctx.db, { job: DB_OUTAGE_JOB, now, error: null });
  if (!dbOutageOpen(o.before)) return;
  const t = await outageTexts(ctx);
  await sendPlatformAlert(ctx, {
    key: `db:ok:${o.before.alertedAt?.toISOString() ?? ''}`,
    text: t('alert.db_up'),
  });
  await setJobAlert(ctx.db, { job: DB_OUTAGE_JOB, alert: null, now, onlyIf: 'failing' });
}
