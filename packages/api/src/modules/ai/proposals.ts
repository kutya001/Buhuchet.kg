import {
  aiPlatformSettings,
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
  type EmployeeAccess,
  type Tx,
  loadEmployeeAccess,
} from '@buhuchet/db';
import {
  bishkekDate,
  formatDateRu,
  RecordChangedError,
  RecordNotFoundError,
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
}

export interface AiLineCheck {
  /** Почему строку сейчас записать нельзя — словами; `null` — можно. */
  why: string | null;
  /** Запись изменили после предложения. */
  changed?: boolean;
}

export interface AiProposalKind {
  /** Код в `ai_proposals.kind`. */
  code: string;
  /** Кому: сотруднику или администратору платформы. */
  who: AiTool['who'];
  /** Раздел доступов — тот же, что у инструмента. */
  section: AiTool['section'];
  /** Кнопка-фильтр колокольчика. */
  bell: BellKind;
  /** Столбцы таблицы — ключи словаря; ячейки строк лежат в предложении. */
  head: readonly string[];
  /** Третий и четвёртый столбцы — «Было» и «Станет». */
  diff?: boolean;
  /** Ждёт «Принять» и в режиме «Делать сразу» (сообщение клиенту, правка справочника). */
  always?: boolean;
  /** Решают не «Принять», а своими шагами: сообщение клиенту. */
  steps?: boolean;
  /** Можно ли записать каждую из строк сейчас: область, статус, версия записи. */
  check(ctx: AiKindContext, lines: readonly AiProposalLineRow[]): Promise<AiLineCheck[]>;
  /** Записать одну строку; отказ — исключением, как у методов API. */
  apply(
    ctx: AiKindContext,
    line: AiProposalLineRow,
  ): Promise<{ resultId: string | null; queued?: readonly string[] }>;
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
});

/** Почему предложение этого вида сейчас не принять целиком: выключатели, право, раздел доступов. */
export const proposalStop = (deps: ApiDeps, caller: AiCaller, kind: AiProposalKind, t: Tr) =>
  refusalOf(deps, caller, kindGate(kind), t);

/** Строка журнала о решении — той же транзакцией, что и сами записи. */
export function logDecision(
  tx: Tx,
  caller: AiCaller,
  p: Pick<AiProposalRecord, 'connectionId' | 'aiName'>,
  kind: Pick<AiProposalKind, 'section'>,
  entry: Pick<AiLogEntry, 'title' | 'args' | 'result' | 'rows' | 'answer' | 'open'>,
): Promise<void> {
  return writeAiLog(tx, {
    userName: callerName(caller),
    connectionId: p.connectionId,
    aiName: p.aiName ?? 'Claude',
    section: kind.section,
    ...entry,
  });
}

/** Отказ методов API внутри строки — причиной строки; неожиданная ошибка уходит дальше и отменяет всё. */
async function lineRefusal(
  err: unknown,
  t: Tr,
): Promise<{ state: 'changed' | 'failed'; why: string }> {
  if (err instanceof RecordChangedError) return { state: 'changed', why: t('ai.prop.changed') };
  if (err instanceof RecordNotFoundError) return { state: 'failed', why: t('ai.prop.gone') };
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
}

/**
 * Записать отмеченные строки: каждая — в своей точке сохранения, отказ одной не мешает другим. Записи берутся
 * по порядку номеров, как в массовых действиях, — две одновременные записи не ждут друг друга по кругу.
 */
async function applyLines(
  ctx: AiKindContext,
  kind: AiProposalKind,
  p: AiProposalRecord,
  ids: ReadonlySet<string>,
): Promise<Applied> {
  const now = ctx.deps.clock.now();
  const checks = await kind.check(ctx, p.lines);
  const out: Applied = { done: [], left: [], queued: [] };
  const marks: { line: AiProposalLineRow; state: AiLineState; note?: string; result?: string }[] =
    [];
  const order = p.lines
    .map((line, i) => ({ line, check: checks[i]! }))
    .sort((a, b) => (a.line.entityId ?? '').localeCompare(b.line.entityId ?? ''));
  for (const { line, check } of order) {
    const picked = ids.has(line.id);
    if (check.why) {
      if (picked) out.left.push({ line, why: check.why });
      marks.push({ line, state: check.changed ? 'changed' : 'failed', note: check.why });
      continue;
    }
    if (!picked) {
      marks.push({ line, state: 'rejected' });
      continue;
    }
    try {
      const saved = await ctx.tx.transaction((tx) => kind.apply({ ...ctx, tx }, line));
      out.queued.push(...(saved.queued ?? []));
      out.done.push({ ...line, state: 'accepted', resultId: saved.resultId });
      marks.push({
        line,
        state: 'accepted',
        ...(saved.resultId ? { result: saved.resultId } : {}),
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
    });
  }
  await setAiProposal(ctx.tx, p.id, 'done', now);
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

const contextOf = (deps: ApiDeps, tx: Tx, caller: AiCaller, t: Tr): AiKindContext => ({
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

/** «Принять»: отмеченные строки. Второе нажатие ждёт первое и ничего не меняет. */
export async function acceptProposal(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
  lineIds: readonly string[],
): Promise<{ written: number; why: string | null }> {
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
        return { result: { written: 0, why: t('ai.prop.over') }, queued: [] };
      }
      const applied = await applyLines(contextOf(deps, tx, caller, t), kind, p, new Set(lineIds));
      if (!applied.done.length) {
        return { result: { written: 0, why: applied.left[0]?.why ?? null }, queued: [] };
      }
      await logDecision(tx, caller, p, kind, {
        title: t('ai.prop.log.title', { что: p.title }),
        args: t('ai.prop.log.accept'),
        result: 'accepted',
        rows: applied.done.length,
        answer: appliedAnswer(kind, p, applied.done, t),
        open: appliedOpen(kind, p, applied.done),
      });
      return { result: { written: applied.done.length, why: null }, queued: applied.queued };
    },
    { via: true },
  );
  if (caller.orgId) await flushEvents(deps, caller.orgId, queued);
  return result;
}

/** «Отклонить»: ничего не записано; уже решённое не меняется. */
export async function rejectProposal(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
): Promise<void> {
  const t = await textsOf(deps);
  await inCallerContext(deps, caller, async (tx) => {
    const { p, kind } = await requireProposal(tx, id, kindOf, { lock: true });
    const now = deps.clock.now();
    // Часть клиентов уже получила сообщение — отклонять поздно.
    if (aiProposalOver(p, now) || p.lines.some((l) => l.state === 'sent')) return;
    for (const line of p.lines) await setAiLine(tx, line, { state: 'rejected', now });
    await setAiProposal(tx, p.id, 'rejected', now);
    await logDecision(tx, caller, p, kind, {
      title: t('ai.prop.log.title', { что: p.title }),
      args: t('ai.prop.log.reject'),
      result: 'rejected',
      answer: { t: t('ai.prop.log.nothing') },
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
 * Зовут инструменты с `write: true`: выключатели и раздел доступов уже проверил `run-tool.ts`.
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
  const fast = caller.fast && !kind.always;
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

  if (!fast) {
    const id = await inCallerContext(deps, caller, async (tx) => {
      const made = await make(tx);
      await putBell(
        tx,
        [
          {
            userId: caller.userId,
            kind: kind.bell,
            event: 'ai_prop',
            target: { kind: 'ai_prop', id: made },
            text: t('ai.prop.bell', { что: draft.title }),
            eventKey: `ai_prop:${made}`,
          },
        ],
        now,
      );
      return made;
    });
    const n = draft.lines.length;
    return {
      answer: {
        t: kind.steps
          ? n > 1
            ? t('ai.prop.made_msgs', { n })
            : t('ai.prop.made_msg', { кто: draft.title })
          : t('ai.prop.made', { что: draft.title, n }),
        head: kind.head.map((h) => t(h)),
        rows: draft.lines.map((l) => [...l.cells]),
        ...(note ? { x: note } : {}),
      },
      rows: n,
      links: link(id, kind.steps ? 'ai.prop.link_msg' : 'ai.prop.link'),
      open: { k: 'prop', id },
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
      if (!res.done.length) {
        for (const x of res.left)
          await setAiLine(tx, x.line, { state: 'failed', now, note: x.why });
        await setAiProposal(tx, made, 'rejected', now);
      }
      return { id: made, p: record, applied: res };
    },
    { via: true },
  );
  if (caller.orgId) await flushEvents(deps, caller.orgId, applied.queued);
  const left = applied.left.map((x) => `${x.line.cells.slice(0, 2).join(', ')} — ${x.why}`);
  if (!applied.done.length) throw new AiRefusal(t('ai.prop.fast_none', { что: left.join('; ') }));
  const more = [note, left.length ? t('ai.prop.fast_left', { что: left.join('; ') }) : '']
    .filter(Boolean)
    .join('\n');
  return {
    answer: {
      ...appliedAnswer(kind, p, applied.done, t),
      t: t('ai.prop.fast_done', { n: applied.done.length }),
      ...(more ? { x: more } : {}),
    },
    rows: applied.done.length,
    links: link(id, 'ai.prop.link_done'),
    open: appliedOpen(kind, p, applied.done),
    result: 'direct',
  };
}

/** Предложение для окна: состояние, строки и почему какую-то из них сейчас не принять. */
export async function proposalView(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: (code: string) => AiProposalKind | undefined,
  id: string,
  messageOf?: (
    ctx: AiKindContext,
    p: AiProposalRecord,
  ) => Promise<Map<string, NonNullable<AiProposal['lines'][number]['message']>>>,
): Promise<AiProposal> {
  const t = await textsOf(deps);
  const now = deps.clock.now();
  const found = await inCallerContext(deps, caller, (tx) => requireProposal(tx, id, kindOf));
  const { kind } = found;
  const closed = await proposalStop(deps, caller, kind, t);
  const stop = aiProposalOver(found.p, now) ? null : closed;
  return inCallerContext(deps, caller, async (tx) => {
    const { p } = await requireProposal(tx, id, kindOf);
    const ctx = contextOf(deps, tx, caller, t);
    const waits = !aiProposalOver(p, now);
    const checks = waits && !stop ? await kind.check(ctx, p.lines) : [];
    const messages = kind.steps && messageOf ? await messageOf(ctx, p) : null;
    // Право сняли — чей Telegram подключён у клиента, больше не показываем и в прежних предложениях.
    const messageFor = (lineId: string) => {
      const m = messages?.get(lineId);
      return m ? (closed ? { ...m, recipients: [] } : m) : null;
    };
    return {
      id: p.id,
      kind: p.kind,
      steps: kind.steps ?? false,
      title: p.title,
      note: p.note,
      aiName: p.aiName ?? 'Claude',
      state: p.state !== 'done' && p.state !== 'rejected' && !waits ? 'expired' : p.state,
      direct: p.direct,
      createdAt: p.createdAt.toISOString(),
      till: bishkekDate(p.expiresAt),
      decidedAt: p.decidedAt?.toISOString() ?? null,
      stop,
      head: kind.head.map((h) => t(h)),
      diff: kind.diff ?? false,
      lines: p.lines.map((l, i) => ({
        id: l.id,
        cells: l.cells,
        state: l.state,
        why: waits ? (checks[i]?.why ?? null) : l.note,
        open: l.state === 'accepted' ? (kind.open?.(l) ?? null) : null,
        message: messageFor(l.id),
      })),
    };
  });
}

/** «до <дата>» — для «Ждут моих действий». */
export const proposalTill = (expiresAt: Date) => formatDateRu(bishkekDate(expiresAt));
