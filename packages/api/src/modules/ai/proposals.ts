import {
  aiPlatformSettings,
  aiWrittenSince,
  createAiProposal,
  employeeCanSignIn,
  getAiProposal,
  getOrgPolicy,
  orgMenuSettings,
  setAiLine,
  setAiProposal,
  withOrgContext,
  withUserContext,
  markVia,
  writeAiLog,
  type AiCaller,
  type AiLogEntry,
  type AiLogOpen,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type AiProposalRecord,
  type AiUndoData,
  type EmployeeAccess,
  type Tx,
  loadEmployeeAccess,
} from '@buhuchet/db';
import {
  AI_ACTION_RULES,
  AI_DAY_LIMIT,
  bishkekDate,
  formatDateRu,
  MonthClosedError,
  RecordChangedError,
  RecordNotFoundError,
  type AiAction,
  type AiLineState,
  type BellKind,
} from '@buhuchet/domain';
import { ApiError, type AiProposal } from '@buhuchet/shared';
import { HTTPException } from 'hono/http-exception';
import type { ApiDeps } from '../../deps';
import type { AuthSession } from '../../env';
import { apiFail } from '../../errors';
import { orgAccessClosed } from '../contractor-page/org-closed';
import { putBell } from '../telegram/bell';
import { flushEvents } from '../telegram/outbox';
import { callerName, refusalOf, textsOf } from './run-tool';
import { AiRefusal, type AiTool, type AiToolAnswer, type AiToolContext, type Tr } from './tool';

/*
 * Предложения изменений от ИИ (доработки 25.12.2026, П6; прототип v221 `modules/ai-dlg.js`): ИИ складывает
 * строки «Было / Станет», человек принимает их в окне. «Принять» и режим «Делать сразу» пишут одним и тем же
 * кодом (`applyLines`): права, область и версии записей проверяются заново, записи получают «через ИИ».
 * Вид предложения описан один раз (`AiProposalKind`) рядом со своим инструментом, список — `proposal-kinds.ts`.
 */

/** Всё, что нужно виду предложения внутри транзакции решения. */
export interface AiKindContext {
  deps: ApiDeps;
  tx: Tx;
  caller: AiCaller;
  t: Tr;
  today: string;
  /** Печать окна чата, в котором нажали «Одобрить» (`AiChatText.seal`). */
  seal?: string;
  /** Предложение показывают окном в чате: изменившееся там показывают заново, а не закрывают причиной. */
  chat?: boolean;
}

/** Своё окно в чате: текст целиком, как он уйдёт, и то, при смене чего окно показывают заново. */
export interface AiChatText {
  text: string;
  seal?: string;
}

/** Что показать в окне сайта сверх таблицы. */
export type AiProposalExtra = Partial<Pick<AiProposal, 'preview' | 'restore' | 'cast' | 'table'>>;

export interface AiLineCheck {
  /** Почему строку сейчас записать нельзя — словами; `null` — можно. */
  why: string | null;
  /** Запись изменили после предложения. */
  changed?: boolean;
  /** Строку сначала дополняют в обычной форме (П15): «Принять» её не берёт, она ждёт `takeLineByForm`. */
  need?: AiLineNeed;
}

/** Кнопка строки, которую сохраняют формой: «Дополнить», «Открыть отчёт», и чего не хватает. */
export interface AiLineNeed {
  button: string;
  text: string;
  /** Чем заполнить форму: поля своего вида. */
  form?: Record<string, unknown>;
}

export interface AiApplied {
  resultId: string | null;
  /** Что было перед записью и что записано: без этого изменение не отменить (П16). */
  undo?: AiUndoData;
  queued?: readonly string[];
  /** Ячейки записанного, если они точнее предложенных: сколько получателей на самом деле. */
  cells?: string[];
}

/** Как вернуть изменение: проверки (кто, право, «Откат статусов», причина, отметка, журнал) делает `undo.ts`. */
export interface AiKindUndo {
  /** Что в записи сейчас — теми же полями, что `undo.to`; `null` — записи нет или она не видна. */
  now(
    ctx: AiKindContext,
    lines: readonly AiUndoLine[],
  ): Promise<(Record<string, unknown> | null)[]>;
  /** Вернуть `undo.from` функцией экрана; `reason` есть у отката статуса. Отказ — исключением, как в `apply`. */
  revert(
    ctx: AiKindContext,
    line: AiUndoLine,
    reason: string,
  ): Promise<{ queued?: readonly string[] } | void>;
  /** «Сейчас» и «Вернётся» в окне; без неё — «Станет» и «Было» из таблицы. */
  cells?(line: AiUndoLine, t: Tr): [now: string, back: string];
  /** Что ещё сказать в окне: ключ словаря («Приложенные файлы останутся»). */
  note?: string;
}

/** Записанная строка, которую отменяют. */
export type AiUndoLine = Pick<
  AiProposalLineRow,
  'id' | 'entity' | 'entityId' | 'before' | 'after' | 'cells' | 'resultId'
> & { undo: AiUndoData };

export interface AiProposalKind {
  /** Код в `ai_proposals.kind`. */
  code: string;
  /** Кому: сотруднику или администратору платформы. */
  who: AiTool['who'];
  /** Действие сотрудника (П13): право, доступ роли и ждёт ли «Принять» всегда — `AI_ACTION_RULES`. */
  act?: AiAction;
  /** Раздел доступов — тот же, что у инструмента. */
  section: AiTool['section'];
  /** Кнопка-фильтр колокольчика. */
  bell: BellKind;
  /** Столбцы таблицы — ключи словаря; ячейки строк лежат в предложении. */
  head: readonly string[];
  /** Третий и четвёртый столбцы — «Было» и «Станет». */
  diff?: boolean;
  /** У администратора: ждёт «Принять» и в режиме «Делать сразу» (правка справочника). */
  always?: boolean;
  /** Решают не «Принять», а своими шагами: сообщение клиенту. */
  steps?: boolean;
  /** Можно ли записать каждую из строк сейчас: область, статус, версия записи. */
  check(ctx: AiKindContext, lines: readonly AiProposalLineRow[]): Promise<AiLineCheck[]>;
  /** Записать одну строку; отказ — исключением, как у методов API. */
  apply(ctx: AiKindContext, line: AiProposalLineRow): Promise<AiApplied>;
  /** Подсказки под таблицей: что будет после «Принять» (например, какие отчёты станут обязательны). */
  hints?(ctx: AiKindContext, lines: readonly AiProposalLineRow[]): Promise<string[]>;
  /** «Отменить изменение» (П16); нет — созданное убирают обычными действиями на его экране. */
  undo?: AiKindUndo;
  /** Ячейки для окна, если в ответ Claude и в журнал уходят скрытые: прежние телефон и почта (П15). */
  windowCells?(line: AiProposalLineRow): string[];
  /** Ячейки для окна в чате: прежние телефон и почта — словом, новые — как есть (версия 224, П1). */
  chatCells?(line: AiProposalLineRow, t: Tr): string[];
  /** Окно в чате своим текстом с абзацами вместо строк таблицы: рассылка, запрос шаблона (версия 224, П6). */
  chatText?(ctx: AiKindContext, line: AiProposalLineRow): Promise<AiChatText>;
  /** Готовый вид, «Вернуть прежний текст», «Добавить картинку» — для окна сайта. */
  extra?(ctx: AiKindContext, p: AiProposalRecord): Promise<AiProposalExtra>;
  /** «Вернуть прежний текст» записанного предложения; отказ — исключением. */
  restore?(ctx: AiKindContext, p: AiProposalRecord): Promise<void>;
  /** Одобряют только на сайте: нужна форма, второй шаг или готовый вид; ключ словаря — почему. */
  site?: string;
  /** Видят все и сразу: программе с именем Claude Code — только карточкой; ключ словаря — почему не окном. */
  cardFromCode?: string;
  /** Своими словами в ответе Claude: у нового контрагента открывается форма, а не «Было / Станет» (П15). */
  made?(draft: ProposalDraft, t: Tr): { text: string; link: string };
  /** Что открывает записанная строка. */
  open?(line: AiProposalLineRow): AiLogOpen | null;
}

/** Нет решения строки — «Принять» с ней ничего не сделает. */
export const aiProposalOver = (p: Pick<AiProposalRecord, 'state' | 'expiresAt'>, now: Date) =>
  p.state === 'done' || p.state === 'rejected' || p.expiresAt <= now;

/** Транзакция от имени того, чей это ИИ; `via` — записи получают «через ИИ». */
export async function inCallerContext<T>(
  deps: ApiDeps,
  caller: Pick<AiCaller, 'orgId' | 'userId'>,
  fn: (tx: Tx) => Promise<T>,
  { via = false }: { via?: boolean } = {},
): Promise<T> {
  return caller.orgId
    ? withOrgContext(
        deps.db,
        { orgId: caller.orgId, userId: caller.userId, ...(via ? { via: 'ai' } : {}) },
        fn,
      )
    : withUserContext(deps.db, caller.userId, async (tx) => {
        if (via) await markVia(tx, 'ai');
        return fn(tx);
      });
}

/**
 * Кто решает — из сеанса сайта: те же выключатели и доступы, что у запроса ИИ (`aiCallerByToken`), но
 * прочитанные сейчас. Подключение при этом может быть уже отключено: предложение остаётся человеку.
 */
export async function sessionCaller(
  deps: ApiDeps,
  session: Pick<AuthSession, 'orgId' | 'userId' | 'orgName' | 'login' | 'isPlatformAdmin'>,
  access: EmployeeAccess | null,
): Promise<AiCaller> {
  if (!session.orgId && !session.isPlatformAdmin) {
    return apiFail(403, 'forbidden', 'Нет права на это действие');
  }
  const { orgId, userId } = session;
  return inCallerContext(deps, { orgId, userId }, async (tx) => {
    const platform = await aiPlatformSettings(tx);
    const policy = orgId ? await getOrgPolicy(tx, orgId) : null;
    const features = orgId ? (await orgMenuSettings(tx, orgId)).features : {};
    return {
      connectionId: '',
      aiName: '',
      userId,
      orgId,
      orgName: session.orgName,
      login: session.login,
      isPlatformAdmin: !orgId && session.isPlatformAdmin,
      access,
      subClosed: orgId ? await orgAccessClosed(tx, bishkekDate(deps.clock.now())) : false,
      orgOn: policy?.aiEnabled ?? false,
      orgAccess: policy?.aiAccess ?? {},
      orgActs: policy?.aiActs ?? {},
      dayLimit: policy?.aiDayLimit ?? AI_DAY_LIMIT,
      fast: false,
      features: features as AiCaller['features'],
      platformOn: platform.enabled,
      platformAccess: platform.access,
    };
  });
}

/**
 * Тот же человек с правами и выключателями на сейчас: рассылка нескольким клиентам идёт долго, и снятое
 * посреди неё право останавливает остальное, блокировка и увольнение — тоже.
 */
export async function freshCaller(deps: ApiDeps, caller: AiCaller): Promise<AiCaller> {
  const employeeId = caller.access?.subject.employeeId;
  const access = employeeId
    ? await inCallerContext(deps, caller, async (tx) =>
        (await employeeCanSignIn(tx, employeeId)) ? loadEmployeeAccess(tx, employeeId) : null,
      )
    : null;
  return sessionCaller(deps, caller, access);
}

const kindGate = (kind: AiProposalKind) => ({
  who: kind.who,
  section: kind.section,
  write: true,
  act: kind.act,
});

/** Ждёт «Принять» и в режиме «Делать сразу»: важные действия (П14) и сообщение клиенту. */
export const alwaysAsks = (kind: Pick<AiProposalKind, 'act' | 'always'>): boolean =>
  kind.act ? AI_ACTION_RULES[kind.act].confirm !== 'mode' : (kind.always ?? false);

/** Начало суток по Бишкеку — для предела строк в день (П16). */
export const aiDayStart = (today: string): Date => new Date(`${today}T00:00:00+06:00`);

/** Сколько строк сотрудник ещё может записать через ИИ сегодня по Бишкеку; у администратора предела нет. */
async function dayRoom(
  { tx, caller, today }: AiKindContext,
  options?: { lock?: boolean },
): Promise<number> {
  if (!caller.orgId) return Infinity;
  return Math.max(0, caller.dayLimit - (await aiWrittenSince(tx, aiDayStart(today), options)));
}

/** Почему предложение этого вида сейчас не принять целиком: выключатели, право, раздел доступов. */
export const proposalStop = (
  deps: ApiDeps,
  caller: AiCaller,
  kind: AiProposalKind,
  t: Tr,
  tx?: Tx,
) => refusalOf(deps, caller, kindGate(kind), t, tx);

/** Строка журнала о решении — той же транзакцией, что и сами записи. */
export function logDecision(
  tx: Tx,
  caller: AiCaller,
  p: Pick<AiProposalRecord, 'connectionId' | 'aiName'>,
  kind: Pick<AiProposalKind, 'section'>,
  entry: Pick<
    AiLogEntry,
    'title' | 'args' | 'result' | 'rows' | 'answer' | 'open' | 'proposalId' | 'lineIds'
  >,
): Promise<void> {
  return writeAiLog(tx, {
    userName: callerName(caller),
    connectionId: p.connectionId,
    aiName: p.aiName ?? 'ИИ',
    section: kind.section,
    ...entry,
  });
}

/** Отказ методов API внутри строки — причиной строки; неожиданная ошибка уходит дальше и отменяет всё. */
export async function lineRefusal(
  err: unknown,
  t: Tr,
): Promise<{ state: 'changed' | 'failed'; why: string }> {
  if (err instanceof RecordChangedError) return { state: 'changed', why: t('ai.prop.changed') };
  if (err instanceof RecordNotFoundError) return { state: 'failed', why: t('ai.prop.gone') };
  if (err instanceof MonthClosedError) return { state: 'failed', why: err.message };
  if (err instanceof HTTPException && err.status < 500 && err.res) {
    const body = ApiError.safeParse(
      await err.res
        .clone()
        .json()
        .catch(() => null),
    );
    if (body.success) {
      const { code, message } = body.data.error;
      const key = `err.${code}`;
      const known = t(key);
      return { state: 'failed', why: known !== key ? known : message };
    }
  }
  throw err;
}

interface Applied {
  /** Записанные строки. */
  done: AiProposalLineRow[];
  /** Не записанные из отмеченных — с причиной. */
  left: { line: AiProposalLineRow; why: string }[];
  queued: string[];
  /** Предел в сутки исчерпан: эти строки ждут следующего дня. */
  held: number;
}

/**
 * Записать отмеченные строки: каждая — в своей точке сохранения, отказ одной не мешает другим. Записи берутся
 * по порядку номеров, как в массовых действиях, — две одновременные записи не ждут друг друга по кругу. Сверх
 * предела в сутки (П16) отмеченные строки остаются ждать, и предложение вместе с ними.
 */
async function applyLines(
  ctx: AiKindContext,
  kind: AiProposalKind,
  p: AiProposalRecord,
  ids: ReadonlySet<string>,
  /** Что человек видел в окне чата: не показанная там строка ждёт дальше, а не отклоняется. */
  shown?: ReadonlySet<string>,
): Promise<Applied> {
  const now = ctx.deps.clock.now();
  const waiting = p.lines.filter((l) => l.state === 'wait');
  const checks = await kind.check(ctx, waiting);
  const out: Applied = { done: [], left: [], queued: [], held: 0 };
  const marks: {
    line: AiProposalLineRow;
    state: AiLineState;
    note?: string;
    result?: string;
    undo?: AiUndoData;
  }[] = [];
  const rows = waiting.map((line, i) => ({ line, check: checks[i]! }));
  const wanted = rows.filter((r) => ids.has(r.line.id) && !r.check.why && !r.check.need);
  const room = wanted.length ? await dayRoom(ctx, { lock: true }) : 0;
  const held = new Set(wanted.slice(room).map((r) => r.line));
  const unseen = (r: (typeof rows)[number]) => !!shown && !shown.has(r.line.id) && !r.check.why;
  const later = rows.some((r) => (r.check.need && !r.check.why) || unseen(r));
  out.held = held.size;
  const order = rows.sort((a, b) => (a.line.entityId ?? '').localeCompare(b.line.entityId ?? ''));
  for (const { line, check } of order) {
    if (held.has(line)) continue;
    const picked = ids.has(line.id);
    if (check.why) {
      if (picked) out.left.push({ line, why: check.why });
      marks.push({ line, state: check.changed ? 'changed' : 'failed', note: check.why });
      continue;
    }
    if (check.need || unseen({ line, check })) continue;
    if (!picked) {
      marks.push({ line, state: 'rejected' });
      continue;
    }
    try {
      const saved = await ctx.tx.transaction((tx) => kind.apply({ ...ctx, tx }, line));
      out.queued.push(...(saved.queued ?? []));
      out.done.push({
        ...line,
        state: 'accepted',
        resultId: saved.resultId,
        cells: saved.cells ?? line.cells,
      });
      marks.push({
        line,
        state: 'accepted',
        ...(saved.resultId ? { result: saved.resultId } : {}),
        ...(saved.undo ? { undo: saved.undo } : {}),
      });
    } catch (err) {
      const refused = await lineRefusal(err, ctx.t);
      out.left.push({ line, why: refused.why });
      marks.push({ line, state: refused.state, note: refused.why });
    }
  }
  // Ничего не записано — предложение остаётся ждать: человек увидит причины и решит сам.
  if (!out.done.length) return out;
  for (const m of marks) {
    await setAiLine(ctx.tx, m.line, {
      state: m.state,
      now,
      note: m.note ?? null,
      resultId: m.result ?? null,
      undo: m.undo ?? null,
    });
  }
  await (held.size || later
    ? setAiProposal(ctx.tx, p.id, 'wait', now, { direct: false })
    : setAiProposal(ctx.tx, p.id, 'done', now));
  const ord = new Map(p.lines.map((l, i) => [l.id, i]));
  out.done.sort((a, b) => ord.get(a.id)! - ord.get(b.id)!);
  return out;
}

const appliedAnswer = (
  kind: AiProposalKind,
  p: AiProposalRecord,
  done: Applied['done'],
  t: Tr,
) => ({
  t: t('ai.prop.log.written', { n: done.length, из: p.lines.length }),
  head: kind.head.map((h) => t(h)),
  rows: done.map((l) => l.cells),
});

/** «Открыть запись» журнала: одна строка — сама запись, несколько — предложение. */
const appliedOpen = (kind: AiProposalKind, p: AiProposalRecord, done: Applied['done']): AiLogOpen =>
  (done.length === 1 ? kind.open?.(done[0]!) : null) ?? { k: 'prop', id: p.id };

export const contextOf = (deps: ApiDeps, tx: Tx, caller: AiCaller, t: Tr): AiKindContext => ({
  deps,
  tx,
  caller,
  t,
  today: bishkekDate(deps.clock.now()),
});

/** Предложение своё и нужного вида; чужое — как несуществующее. */
export async function requireProposal(
  tx: Tx,
  id: string,
  kindOf: (code: string) => AiProposalKind | undefined,
  options: { lock?: boolean } = {},
): Promise<{ p: AiProposalRecord; kind: AiProposalKind }> {
  const p = await getAiProposal(tx, id, options);
  const kind = p && kindOf(p.kind);
  if (!kind) return apiFail(404, 'ai_proposal_not_found', 'Предложение не найдено');
  return { p, kind };
}

/** «Предел на сегодня — 200 строк; ждут завтра: 12» — в окне и в ответе Claude. */
const limitWhy = (caller: AiCaller, held: number, t: Tr) =>
  t('ai.prop.limit_wait', { n: caller.dayLimit, ждут: held });

/** Решили окном в чате, а не кнопкой на сайте (версия 224, П1): какие строки человек там видел. */
export interface AiChatDecision {
  shown: readonly string[];
  seal?: string;
}

/** «Принять»: отмеченные строки. Второе нажатие ждёт первое и ничего не меняет. */
export async function acceptProposal(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
  lineIds: readonly string[],
  chat?: AiChatDecision,
): Promise<{ written: number; why: string | null; left: string[] }> {
  const t = await textsOf(deps);
  const { kind } = await inCallerContext(deps, caller, (tx) => requireProposal(tx, id, kindOf));
  if (kind.steps) return apiFail(409, 'ai_proposal_steps', 'Сообщение клиенту принимают по шагам');
  const stop = await proposalStop(deps, caller, kind, t);
  if (stop) return apiFail(403, 'ai_proposal_stop', stop);
  const { result, queued } = await inCallerContext(
    deps,
    caller,
    async (tx) => {
      const { p } = await requireProposal(tx, id, kindOf, { lock: true });
      if (aiProposalOver(p, deps.clock.now())) {
        return { result: { written: 0, why: t('ai.prop.over'), left: [] }, queued: [] };
      }
      const applied = await applyLines(
        {
          ...contextOf(deps, tx, caller, t),
          ...(chat?.seal === undefined ? {} : { seal: chat.seal }),
        },
        kind,
        p,
        new Set(lineIds),
        chat && new Set(chat.shown),
      );
      // Отмеченные, но не записанные — с причиной: в чате таблицы с причинами нет.
      const left = applied.left.map((l) => `${l.line.cells[0] ?? ''} — ${l.why}`);
      if (!applied.done.length) {
        const why = applied.held
          ? limitWhy(caller, applied.held, t)
          : (applied.left[0]?.why ?? null);
        return { result: { written: 0, why, left }, queued: [] };
      }
      await logDecision(tx, caller, p, kind, {
        title: t('ai.prop.log.title', { что: p.title }),
        args: t(chat ? 'ai.prop.log.accept_chat' : 'ai.prop.log.accept'),
        result: chat ? 'accepted_chat' : 'accepted',
        rows: applied.done.length,
        answer: appliedAnswer(kind, p, applied.done, t),
        open: appliedOpen(kind, p, applied.done),
        proposalId: p.id,
        lineIds: applied.done.map((l) => l.id),
      });
      const why = applied.held ? limitWhy(caller, applied.held, t) : null;
      return { result: { written: applied.done.length, why, left }, queued: applied.queued };
    },
    { via: true },
  );
  if (caller.orgId) await flushEvents(deps, caller.orgId, queued);
  return result;
}

/**
 * Строку сохраняют обычной формой: новый контрагент, «Сдан» с обязательным файлом (П15). Вызывать внутри
 * транзакции метода API до записи: предложение блокируется, проверяются те же выключатели, право, доступ роли и
 * предел суток, записи этой транзакции получают «через ИИ». После записи — `done` с номером записи: строка
 * закрыта как принятая, решение — в журнале; ждущих строк не осталось — закрыто и предложение.
 */
export async function takeLineByForm(
  deps: ApiDeps,
  tx: Tx,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  at: { proposalId: string; lineId: string; act: AiAction },
): Promise<{
  line: AiProposalLineRow;
  done(saved: Pick<AiApplied, 'resultId' | 'undo'>): Promise<void>;
}> {
  const t = await textsOf(deps);
  const { p, kind } = await requireProposal(tx, at.proposalId, kindOf, { lock: true });
  const line = p.lines.find((l) => l.id === at.lineId);
  if (!line || kind.act !== at.act) {
    return apiFail(404, 'ai_proposal_not_found', 'Предложение не найдено');
  }
  const stop = await proposalStop(deps, caller, kind, t, tx);
  if (stop) return apiFail(403, 'ai_proposal_stop', stop);
  const now = deps.clock.now();
  if (line.state !== 'wait' || aiProposalOver(p, now)) {
    return apiFail(409, 'ai_proposal_over', t('ai.prop.over'));
  }
  if (!(await dayRoom(contextOf(deps, tx, caller, t), { lock: true }))) {
    return apiFail(409, 'ai_day_limit', limitWhy(caller, 1, t));
  }
  await markVia(tx, 'ai');
  return {
    line,
    async done({ resultId, undo }) {
      await setAiLine(tx, line, {
        state: 'accepted',
        now,
        resultId,
        undo: undo ?? null,
      });
      const rest = p.lines.some((l) => l.id !== line.id && l.state === 'wait');
      if (!rest) await setAiProposal(tx, p.id, 'done', now);
      const accepted = { ...line, resultId };
      await logDecision(tx, caller, p, kind, {
        title: t('ai.prop.log.title', { что: p.title }),
        args: t('ai.prop.log.form'),
        result: 'accepted',
        lineIds: [line.id],
        rows: 1,
        answer: appliedAnswer(kind, p, [accepted], t),
        open: appliedOpen(kind, p, [accepted]),
        proposalId: p.id,
      });
    },
  };
}

/** «Отклонить»: ничего не записано; уже решённое не меняется — тогда `false`. */
export async function rejectProposal(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
  chat?: AiChatDecision,
): Promise<boolean> {
  const t = await textsOf(deps);
  return inCallerContext(deps, caller, async (tx) => {
    const { p, kind } = await requireProposal(tx, id, kindOf, { lock: true });
    const now = deps.clock.now();
    // Часть клиентов уже получила сообщение — отклонять поздно.
    if (aiProposalOver(p, now) || p.lines.some((l) => l.state === 'sent')) return false;
    const open = p.lines.filter((l) => l.state === 'wait' || l.state === 'text');
    // Отказ в окне чата решает только то, что человек в нём видел: остальное ждёт на сайте.
    const rest = chat ? open.filter((l) => chat.shown.includes(l.id)) : open;
    if (!rest.length) return false;
    for (const line of rest) await setAiLine(tx, line, { state: 'rejected', now });
    // Часть уже записана, а остальное ждало из-за предела в сутки: записанное остаётся.
    const some = rest.length < p.lines.length && p.lines.some((l) => l.state === 'accepted');
    const waits = rest.length < open.length;
    await setAiProposal(tx, p.id, waits ? p.state : some ? 'done' : 'rejected', now);
    await logDecision(tx, caller, p, kind, {
      title: t('ai.prop.log.title', { что: p.title }),
      args: t(
        chat ? 'ai.prop.log.reject_chat' : some ? 'ai.prop.log.reject_rest' : 'ai.prop.log.reject',
      ),
      result: 'rejected',
      answer: {
        t: some
          ? t('ai.prop.log.before', { n: p.lines.filter((l) => l.state === 'accepted').length })
          : t('ai.prop.log.nothing'),
      },
      open: { k: 'prop', id: p.id },
    });
    return true;
  });
}

/** «Вернуть прежний текст»: записанное предложение своего ИИ возвращают один раз (версия 224, П6). */
export async function restoreProposal(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
): Promise<void> {
  const t = await textsOf(deps);
  await inCallerContext(deps, caller, async (tx) => {
    await markVia(tx, 'ai_undo');
    const { p, kind } = await requireProposal(tx, id, kindOf, { lock: true });
    if (!kind.restore) return apiFail(409, 'ai_no_restore', t('ai.undo.new'));
    await kind.restore(contextOf(deps, tx, caller, t), p);
    const n = p.lines.filter((l) => l.state === 'accepted').length;
    await writeAiLog(tx, {
      userName: callerName(caller),
      connectionId: null,
      aiName: '',
      section: kind.section,
      title: t('ai.undo.log.title', { что: p.title }),
      args: t('ai.undo.log.own'),
      result: 'undone',
      rows: n,
      answer: { t: t('ai.undo.log.answer', { n }) },
      open: { k: 'prop', id: p.id },
    });
  });
}

/** Что инструмент собрал: строки и то, что не вошло. */
export interface ProposalDraft {
  title: string;
  lines: readonly AiProposalLineInput[];
  /** Спорные строки с причиной: их ИИ назовёт человеку. */
  skipped?: readonly string[];
  /** На что обратить внимание до «Принять». */
  note?: string;
}

/**
 * Положить предложение или, в режиме «Делать сразу», записать его теми же проверками, что «Принять».
 * Зовут инструменты, которые меняют (`act`): выключатели, право и доступ роли уже проверил `run-tool.ts`.
 */
export async function propose(
  ctx: Pick<AiToolContext, 'deps' | 'caller' | 't' | 'link'>,
  kind: AiProposalKind,
  draft: ProposalDraft,
): Promise<AiToolAnswer> {
  const { deps, caller, t } = ctx;
  const skipped = draft.skipped?.length
    ? t('ai.prop.skipped', { что: draft.skipped.join('; ') })
    : '';
  const note = [draft.lines.length ? draft.note : '', skipped].filter(Boolean).join('\n');
  if (!draft.lines.length) {
    return { answer: { t: t('ai.prop.nothing'), ...(note ? { x: note } : {}) }, rows: 0 };
  }
  const now = deps.clock.now();
  const fast = caller.fast && !alwaysAsks(kind);
  const make = (tx: Tx) =>
    createAiProposal(tx, {
      kind: kind.code,
      title: draft.title,
      note,
      connectionId: caller.connectionId,
      direct: fast,
      now,
      lines: draft.lines,
    });
  const link = (id: string, key: string) => [{ label: t(key), url: ctx.link(`/app?ai=${id}`) }];

  const ring = (tx: Tx, id: string) =>
    putBell(
      tx,
      [
        {
          userId: caller.userId,
          kind: kind.bell,
          event: 'ai_prop',
          target: { kind: 'ai_prop', id },
          text: t('ai.prop.bell', { что: draft.title }),
          eventKey: `ai_prop:${id}`,
        },
      ],
      now,
    );

  if (!fast) {
    const id = await inCallerContext(deps, caller, async (tx) => {
      const made = await make(tx);
      await ring(tx, made);
      return made;
    });
    const n = draft.lines.length;
    const own = kind.made?.(draft, t);
    // Включён режим «Делать сразу», а действие важное: сотрудник должен знать, почему оно всё равно ждёт.
    const must = caller.fast && alwaysAsks(kind) && !kind.steps ? t('ai.prop.made_must') : '';
    const extra = [note, must].filter(Boolean).join('\n');
    return {
      answer: {
        t:
          own?.text ??
          (kind.steps
            ? n > 1
              ? t('ai.prop.made_msgs', { n })
              : t('ai.prop.made_msg', { кто: draft.title })
            : t('ai.prop.made', { что: draft.title, n })),
        head: kind.head.map((h) => t(h)),
        rows: draft.lines.map((l) => [...l.cells]),
        ...(extra ? { x: extra } : {}),
      },
      rows: n,
      links: link(id, own?.link ?? (kind.steps ? 'ai.prop.link_msg' : 'ai.prop.link')),
      open: { k: 'prop', id },
      waits: id,
      result: 'proposal',
    };
  }

  const { id, p, applied } = await inCallerContext(
    deps,
    caller,
    async (tx) => {
      const made = await make(tx);
      const record = (await getAiProposal(tx, made, { lock: true }))!;
      const res = await applyLines(
        contextOf(deps, tx, caller, t),
        kind,
        record,
        new Set(record.lines.map((l) => l.id)),
      );
      if (res.held) {
        // Предел в сутки: не записанное ждёт человека, как обычное предложение.
        if (!res.done.length) await setAiProposal(tx, made, 'wait', now, { direct: false });
        await ring(tx, made);
      } else if (!res.done.length) {
        for (const x of res.left)
          await setAiLine(tx, x.line, { state: 'failed', now, note: x.why });
        await setAiProposal(tx, made, 'rejected', now);
      }
      return { id: made, p: record, applied: res };
    },
    { via: true },
  );
  if (caller.orgId) await flushEvents(deps, caller.orgId, applied.queued);
  if (applied.held && !applied.done.length) {
    const why = limitWhy(caller, applied.held, t);
    return {
      answer: { t: why, ...(note ? { x: note } : {}) },
      rows: 0,
      links: link(id, 'ai.prop.link'),
      open: { k: 'prop', id },
      waits: id,
      result: 'proposal',
    };
  }
  const left = applied.left.map((x) => `${x.line.cells.slice(0, 2).join(', ')} — ${x.why}`);
  if (!applied.done.length) throw new AiRefusal(t('ai.prop.fast_none', { что: left.join('; ') }));
  const more = [
    note,
    left.length ? t('ai.prop.fast_left', { что: left.join('; ') }) : '',
    applied.held ? limitWhy(caller, applied.held, t) : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    answer: {
      ...appliedAnswer(kind, p, applied.done, t),
      t: t('ai.prop.fast_done', { n: applied.done.length }),
      ...(more ? { x: more } : {}),
    },
    rows: applied.done.length,
    links: link(id, applied.held ? 'ai.prop.link' : 'ai.prop.link_done'),
    open: appliedOpen(kind, p, applied.done),
    proposalId: id,
    lineIds: applied.done.map((l) => l.id),
    result: 'direct',
  };
}

/** Предложение для окна: состояние, строки и почему какую-то из них сейчас не принять. */
/** Раздел «Учёта» у предложения: по нему журнал скрывает содержание от администратора платформы (п. У3-2). */
export const firmSection = (kind: Pick<AiProposalKind, 'section'> | undefined) =>
  kind?.section.startsWith('ma_') ? kind.section : undefined;

export async function proposalView(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
  messageOf?: (
    ctx: AiKindContext,
    p: AiProposalRecord,
  ) => Promise<Map<string, NonNullable<AiProposal['lines'][number]['message']>>>,
  /** Ячейки для окна в чате: туда прежние телефон и почта не уходят. */
  { chat = false }: { chat?: boolean } = {},
): Promise<AiProposal> {
  const t = await textsOf(deps);
  const now = deps.clock.now();
  const found = await inCallerContext(deps, caller, (tx) => requireProposal(tx, id, kindOf));
  const { kind } = found;
  const closed = await proposalStop(deps, caller, kind, t);
  const stop = aiProposalOver(found.p, now) ? null : closed;
  return inCallerContext(deps, caller, async (tx) => {
    const { p } = await requireProposal(tx, id, kindOf);
    const ctx = { ...contextOf(deps, tx, caller, t), chat };
    const waits = !aiProposalOver(p, now);
    const open = p.lines.filter((l) => l.state === 'wait' || l.state === 'text');
    const checks = waits && !stop ? await kind.check(ctx, open) : [];
    const whyOf = new Map(open.map((l, i) => [l.id, checks[i]?.why ?? null]));
    // Предел в сутки (П16): сколько строк ещё можно записать сегодня, остальные ждут завтра.
    const left = waits && !stop && !kind.steps ? await dayRoom(ctx) : Infinity;
    const free = checks.filter((c) => !c.why).length;
    const needOf = new Map(open.map((l, i) => [l.id, checks[i]?.need ?? null]));
    const hints = waits && !stop && kind.hints ? await kind.hints(ctx, open) : [];
    const extra = chat || stop ? {} : ((await kind.extra?.(ctx, p)) ?? {});
    const messages = kind.steps && messageOf ? await messageOf(ctx, p) : null;
    // Право сняли — чей Telegram подключён у клиента, больше не показываем и в прежних предложениях.
    const messageFor = (lineId: string) => {
      const m = messages?.get(lineId);
      return m ? (closed ? { ...m, recipients: [] } : m) : null;
    };
    const cellsOf = (l: AiProposalLineRow) =>
      (chat ? kind.chatCells?.(l, t) : kind.windowCells?.(l)) ?? l.cells;
    return {
      id: p.id,
      no: p.no,
      kind: p.kind,
      steps: kind.steps ?? false,
      title: p.title,
      note: p.note,
      aiName: p.aiName ?? 'ИИ',
      state: p.state !== 'done' && p.state !== 'rejected' && !waits ? 'expired' : p.state,
      direct: p.direct,
      createdAt: p.createdAt.toISOString(),
      till: bishkekDate(p.expiresAt),
      decidedAt: p.decidedAt?.toISOString() ?? null,
      stop,
      limit: free > left ? { left, max: caller.dayLimit } : null,
      hints,
      head: kind.head.map((h) => t(h)),
      diff: kind.diff ?? false,
      preview: extra.preview ?? null,
      restore: extra.restore ?? false,
      cast: extra.cast ?? null,
      table: extra.table ?? null,
      lines: p.lines.map((l) => ({
        id: l.id,
        // Телефон и почта (П15) — только у строки, которую человек сейчас может принять.
        cells: whyOf.get(l.id) === null && waits && !stop ? cellsOf(l) : l.cells,
        state: l.state,
        why: whyOf.has(l.id) && waits ? whyOf.get(l.id)! : l.note,
        need: whyOf.get(l.id) ? null : (needOf.get(l.id) ?? null),
        open: l.state === 'accepted' ? (kind.open?.(l) ?? null) : null,
        message: messageFor(l.id),
      })),
    };
  });
}

/** «до <дата>» — для «Ждут моих действий». */
export const proposalTill = (expiresAt: Date) => formatDateRu(bishkekDate(expiresAt));
