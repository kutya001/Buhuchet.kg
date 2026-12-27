import type { AiToolContext, Tr } from '../tool';
import { moment, visible } from './admin-common';

/*
 * «История» карточек Админки для ИИ (версия 224, П6): те же записи, что на вкладке, короче экрана — кто, что
 * изменил и какие поля. Телефонов и почты «было → стало» нет: их не показывает и экран. ОТКЛОНЕНИЕ: docs/deviations.md#О-249
 */

interface HistoryEntry {
  at: string;
  actor: string | null;
  actorAdmin: boolean;
  entity: string;
  action: string;
  changes: readonly { field: string; from?: unknown; to?: unknown }[];
  reason: string | null;
}

/** Последних записей истории в одном ответе. */
export const HISTORY_ROWS = 30;

const ENTITIES = new Set([
  'organization',
  'org_settings',
  'role',
  'subscription',
  'user',
  'employee',
]);
/** Поля, у которых экран показывает «было → стало»; у остальных — только название. */
const VALUED = new Set([
  'name',
  'fullName',
  'shortName',
  'login',
  'inn',
  'roleName',
  'slug',
  'head',
]);
const PRIVATE = new Set(['phone', 'email', 'address', 'telegram', 'passwordHash']);

/** «loginLocked» — ключ `login_locked`; подписи — тех же экранов. */
function fieldLabel(field: string, t: Tr): string {
  const snake = field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  const known = { roleId: 'role', roleName: 'role', passwordHash: 'password' }[field] ?? snake;
  for (const key of [`accounts.card.hist.field.${known}`, `orgs.card.hist.field.${known}`]) {
    const text = t(key);
    if (text !== key) return text;
  }
  return t('ai.hist.other');
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

export function historyText(h: HistoryEntry, t: Tr): string {
  const what = t(`ai.hist.${ENTITIES.has(h.entity) ? h.entity : 'record'}`);
  const status = h.changes.find((c) => c.field === 'status');
  const why = str(h.changes.find((c) => c.field === 'blockedReason')?.to);
  if (h.entity === 'organization' && status) {
    const state = t(status.to === 'blocked' ? 'ai.hist.blocked' : 'ai.hist.unblocked');
    return [`${what}: ${state}`, why].filter(Boolean).join(', ');
  }
  if (h.reason) return h.reason;
  if (h.action === 'create') return `${what}: ${t('ai.hist.created')}`;
  if (h.action === 'delete') return `${what}: ${t('ai.hist.deleted')}`;
  const parts = h.changes.map((c) => {
    const label = fieldLabel(c.field, t);
    const to = VALUED.has(c.field) && !PRIVATE.has(c.field) ? str(c.to) : null;
    return to ? `${label} ${str(c.from) ?? '—'} → ${to}` : label;
  });
  return `${what}: ${t('ai.hist.changed')}${parts.length ? ` (${[...new Set(parts)].join('; ')})` : ''}`;
}

/** Строка таблицы «Когда, Кто, Что». */
export const historyRow = (
  h: HistoryEntry,
  ctx: Pick<AiToolContext, 'caller' | 't'>,
): [string, string, string] => [
  moment(h.at),
  h.actor ?? ctx.t(h.actorAdmin ? 'accounts.card.hist.admin' : 'status.system'),
  visible(ctx)(historyText(h, ctx.t)),
];
