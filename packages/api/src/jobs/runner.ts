import { createHash } from 'node:crypto';
import { shownErrorMessage } from '@buhuchet/adapters/logger';
import { dueJobs, latestDueSlot, parseCron } from '@buhuchet/adapters/scheduler';
import {
  claimJobSlot,
  failHungJobRuns,
  finishJobRun,
  hasHungJobRuns,
  jobStates,
  maintenanceUntil,
  recordJobOutcome,
  setJobAlert,
  type JobState,
} from '@buhuchet/db';
import { formatMomentRu } from '@buhuchet/domain';
import type { CronTickResponse } from '@buhuchet/shared';
import type { JobContext, Job } from '../deps';
import { alertTexts, jobTitle, sendPlatformAlert } from './alerts';
import { DB_OUTAGE_JOB, dbOutageAfterTick, dbOutageOpen, isDbUnavailable } from './db-outage';

/*
 * Запуск задач по расписанию (ревью безопасности Р-9 А и Р-8 А, docs/decisions.md п. О-30).
 * - Слот задачи сначала занимается строкой `scheduler_runs`, поэтому повторный или параллельный вызов
 *   не выполнит его второй раз.
 * - Упавший слот повторяется, пока он ещё в окне догоняния задачи: через 2 минуты, затем через 10, всего
 *   не больше 3 попыток. Задачи безопасны при повторе (досоздают только недостающее).
 * - Попытка, которая не закончилась за 10 минут (функцию Vercel обрывает через 5, процесс могли
 *   остановить), считается упавшей — слот тоже повторяется.
 * - 3 неудачные попытки подряд — оповещение администратору платформы, первая удачная после него —
 *   «снова выполняется». Задача, у которой прошёл слот с окном догоняния и запасом 15 минут, а запуска не
 *   было, — оповещение «не запускались дольше положенного» (одно на все такие задачи).
 * - Ошибка задачи — ещё и в Sentry, если задан `SENTRY_DSN`.
 * - База не ответила (доработки 19.12.2026, П3; db-outage.ts): ошибка занятия слота или записи итога одной
 *   задачи — в журнал сайта, остальные задачи запуска идут дальше; несделанное слот доделает повтором или
 *   следующим запуском. Сообщение о сбое — одно на весь сбой и одно «снова отвечает»; сообщений задач
 *   («не выполняется», «не запускались») о том же сбое нет, неудачи подряд задачи от ошибок базы не растут.
 */

/** Текст ошибки попытки в журнале запусков — не длиннее стольких знаков. */
export const RUN_ERROR_MAX = 1000;
/** Попыток одного слота не больше. */
export const JOB_MAX_ATTEMPTS = 3;
/** Пауза перед повтором после первой и второй неудачной попытки, минут. */
export const JOB_RETRY_DELAYS_MINUTES = [2, 10] as const;
/** Попытка без итога дольше стольких минут — зависла. */
export const JOB_HANG_MINUTES = 10;
/** После стольких неудачных попыток подряд — оповещение. */
export const JOB_ALERT_FAILS = 3;
/** Запас после окна догоняния, прежде чем считать слот пропущенным, минут. */
export const JOB_MISSED_GRACE_MINUTES = 15;
/** Насколько далеко назад искать прошлый слот по расписанию (неделя с запасом), минут. */
const MISSED_SCAN_MINUTES = 8 * 24 * 60;

const MINUTE = 60_000;

/** Выполнить задачи, которым пора. */
export async function runDueJobs(ctx: JobContext, jobs: readonly Job[]): Promise<CronTickResponse> {
  const now = ctx.clock.now();
  const result: CronTickResponse = { ran: [], skipped: [] };
  if (!jobs.length) return result;
  // Технические работы на время выпуска (П19, Н-69, docs/decisions.md п. С-4): задачи ждут — и вызов
  // `/api/cron/tick` (его закрывает слой API), и worker на VPS, который зовёт эту функцию сам. Слоты не
  // заняты, после режима задачи догонят их сами. База не ответила — запуск как обычно.
  if (await maintenanceUntil(ctx.db).catch(() => null)) {
    ctx.logger.info('задачи по расписанию ждут: идут технические работы');
    return result;
  }
  const names = new Set(jobs.map((j) => j.name));
  // Сбой базы в начале запуска (П3): пока сообщение о нём открыто, сообщений задач о том же сбое нет.
  const tick: Tick = { before: undefined, open: false, down: false, up: false };
  await watch(ctx, 'outage', async () => {
    tick.before = (await jobStates(ctx.db)).get(DB_OUTAGE_JOB);
    tick.open = dbOutageOpen(tick.before);
  });
  // До занятия слотов: зависшие попытки становятся неудачными (их слот можно повторить), а пропуск
  // виден по прошлым запускам — после занятия слота этого запуска он бы уже не был виден.
  await watch(ctx, 'hung', () => settleHungRuns(ctx, names, now, tick));
  if (!tick.open) await watch(ctx, 'missed', () => alertMissedJobs(ctx, jobs, now));
  for (const { job, slot } of dueJobs(jobs, now)) {
    let attempt: number | null;
    try {
      attempt = await claimJobSlot(ctx.db, {
        job: job.name,
        slot,
        // Момент занятия, а не начала вызова: задачи вызова идут друг за другом, зависание считается
        // от начала своей попытки.
        now: ctx.clock.now(),
        maxAttempts: JOB_MAX_ATTEMPTS,
        retryDelaysMinutes: JOB_RETRY_DELAYS_MINUTES,
      });
    } catch (e) {
      // Слот не занят — задача не запускалась: его доделает следующий запуск в окне догоняния.
      noteDbError(ctx, tick, e, { job: job.name, slot: slot.toISOString(), step: 'claim' });
      continue;
    }
    if (attempt === null) {
      result.skipped.push(job.name);
      continue;
    }
    let error: string | null = null;
    let dbError = false;
    let done: number | null = null;
    const started = Date.now();
    try {
      const result = await job.run(ctx, slot);
      done = typeof result === 'number' ? result : null;
      // Чтобы по журналу стенда и рабочего сайта было видно, что задачи действительно идут.
      ctx.logger.info(
        { job: job.name, slot: slot.toISOString(), attempt, ms: Date.now() - started },
        'задача по расписанию выполнена',
      );
    } catch (e) {
      // Журнал задач виден из любой организации и показан в Админке → «Запуски»: без значений
      // параметров запроса к базе, без токена бота и не длиннее предела.
      error = shownErrorMessage(e, RUN_ERROR_MAX);
      dbError = isDbUnavailable(e);
      ctx.logger.error(
        { job: job.name, slot: slot.toISOString(), attempt, err: e },
        'задача по расписанию упала',
      );
      await ctx.errors?.capture(e, { job: job.name, slot: slot.toISOString(), attempt });
    }
    if (dbError) tick.down = true;
    else if (error === null) tick.up = true;
    let recorded = false;
    try {
      recorded = await finishJobRun(ctx.db, {
        job: job.name,
        slot,
        attempt,
        now: ctx.clock.now(),
        error,
        done,
      });
    } catch (e) {
      // Итог не записан: попытка остаётся начатой и через `JOB_HANG_MINUTES` станет неудачной — слот повторится
      // (задачи безопасны при повторе).
      noteDbError(ctx, tick, e, { job: job.name, slot: slot.toISOString(), step: 'finish' });
    }
    if (recorded) {
      await watch(ctx, job.name, () => afterAttempt(ctx, job.name, error, dbError || tick.open));
    }
    result.ran.push({ job: job.name, slot: slot.toISOString(), ok: error === null });
  }
  await watch(ctx, 'outage', () => dbOutageAfterTick(ctx, tick));
  return result;
}

/** Сбой базы в этом запуске расписания (П3): что было в начале и что увидели задачи. */
interface Tick {
  before: JobState | undefined;
  /** Сообщение о сбое базы открыто с прошлых запусков. */
  open: boolean;
  /** База не ответила хоть одной задаче, занятию слота или записи итога. */
  down: boolean;
  /** Хоть одна задача выполнилась без ошибки. */
  up: boolean;
}

/** Ошибка занятия слота или записи итога: в журнал и Sentry; ошибка базы — в сбой запуска. */
function noteDbError(
  ctx: JobContext,
  tick: Tick,
  err: unknown,
  where: { job: string; slot: string; step: 'claim' | 'finish' },
) {
  if (isDbUnavailable(err)) tick.down = true;
  ctx.logger.error({ ...where, err }, 'задача по расписанию: база не ответила на служебную запись');
  void ctx.errors?.capture(err, where);
}

/** Слежение не должно мешать задачам: его ошибка — только в журнал (и в Sentry). */
async function watch(ctx: JobContext, what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    ctx.logger.error({ err, watch: what }, 'слежение за задачами по расписанию не сработало');
    await ctx.errors?.capture(err, { watch: what });
  }
}

/** Зависшие попытки — неудачные: засчитываются в неудачи подряд своей задачи. */
async function settleHungRuns(
  ctx: JobContext,
  names: ReadonlySet<string>,
  now: Date,
  tick: Pick<Tick, 'open'>,
) {
  const startedBefore = new Date(now.getTime() - JOB_HANG_MINUTES * MINUTE);
  if (!(await hasHungJobRuns(ctx.db, startedBefore))) return;
  // Текст ошибки — словарь (журнал запусков и «Последняя ошибка» в оповещении).
  const error = (await alertTexts(ctx))('alert.job_hung', { n: JOB_HANG_MINUTES });
  const hung = await failHungJobRuns(ctx.db, { startedBefore, now, error });
  // Давно брошенные попытки (вызовов расписания долго не было, строки до этой правки) только
  // закрываются: в неудачи подряд идут лишь зависшие в последний час, иначе старые строки дали бы
  // ложное «не выполняется».
  const recent = now.getTime() - (JOB_HANG_MINUTES + 60) * MINUTE;
  for (const run of hung) {
    ctx.logger.error(
      { job: run.job, slot: run.slot.toISOString(), attempt: run.attempts },
      'задача по расписанию зависла',
    );
    if (names.has(run.job) && run.startedAt.getTime() > recent) {
      await afterAttempt(ctx, run.job, error, tick.open);
    }
  }
}

/**
 * Итог попытки — в состояние задачи; при нужде — оповещение. `outage` — неудача из-за сбоя базы или во время
 * открытого сообщения о нём (П3): в неудачи подряд задачи она не идёт и сообщения задачи не даёт — о сбое
 * сообщает одно сообщение `dbOutageAfterTick`; ошибка попытки уже в журнале запусков.
 */
async function afterAttempt(ctx: JobContext, name: string, error: string | null, outage = false) {
  if (error !== null && outage) return;
  const state = await recordJobOutcome(ctx.db, { job: name, now: ctx.clock.now(), error });
  if (error === null) {
    if (state.alert !== 'failing') return;
    const t = await alertTexts(ctx);
    await sendPlatformAlert(ctx, {
      key: `job:${name}:ok:${state.alertedAt?.toISOString() ?? ''}`,
      text: t('alert.job_recovered', { job: jobTitle(t, name) }),
    });
    await setJobAlert(ctx.db, { job: name, alert: null, now: ctx.clock.now(), onlyIf: 'failing' });
    return;
  }
  if (state.fails < JOB_ALERT_FAILS || state.alert === 'failing') return;
  const t = await alertTexts(ctx);
  // Ключ — последний успех задачи: одна серия неудач даёт одно оповещение, даже если два запуска
  // упали одновременно.
  await sendPlatformAlert(ctx, {
    key: `job:${name}:failing:${state.lastOkAt?.toISOString() ?? 'never'}`,
    text: t('alert.job_failing', { job: jobTitle(t, name), n: state.fails, error }),
  });
  await setJobAlert(ctx.db, { job: name, alert: 'failing', now: ctx.clock.now() });
}

/**
 * Прошлый слот задачи, окно догоняния которого (с запасом) уже закончилось, или null. Если он позже
 * последнего занятого слота — запуска по расписанию не было.
 */
export function overdueSlot(job: Job, now: Date): Date | null {
  const window = (job.lookbackMinutes ?? 60) + JOB_MISSED_GRACE_MINUTES;
  return latestDueSlot(
    parseCron(job.cron),
    new Date(now.getTime() - window * MINUTE),
    MISSED_SCAN_MINUTES,
  );
}

/** Задачи, которые не запускались дольше положенного, — одно оповещение на все. */
async function alertMissedJobs(ctx: JobContext, jobs: readonly Job[], now: Date) {
  const states = await jobStates(ctx.db);
  const missed: { job: Job; last: Date; expected: Date }[] = [];
  for (const job of jobs) {
    const state = states.get(job.name);
    // Задача ещё ни разу не запускалась (только что добавлена) — сравнивать не с чем. Открытое
    // оповещение («не запускалась» или «не выполняется») не перебивается: иначе после «не выполняется»
    // не пришло бы «снова выполняется».
    if (!state?.lastSlot || state.alert !== null) continue;
    const expected = overdueSlot(job, now);
    if (expected && expected > state.lastSlot) {
      missed.push({ job, last: state.lastSlot, expected });
    }
  }
  if (!missed.length) return;
  const t = await alertTexts(ctx);
  const list = missed
    .map((m) =>
      t('alert.jobs_missed_item', {
        job: jobTitle(t, m.job.name),
        last: formatMomentRu(m.last),
        expected: formatMomentRu(m.expected),
      }),
    )
    .join('\n');
  const key = createHash('sha256')
    .update(missed.map((m) => `${m.job.name}@${m.expected.toISOString()}`).join(','))
    .digest('hex')
    .slice(0, 32);
  await sendPlatformAlert(ctx, { key: `missed:${key}`, text: t('alert.jobs_missed', { list }) });
  for (const m of missed) {
    await setJobAlert(ctx.db, { job: m.job.name, alert: 'missed', now: ctx.clock.now() });
  }
}
