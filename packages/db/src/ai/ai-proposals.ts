import {
  AI_PROPOSAL_DAYS,
  addDays,
  bishkekDate,
  type AiLineState,
  type AiProposalState,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, asc, count, desc, eq, gt, gte, inArray, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import {
  aiConnections,
  aiProposalLines,
  aiProposals,
  contractors,
  reports,
  reportTypes,
  type AiUndoData,
} from '../schema';

/*
 * Предложения изменений от ИИ (доработки 25.12.2026, П6, П11; миграция 0213): ИИ только кладёт сюда строки
 * «Было / Станет», записи меняет «Принять» самого человека. Работают и в организации (`withOrgContext`), и у
 * администратора платформы (`withUserContext`, организации нет): видит и решает только тот, чей это ИИ (RLS).
 */

/** Строка нового предложения. */
export interface AiProposalLineInput {
  /** Что меняет: `report`, `indicator_value`, `task`… */
  entity: string;
  /** Номер записи; у новой записи — пусто. */
  entityId: string | null;
  /** Ячейки строки так, как их увидит человек в окне: снимок на момент предложения. */
  cells: readonly string[];
  before?: Record<string, unknown> | null;
  after: Record<string, unknown>;
  /** Версия записи: другая при «Принять» — строка «изменилось». */
  baseVersion?: number | null;
}

export interface AiProposalLineRow {
  id: string;
  entity: string;
  entityId: string | null;
  cells: string[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  baseVersion: number | null;
  state: AiLineState;
  note: string | null;
  resultId: string | null;
  decidedAt: Date | null;
}

export interface AiProposalRecord {
  id: string;
  /** «Предложение № 12». */
  no: number;
  kind: string;
  title: string;
  /** Что не вошло в предложение: спорные строки с причиной. */
  note: string;
  state: AiProposalState;
  direct: boolean;
  connectionId: string | null;
  /** «Claude», «Claude, второй»; подключение удалено — null. */
  aiName: string | null;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  lines: AiProposalLineRow[];
}

/** Когда закрывается предложение без ответа: начало 7-го дня по Бишкеку. */
export const aiProposalExpires = (now: Date): Date =>
  new Date(`${addDays(bishkekDate(now), AI_PROPOSAL_DAYS)}T00:00:00+06:00`);

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export async function createAiProposal(
  tx: Tx,
  p: {
    kind: string;
    title: string;
    note?: string;
    connectionId: string | null;
    /** Режим «Делать сразу»: строки запишет тот же вызов. */
    direct?: boolean;
    now: Date;
    lines: readonly AiProposalLineInput[];
  },
): Promise<string> {
  const [row] = await tx
    .insert(aiProposals)
    .values({
      kind: p.kind,
      title: cut(p.title, 200),
      note: cut(p.note ?? '', 1000),
      connectionId: p.connectionId,
      direct: p.direct ?? false,
      createdAt: p.now,
      expiresAt: aiProposalExpires(p.now),
    })
    .returning({ id: aiProposals.id });
  await tx.insert(aiProposalLines).values(
    p.lines.map((l, i) => ({
      proposalId: row!.id,
      ord: i + 1,
      entity: l.entity,
      entityId: l.entityId,
      title: cut(l.cells[0] || '—', 300),
      before: l.before ?? null,
      after: { ...l.after, cells: l.cells },
      baseVersion: l.baseVersion ?? null,
    })),
  );
  return row!.id;
}

/**
 * Предложение со строками; `null` — нет такого или оно чужое. `lock` — до конца транзакции строку держит
 * решающий: второе «Принять» дождётся первого и увидит уже решённое предложение.
 */
export async function getAiProposal(
  tx: Tx,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<AiProposalRecord | null> {
  const query = tx.select().from(aiProposals).where(eq(aiProposals.id, id));
  const [p] = lock ? await query.for('update') : await query;
  if (!p) return null;
  const lines = await tx
    .select()
    .from(aiProposalLines)
    .where(eq(aiProposalLines.proposalId, id))
    .orderBy(asc(aiProposalLines.ord));
  const [conn] = p.connectionId
    ? await tx
        .select({ name: aiConnections.name })
        .from(aiConnections)
        .where(eq(aiConnections.id, p.connectionId))
    : [];
  return {
    id: p.id,
    no: p.no,
    kind: p.kind,
    title: p.title,
    note: p.note,
    state: p.state,
    direct: p.direct,
    connectionId: p.connectionId,
    aiName: conn?.name ?? null,
    createdAt: p.createdAt,
    expiresAt: p.expiresAt,
    decidedAt: p.decidedAt,
    lines: lines.map((l) => {
      const { cells, ...after } = l.after as { cells?: string[] };
      return {
        id: l.id,
        entity: l.entity,
        entityId: l.entityId,
        cells: cells ?? [l.title],
        before: l.before,
        after,
        baseVersion: l.baseVersion,
        state: l.state,
        note: l.note,
        resultId: l.resultId,
        decidedAt: l.decidedAt,
      };
    }),
  };
}

/** Мои предложения без ответа — для «Ждут моих действий», новые первыми; `no` — только с этим номером. */
export async function waitingAiProposals(
  tx: Tx,
  now: Date,
  no?: number,
): Promise<
  {
    id: string;
    no: number;
    kind: string;
    title: string;
    state: AiProposalState;
    expiresAt: Date;
  }[]
> {
  return tx
    .select({
      id: aiProposals.id,
      no: aiProposals.no,
      kind: aiProposals.kind,
      title: aiProposals.title,
      state: aiProposals.state,
      expiresAt: aiProposals.expiresAt,
    })
    .from(aiProposals)
    .where(
      and(
        inArray(aiProposals.state, ['wait', 'text']),
        gt(aiProposals.expiresAt, now),
        no === undefined ? undefined : eq(aiProposals.no, no),
      ),
    )
    .orderBy(desc(aiProposals.createdAt), desc(aiProposals.no))
    .limit(100);
}

/** Решение по строке. `after` — новые данные строки (принятый текст сообщения). */
export async function setAiLine(
  tx: Tx,
  line: AiProposalLineRow,
  to: {
    state: AiLineState;
    now: Date;
    note?: string | null;
    resultId?: string | null;
    /** Что было и что записано — для «Отменить изменение». */
    undo?: AiUndoData | null;
    after?: Record<string, unknown>;
  },
): Promise<void> {
  // Принятый текст дополняет данные строки: её ячейки остаются.
  await tx
    .update(aiProposalLines)
    .set({
      state: to.state,
      note: to.note ? cut(to.note, 500) : null,
      decidedAt: to.now,
      ...(to.resultId === undefined ? {} : { resultId: to.resultId }),
      ...(to.undo === undefined ? {} : { undo: to.undo }),
      ...(to.after
        ? { after: sql`${aiProposalLines.after} || ${JSON.stringify(to.after)}::jsonb` }
        : to.state !== 'wait' && to.state !== 'accepted'
          ? // Анкета нового контрагента (П15) после решения не нужна: личные данные не храним.
            { after: sql`${aiProposalLines.after} - 'draft' - 'request'` }
          : {}),
    })
    .where(eq(aiProposalLines.id, line.id));
}

export async function setAiProposal(
  tx: Tx,
  id: string,
  state: AiProposalState,
  now: Date,
  /** Режим «Делать сразу» записал не всё: остальное ждёт человека, как обычное предложение. */
  { direct }: { direct?: boolean } = {},
): Promise<void> {
  await tx
    .update(aiProposals)
    .set({
      state,
      ...(direct === undefined ? {} : { direct }),
      decidedAt: state === 'done' || state === 'rejected' ? now : null,
      version: sql`${aiProposals.version} + 1`,
    })
    .where(eq(aiProposals.id, id));
}

/**
 * Сколько строк ИИ этого человека записал с начала суток (`from`): предел считает и «Принять», и «Делать
 * сразу» (П16). `lock` — до конца транзакции: две одновременные записи не проскочат мимо предела.
 */
export async function aiWrittenSince(
  tx: Tx,
  from: Date,
  { lock = false }: { lock?: boolean } = {},
): Promise<number> {
  if (lock) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('ai_day:' || app.current_user_id()::text, 0))`,
    );
  }
  const [row] = await tx
    .select({ n: count() })
    .from(aiProposalLines)
    .where(
      and(
        eq(aiProposalLines.userId, sql`app.current_user_id()`),
        eq(aiProposalLines.state, 'accepted'),
        gte(aiProposalLines.decidedAt, from),
      ),
    );
  return row?.n ?? 0;
}

/** Контрагенты по ИНН в области сотрудника: ИИ называет клиента по ИНН из файла. */
export async function aiContractorsByInn(
  tx: Tx,
  inns: readonly string[],
  scope: SQL | undefined,
): Promise<{ id: string; name: string; inn: string; archived: boolean }[]> {
  if (!inns.length) return [];
  return tx
    .select({
      id: contractors.id,
      name: contractors.name,
      inn: contractors.inn,
      archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
    })
    .from(contractors)
    .where(and(inArray(contractors.inn, [...inns]), scope && sql`(${scope})`));
}

/**
 * Контрагенты отчётов сотрудника: свои и те, чей отчёт закреплён за ним (`reportScope` — условие на отчёт
 * области «Просматривать отчёты»; пусто — все).
 */
export const contractorsWithReports = (
  own: SQL | undefined,
  reportScope: SQL | undefined,
): SQL | undefined =>
  own &&
  reportScope &&
  sql`${own} or exists (select 1 from ${reports} where ${reports.contractorId} = ${contractors.id} and ${reportScope})`;

export interface AiSumReport {
  record: typeof reports.$inferSelect;
  typeName: string;
  typeShort: string;
  amount: Tyiyn | null;
}

/** Несданные отчёты контрагентов, у которых есть сумма к уплате: кандидаты для «Сумм к уплате». */
export async function aiSumReports(
  tx: Tx,
  where: { contractorIds: readonly string[] } | { ids: readonly string[] },
  scope: SQL | undefined,
): Promise<AiSumReport[]> {
  const ids = 'ids' in where ? where.ids : where.contractorIds;
  if (!ids.length) return [];
  const rows = await tx
    .select({ record: reports, typeName: reportTypes.name, typeShort: reportTypes.shortName })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(
      and(
        'ids' in where
          ? inArray(reports.id, [...ids])
          : and(
              inArray(reports.contractorId, [...ids]),
              inArray(reports.status, ['todo', 'in_progress', 'needs_fix']),
              inArray(reports.act, ['both', 'pay']),
              eq(reports.superseded, false),
            ),
        scope,
      ),
    )
    .orderBy(asc(reports.dueDate), asc(reports.id));
  return rows.map((r) => ({
    ...r,
    amount: r.record.amount === null ? null : Number(r.record.amount),
  }));
}
