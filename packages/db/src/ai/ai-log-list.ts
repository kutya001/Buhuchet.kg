import {
  AI_ADMIN_SECTIONS,
  AI_LOG_RESULTS,
  AI_SECTIONS,
  PLATFORM_ADMIN_NAME,
  type AiLogResult,
  type ListQuery,
} from '@buhuchet/domain';
import { and, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { adminOrganizations as orgs } from '../admin/admin-orgs';
import type { Tx } from '../client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
} from '../list';
import { aiLog, type AiLogAnswer, type AiLogOpen } from '../schema';
import { textLiteral } from '../sql-text';

/*
 * Чтение журнала обращений через ИИ (доработки 25.12.2026, П7; прототип v221 `aiLogRows`): свои строки
 * сотрудника, вся организация у владельца, вся платформа в Админке. Чужую организацию отсекает RLS, а «только
 * свои» — условие `userId`: внутри организации RLS строки сотрудников не различает.
 */

const l = aiLog;

export interface AiLogScope {
  t: ListTexts;
  /** Чьи обращения; `all` — всей организации (владелец), в Админке — всей платформы. */
  userId: string | 'all';
  /** Админка: столбец «Организация», у администратора — логин. */
  admin: boolean;
}

const scopeOf = (s: AiLogScope) => (s.userId === 'all' ? undefined : eq(l.userId, s.userId));

/** Знаков ответа в ячейке Excel: больше 32 767 Excel не принимает. */
const EXCEL_CUT = 30_000;

/** Ответ одной строкой текста: текст, таблица через « · », примечание (прототип `aiAnsText`). */
const ANSWER = sql<string>`concat_ws(E'\n', nullif(${l.answer}->>'t', ''), (
  select string_agg((select string_agg(v.x, ' · ' order by v.n) from jsonb_array_elements_text(r.x) with ordinality v(x, n)), E'\n' order by r.n)
  from jsonb_array_elements(jsonb_build_array(coalesce(${l.answer}->'head', '[]'::jsonb)) || coalesce(${l.answer}->'rows', '[]'::jsonb)) with ordinality r(x, n)
  where jsonb_array_length(r.x) > 0), nullif(${l.answer}->>'x', ''))`;

const labels = (value: SQL, all: readonly (readonly [string, string])[]) =>
  sql<string>`case ${value} ${sql.join(
    all.map(([code, text]) => sql`when ${textLiteral(code)} then ${textLiteral(text)}`),
    sql` `,
  )} else ${value} end`;

/** Раздел: пустой в таблице — само подключение. */
const SECTION = sql<string>`coalesce(nullif(${l.section}, ''), 'conn')`;

/**
 * Учёт фирмы (разделы `ma_…`) администратору платформы не показывается: ни вопрос, ни условия, ни ответ — и в
 * поиске, фильтре и Excel тоже (доработки 01.01.2027, П14; прототип `aiMaHid`).
 */
const FIRM = sql`${l.section} like 'ma\\_%'`;

function expressions({ t, admin }: AiLogScope) {
  const hidden = <T>(value: SQL<T> | AnyColumn, instead: SQL): SQL<T> =>
    admin ? sql<T>`case when ${FIRM} then ${instead} else ${value} end` : sql<T>`${value}`;
  const closed = sql`${textLiteral(t('ai.log.firm_hidden'))}`;
  return {
    title: hidden<string>(
      l.title,
      labels(
        SECTION,
        AI_SECTIONS.filter((s) => s.startsWith('ma_')).map((s) => [s, t(`ai.sec.${s}`)] as const),
      ),
    ),
    args: hidden<string>(l.args, closed),
    answer: hidden<string>(ANSWER, closed),
    rows: hidden<number | null>(l.rows, sql`null::integer`),
    org: sql<string>`case when ${l.orgId} is null then ${textLiteral(t('ai.adm.platform'))} else coalesce(${orgs.name}, '') end`,
    person: admin
      ? sql<string>`case when ${l.orgId} is null then ${textLiteral(`${PLATFORM_ADMIN_NAME}, `)}::text || ${l.userName} else ${l.userName} end`
      : sql<string>`${l.userName}`,
    section: labels(SECTION, [
      ...(['conn', 'dict', 'help', 'day'] as const).map((s) => [s, t(`ai.log.sec.${s}`)] as const),
      ...AI_SECTIONS.map((s) => [s, t(`ai.sec.${s}`)] as const),
      ...AI_ADMIN_SECTIONS.map((s) => [s, t(`ai.adm.${s}`)] as const),
    ]),
  };
}

function columns(s: AiLogScope): ListColumns {
  const e = expressions(s);
  return {
    at: { type: 'datetime', label: 'ai.log.col.at', value: l.at },
    ...(s.admin && { org: { type: 'enum', label: 'ai.log.col.org', value: e.org } as const }),
    who: { type: 'enum', label: 'ai.log.col.who', value: e.person },
    ai: { type: 'enum', label: 'ai.log.col.ai', value: l.aiName },
    q: { type: 'text', label: 'ai.log.col.q', value: e.title },
    res: {
      type: 'enum',
      label: 'ai.log.col.res',
      value: l.result,
      display: labels(
        sql`${l.result}`,
        AI_LOG_RESULTS.map((r) => [r, s.t(`ai.log.res.${r}`)] as const),
      ),
    },
    sec: { type: 'enum', label: 'ai.log.col.sec', value: SECTION, display: e.section },
    rows: { type: 'int', label: 'ai.log.col.rows', value: e.rows },
    args: { type: 'text', label: 'ai.log.col.args', value: e.args },
    ans: {
      type: 'text',
      label: 'ai.log.col.ans',
      value: e.answer,
      exportDisplay: sql`left(${e.answer}, ${sql.raw(String(EXCEL_CUT))})`,
    },
  };
}

/** Равное время — новые сверху, как и весь журнал. */
const NATURAL = [sql`-${l.id}`];

const from =
  (tx: Tx): ListFrom =>
  (f) =>
    tx.select(f).from(l).leftJoin(orgs, eq(orgs.id, l.orgId)).$dynamic();

export interface AiLogListRow {
  id: number;
  at: Date;
  orgName: string;
  person: string;
  aiName: string;
  title: string;
  result: AiLogResult;
  section: string;
  rows: number | null;
  args: string;
  answer: string;
}

const fields = (s: AiLogScope) => {
  const e = expressions(s);
  return {
    id: l.id,
    at: l.at,
    orgName: e.org,
    person: e.person,
    aiName: l.aiName,
    title: e.title,
    result: l.result,
    section: e.section,
    rows: e.rows,
    args: e.args,
  };
};

/** Страница журнала; `cut` — сколько знаков ответа отдать в строке (целиком — `aiLogRecord`). */
export function listAiLog(
  tx: Tx,
  query: ListQuery,
  scope: AiLogScope,
  cut: number,
): Promise<ListPageResult<AiLogListRow>> {
  return selectListPage({
    query,
    columns: columns(scope),
    natural: NATURAL,
    defaultSort: { key: 'at', dir: 'desc' },
    scope: scopeOf(scope),
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({
          ...fields(scope),
          answer: sql<string>`left(${expressions(scope).answer}, ${sql.raw(String(Math.trunc(cut)))})`,
          ...window,
        })
        .from(l)
        .leftJoin(orgs, eq(orgs.id, l.orgId))
        .$dynamic()
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: from(tx),
  });
}

export function listAiLogValues(tx: Tx, key: string, scope: AiLogScope, q?: string) {
  return selectListValues({
    columns: columns(scope),
    key,
    scope: scopeOf(scope),
    from: from(tx),
    q,
  });
}

export function exportAiLog(tx: Tx, query: ListQuery, keys: readonly string[], scope: AiLogScope) {
  return selectListExport({
    query,
    columns: columns(scope),
    keys,
    natural: NATURAL,
    defaultSort: { key: 'at', dir: 'desc' },
    scope: scopeOf(scope),
    from: from(tx),
  });
}

/** Одно обращение целиком; чужое — как несуществующее. */
export async function aiLogRecord(
  tx: Tx,
  id: number,
  scope: AiLogScope,
): Promise<
  | (Omit<AiLogListRow, 'answer'> & {
      answer: AiLogAnswer | null;
      open: AiLogOpen | null;
      orgId: string | null;
      userId: string;
      /** Предложение и записанные строки: по ним изменение отменяют (П16). */
      proposalId: string | null;
      lineIds: string[] | null;
    })
  | undefined
> {
  const [row] = await tx
    .select({
      ...fields(scope),
      code: l.section,
      answer: l.answer,
      open: l.open,
      orgId: l.orgId,
      userId: l.userId,
      proposalId: l.proposalId,
      lineIds: l.lineIds,
    })
    .from(l)
    .leftJoin(orgs, eq(orgs.id, l.orgId))
    .where(and(eq(l.id, id), scopeOf(scope)));
  if (row && scope.admin && row.code.startsWith('ma_'))
    return { ...row, answer: { t: scope.t('ai.log.firm_hidden') }, open: null, proposalId: null };
  return row;
}
