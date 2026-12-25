import { hasPermission, type AccessSubject } from '../roles/access';
import type { Feature, PermissionId } from '../roles/permissions';

/*
 * Подключение ИИ (доработки 25.12.2026; прототип v221 `modules/ai.js`): сотрудник подключает к платформе свой
 * Claude, и тот спрашивает и предлагает изменения только в пределах прав сотрудника и доступов, которые
 * оставил владелец. Здесь — правила без базы: разделы, доступы, причины отказа, сроки и пределы.
 */

/** Без запросов столько дней подключение закрывается: сотрудник и администратор платформы (П4, П12). */
export const AI_IDLE_DAYS = 90;
export const AI_IDLE_DAYS_ADMIN = 30;
/** Предложение без ответа закрывается через столько дней (П6). */
export const AI_PROPOSAL_DAYS = 7;
/** Запросов в минуту на человека по всем его подключениям («Защита»). */
export const AI_RATE_PER_MINUTE = 30;
/** Строк на одной странице ответа (П5). */
export const AI_PAGE_SIZE = 50;
/** Журнал с полными ответами хранится год (П7). */
export const AI_LOG_KEEP_DAYS = 365;
/** Действующих подключений у одного человека: рабочий Claude, личный и запас. */
export const AI_CONNECTIONS_MAX = 5;
/** Код входа — 5 минут; токен доступа — час; токен продления живёт столько же, сколько подключение. */
export const AI_CODE_MINUTES = 5;
export const AI_ACCESS_MINUTES = 60;
/** Ответ на продление мог не дойти: прежний токен продления повторно принимается столько секунд. */
export const AI_REFRESH_GRACE_SECONDS = 60;

/** Разделы таблицы доступов (П1; прототип `AI_SECS`), в порядке таблицы. */
export const AI_SECTIONS = ['rep', 'cps', 'pay', 'tasks', 'fin', 'fee', 'kpi', 'msg'] as const;
export type AiSection = (typeof AI_SECTIONS)[number];
export const isAiSection = (v: string): v is AiSection =>
  (AI_SECTIONS as readonly string[]).includes(v);

interface AiSectionRule {
  /** Право экрана; нет — раздел виден каждому сотруднику. */
  read?: PermissionId;
  /** Модуль учётной политики; выключен — раздела нет. */
  feature?: Feature;
  /** Право на изменение; нет — в разделе ИИ ничего не меняет. */
  write?: PermissionId;
}

export const AI_SECTION_RULES: Readonly<Record<AiSection, AiSectionRule>> = {
  rep: { read: 'repView', write: 'changeSum' },
  cps: { read: 'cpView' },
  pay: { read: 'repView' },
  tasks: { feature: 'tasks', write: 'tasksCreate' },
  fin: { read: 'finView', feature: 'taxpay' },
  fee: { read: 'fee', feature: 'fee' },
  kpi: { read: 'kpiView', feature: 'indicators', write: 'kpiEdit' },
  msg: { read: 'cpPage', feature: 'cppage', write: 'cpPage' },
};

/** Разделы, где ИИ может предлагать изменения. */
export const aiCanWriteSection = (section: AiSection) =>
  AI_SECTION_RULES[section].write !== undefined;

/** Настройка владельца: `all` — все роли, иначе номер роли; нет записи — открыто (прототип `ORG.aiAcc`). */
export type AiAccessRow = Partial<Record<AiSection, { r: boolean; w: boolean }>>;
export type AiAccess = Record<string, AiAccessRow>;
export const AI_ACCESS_ALL = 'all';

/** Что открыто роли: своя настройка роли важнее общей; без «Читать» нет и «Предлагать изменения». */
export function aiAccessOf(access: AiAccess, roleId: string, section: AiSection) {
  const row = (Object.hasOwn(access, roleId) ? access[roleId] : access[AI_ACCESS_ALL])?.[section];
  const read = row?.r !== false;
  return { read, write: read && row?.w !== false && aiCanWriteSection(section) };
}

/**
 * Переключатель таблицы «Что доступно ИИ» (прототип `aiAccSet`): первая правка для роли начинается с копии
 * общей настройки; выключенное «Читать» выключает и «Предлагать изменения».
 */
export function withAiAccess(
  access: AiAccess,
  key: string,
  section: AiSection,
  what: 'r' | 'w',
  on: boolean,
): AiAccess {
  const base = (Object.hasOwn(access, key) ? access[key] : access[AI_ACCESS_ALL]) ?? {};
  const row = { ...(base[section] ?? { r: true, w: true }), [what]: on };
  return { ...access, [key]: { ...base, [section]: row } };
}

/** Чем отличаются две настройки — строки истории; `reset` — роль снова как все. */
export type AiAccessChange =
  { key: string; reset: true } | { key: string; section: AiSection; what: 'r' | 'w'; on: boolean };

export function aiAccessChanges(from: AiAccess, to: AiAccess): AiAccessChange[] {
  const out: AiAccessChange[] = [];
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key !== AI_ACCESS_ALL && !Object.hasOwn(to, key)) {
      out.push({ key, reset: true });
      continue;
    }
    const was = Object.hasOwn(from, key) ? from[key] : from[AI_ACCESS_ALL];
    for (const section of AI_SECTIONS)
      for (const what of ['r', 'w'] as const) {
        const on = to[key]?.[section]?.[what] !== false;
        if (on !== (was?.[section]?.[what] !== false)) out.push({ key, section, what, on });
      }
  }
  return out;
}

/** Почему подключение не отвечает целиком (прототип `aiWhy`). */
export type AiStop = 'platform_off' | 'sub_closed' | 'org_off' | 'no_right';

/** Право «Подключать свой ИИ» — 48-е, выдаёт только владелец (П2). */
export const AI_PERMISSION = 'aiOwn' satisfies PermissionId;

export function aiStop(state: {
  platformOn: boolean;
  subClosed: boolean;
  orgOn: boolean;
  subject: AccessSubject;
}): AiStop | null {
  if (!state.platformOn) return 'platform_off';
  if (state.subClosed) return 'sub_closed';
  if (!state.orgOn) return 'org_off';
  return hasPermission(state.subject, AI_PERMISSION) ? null : 'no_right';
}

/** Почему раздел закрыт (прототип `aiSecWhy`): право — с названием, чтобы ИИ сказал, что попросить. */
export type AiSectionStop =
  | { why: 'feature_off' }
  | { why: 'no_right'; permission: PermissionId }
  | { why: 'closed' }
  | { why: 'read_only' }
  | { why: 'write_closed' };

export function aiSectionStop(
  state: {
    subject: AccessSubject;
    roleId: string;
    access: AiAccess;
    featureOn: (feature: Feature) => boolean;
  },
  section: AiSection,
  write = false,
): AiSectionStop | null {
  const rule = AI_SECTION_RULES[section];
  if (rule.feature && !state.featureOn(rule.feature)) return { why: 'feature_off' };
  if (rule.read && !hasPermission(state.subject, rule.read)) {
    return { why: 'no_right', permission: rule.read };
  }
  const open = aiAccessOf(state.access, state.roleId, section);
  if (!open.read) return { why: 'closed' };
  if (!write) return null;
  if (!rule.write) return { why: 'read_only' };
  if (!hasPermission(state.subject, rule.write)) {
    return { why: 'no_right', permission: rule.write };
  }
  return open.write ? null : { why: 'write_closed' };
}

/** Итог обращения в журнале (прототип `AI_RES`). */
export const AI_LOG_RESULTS = [
  'answer',
  'refused',
  'error',
  'proposal',
  'accepted',
  'rejected',
  'direct',
  'sent',
  'connected',
  'disconnected',
] as const;
export type AiLogResult = (typeof AI_LOG_RESULTS)[number];

/** Почему подключение закрыто. `reuse` — старый код входа или токен продления предъявили второй раз. */
export const AI_CLOSE_REASONS = [
  'self',
  'owner',
  'admin',
  'idle',
  'password',
  'blocked',
  'not_me',
  'reuse',
] as const;
export type AiCloseReason = (typeof AI_CLOSE_REASONS)[number];

/** Состояния предложения (П6, П11): `text` — текст клиенту принят, отправка ждёт. */
export const AI_PROPOSAL_STATES = ['wait', 'text', 'done', 'rejected'] as const;
export type AiProposalState = (typeof AI_PROPOSAL_STATES)[number];
/** Состояния строки: `changed` — запись изменили после предложения, `failed` — не прошла проверку. */
export const AI_LINE_STATES = [
  'wait',
  'text',
  'accepted',
  'rejected',
  'changed',
  'failed',
  'sent',
  'copied',
] as const;
export type AiLineState = (typeof AI_LINE_STATES)[number];
