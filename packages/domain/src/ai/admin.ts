/*
 * ИИ администратора платформы (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`): свой набор
 * функций и свои доступы по разделам Админки. Подтвердить оплату, изменить цены, создать, заблокировать или
 * удалить организацию, сбросить пароль, закрыть сеансы, разослать и опубликовать ИИ не может: таких функций нет.
 */

/** Разделы таблицы «Что доступно ИИ администратора» (прототип `AIA_SECS`), в порядке таблицы. */
export const AI_ADMIN_SECTIONS = [
  'orgs',
  'leads',
  'subs',
  'reqs',
  'runs',
  'store',
  'dicts',
  'kb',
  'docs',
  'log',
] as const;
export type AiAdminSection = (typeof AI_ADMIN_SECTIONS)[number];

/** Разделы, где ИИ может предлагать изменения. */
export const AI_ADMIN_WRITE: ReadonlySet<AiAdminSection> = new Set([
  'leads',
  'reqs',
  'dicts',
  'kb',
]);

export type AiAdminAccess = Partial<Record<AiAdminSection, { r: boolean; w: boolean }>>;

/** Что открыто: записи нет — открыто; без «Читать» нет и «Предлагать изменения» (прототип `aiaAcc`). */
export function aiAdminAccessOf(access: AiAdminAccess, section: AiAdminSection) {
  const row = access[section];
  const read = row?.r !== false;
  return { read, write: read && row?.w !== false && AI_ADMIN_WRITE.has(section) };
}
