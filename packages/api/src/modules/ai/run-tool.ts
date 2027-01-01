import {
  aiPermissionName,
  takeRateLimit,
  withOrgContext,
  withUserContext,
  writeAiLog,
  type AiCaller,
  type AiLogAnswer,
  type AiLogEntry,
  type Db,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  AI_RATE_PER_MINUTE,
  aiActionStop,
  aiAdminAccessOf,
  aiHidePersonal,
  aiSectionStop,
  aiStop,
  bishkekDate,
  formatText,
  isAiAdminSection,
  isAiSection,
  type Feature,
  type PermissionId,
} from '@buhuchet/domain';
import { queryTimedOut } from '@buhuchet/db';
import { z } from 'zod';
import type { ApiDeps } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { aiDispatch, type AppFetch } from './dispatch';
import {
  AI_STOP_KEYS,
  AiRefusal,
  AiToolError,
  sectionStopText,
  type AiTool,
  type AiToolAnswer,
  type Tr,
} from './tool';

/*
 * Один запрос ИИ от начала до конца (доработки 25.12.2026, П1, П5, П7, «Защита»): предел 30 в минуту на
 * человека, выключатели и право, раздел доступов, сам инструмент — и строка журнала с полным ответом, чем бы
 * запрос ни кончился. Инструмент без строки журнала не ответит: не записалось — ответа нет.
 */

export const AI_CALLS: RateLimit = { kind: 'ai_call', max: AI_RATE_PER_MINUTE, windowSeconds: 60 };
/** Отказов по пределу в журнал — не больше стольких в минуту: сам отказ ответится, журнал не раздуется. */
export const AI_REFUSAL_LOG: RateLimit = { kind: 'ai_call_log', max: 3, windowSeconds: 60 };

export async function textsOf(deps: ApiDeps): Promise<Tr> {
  const text = await serverTexts(deps);
  return (key, params) => formatText(text(key), params);
}

/** Имя в журнале: краткое ФИО сотрудника, у администратора платформы — логин. */
export const callerName = (caller: AiCaller) => caller.access?.shortName ?? caller.login;

export async function logAi(
  deps: ApiDeps,
  who: { orgId: string | null; userId: string },
  entry: AiLogEntry,
): Promise<void> {
  await (who.orgId
    ? withOrgContext(deps.db, { orgId: who.orgId, userId: who.userId }, (tx) =>
        writeAiLog(tx, entry),
      )
    : withUserContext(deps.db, who.userId, (tx) => writeAiLog(tx, entry)));
}

/** Почему запрос не выполнится — словами; null — можно. `db` — транзакция, если зовут внутри неё. */
export async function refusalOf(
  deps: ApiDeps,
  caller: AiCaller,
  tool: Pick<AiTool, 'who' | 'section' | 'write' | 'act'>,
  t: Tr,
  db: Db | Tx = deps.db,
): Promise<string | null> {
  if (caller.isPlatformAdmin !== (tool.who === 'admin')) return t('ai.stop.any');
  if (!caller.platformOn) return t(AI_STOP_KEYS.platform_off);
  if (caller.isPlatformAdmin) {
    // Общие инструменты («Показать предложение») раздела не имеют.
    if (!isAiAdminSection(tool.section)) return null;
    const open = aiAdminAccessOf(caller.platformAccess, tool.section);
    if (!open.read) return t('ai.stop.adm_closed', { раздел: t(`ai.adm.${tool.section}`) });
    return tool.write && !open.write
      ? t('ai.stop.adm_write', { раздел: t(`ai.adm.${tool.section}`) })
      : null;
  }
  if (!caller.access) return t('ai.stop.any');
  const stop = aiStop({
    platformOn: caller.platformOn,
    subClosed: caller.subClosed,
    orgOn: caller.orgOn,
    subject: caller.access.subject,
  });
  if (stop) return t(AI_STOP_KEYS[stop]);
  if (!isAiSection(tool.section)) return null;
  const state = {
    subject: caller.access.subject,
    roleId: caller.access.roleId,
    access: caller.orgAccess,
    acts: caller.orgActs,
    featureOn: (f: Feature) => caller.features[f],
  };
  // Инструмент сотрудника, который меняет, без действия не работает: включить его владельцу негде.
  if (tool.write && !tool.act) return t('ai.stop.any');
  const closed = tool.act ? aiActionStop(state, tool.act) : aiSectionStop(state, tool.section);
  if (!closed) return null;
  const names = await permissionNames(
    db,
    closed.why === 'no_right'
      ? [closed.permission]
      : closed.why === 'act_right'
        ? closed.permissions
        : [],
  );
  return sectionStopText(closed, tool.section, t, names, tool.act);
}

/** Названия прав из каталога — для причин отказа. По одному: зовут и внутри открытой транзакции. */
export async function permissionNames(
  db: Db | Tx,
  ids: Iterable<PermissionId>,
): Promise<(id: string) => string> {
  const names = new Map<string, string>();
  for (const id of ids) names.set(id, await aiPermissionName(db, id));
  return (id) => names.get(id) ?? id;
}

/** Знаки, ломающие таблицу ответа. */
const cell = (s: string) => s.replace(/\s+/g, ' ').replaceAll('|', '\\|');

/** Ответ для Claude: текст, таблица со ссылкой на карточку у строки, примечание и ссылки на экраны. */
export function answerText(a: AiToolAnswer, t: Tr): string {
  const { answer } = a;
  const parts: string[] = [];
  if (answer.t) parts.push(answer.t);
  if (answer.head && answer.rows?.length) {
    const linked = a.rowLinks?.some(Boolean);
    const head = linked ? [...answer.head, t('ai.col.link')] : answer.head;
    const line = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
    parts.push(
      [
        line(head),
        line(head.map(() => '---')),
        ...answer.rows.map((r, i) => line(linked ? [...r, a.rowLinks?.[i] ?? ''] : r)),
      ].join('\n'),
    );
  }
  if (answer.x) parts.push(answer.x);
  for (const l of a.links ?? []) parts.push(`${l.label}: ${l.url}`);
  return parts.join('\n\n');
}

/** Ответ для журнала: телефоны, почта и имена в Telegram скрыты при любых доступах (версия 226). */
function hiddenAnswer(a: AiLogAnswer, secrets: readonly string[], t: Tr): AiLogAnswer {
  const word = t('ai.hidden');
  const hide = (text: string) =>
    aiHidePersonal(
      secrets.reduce((s, x) => (x ? s.replaceAll(x, word) : s), text),
      word,
    );
  return {
    ...a,
    ...(a.t && { t: hide(a.t) }),
    ...(a.rows && { rows: a.rows.map((r) => r.map(hide)) }),
    ...(a.x && { x: hide(a.x) }),
  };
}

export async function runAiTool(
  deps: ApiDeps,
  fetchApp: AppFetch,
  caller: AiCaller,
  tool: AiTool,
  given: Record<string, unknown>,
): Promise<{ text: string; failed: boolean; waits?: string }> {
  const t = await textsOf(deps);
  // Условия проверяются здесь, а не библиотекой MCP: и такой запрос считается в пределе и пишется в журнал.
  const parsed = tool.input.safeParse(given);
  const wrong = parsed.success
    ? ''
    : [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].filter(Boolean).join(', ');
  const started = performance.now();
  const base = {
    userName: callerName(caller),
    connectionId: caller.connectionId,
    aiName: caller.aiName,
    section: tool.section,
    tool: tool.name,
    title: t(tool.title),
    args: parsed.success
      ? tool.describe(parsed.data, t)
      : t('ai.args.wrong', { поля: wrong.slice(0, 200) }),
  };
  const finish = async (
    result: AiLogEntry['result'],
    text: string,
    answer: AiLogAnswer,
    more: Pick<AiLogEntry, 'rows' | 'open' | 'proposalId' | 'lineIds'> & { section?: string } = {},
    secrets: readonly string[] = [],
  ) => {
    const adm = caller.isPlatformAdmin;
    await logAi(deps, caller, {
      ...base,
      args: adm ? aiHidePersonal(base.args, t('ai.hidden')) : base.args,
      result,
      answer: adm ? hiddenAnswer(answer, secrets, t) : answer,
      ms: Math.round(performance.now() - started),
      ...more,
      section: more.section ?? base.section,
    });
    return { text, failed: result === 'refused' || result === 'error' };
  };

  const take = await takeRateLimit(deps.db, AI_CALLS, caller.userId);
  if (!take.ok) {
    const text = t('ai.stop.rate', { n: AI_RATE_PER_MINUTE });
    const room = await takeRateLimit(deps.db, AI_REFUSAL_LOG, caller.userId);
    return room.ok ? finish('refused', text, { t: text }) : { text, failed: true };
  }
  const refusal = await refusalOf(deps, caller, tool, t);
  if (refusal) return finish('refused', refusal, { t: refusal });
  if (!parsed.success) {
    const text = [t('ai.err.args'), z.prettifyError(parsed.error).slice(0, 1000)].join('\n');
    return finish('error', text, { t: text });
  }

  let out: AiToolAnswer;
  try {
    const site = new URL(deps.config.APP_BASE_URL).origin;
    out = await tool.run(parsed.data, {
      deps,
      caller,
      t,
      today: bishkekDate(deps.clock.now()),
      link: (path) => `${site}${path}`,
      ...aiDispatch(deps, fetchApp, caller, t),
    });
  } catch (err) {
    if (err instanceof AiRefusal) return finish('refused', err.message, { t: err.message });
    if (err instanceof AiToolError) return finish('error', err.message, { t: err.message });
    if (!queryTimedOut(err)) {
      deps.logger.error({ err, tool: tool.name }, 'ошибка инструмента ИИ');
      await deps.errors?.capture(err, { method: 'AI', path: tool.name, requestId: '' });
    }
    const text = t('ai.err.failed');
    return finish('error', text, { t: text });
  }
  const done = await finish(
    out.result ?? 'answer',
    answerText(out, t),
    out.logged ?? out.answer,
    {
      rows: out.rows ?? null,
      open: out.open ?? null,
      proposalId: out.proposalId ?? null,
      lineIds: out.lineIds,
      section: out.logSection,
    },
    out.secrets,
  );
  // Предложение ждёт решения: его можно показать окном в чате (`chat-approve.ts`).
  return out.waits ? { ...done, waits: out.waits } : done;
}
