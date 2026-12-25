import { formatSomWithUnit, type OwnerPreviousMode } from '@buhuchet/domain';
import type { OwnerChangeInfo } from '@buhuchet/shared';
import type { Translate } from '../l10n/translate';

/*
 * Окно «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип admin/owner-change.js): что ввёл
 * администратор и строки окна подтверждения «Проверьте смену владельца».
 */

export interface OwnerChangeDraft {
  /** Новый владелец: сотрудник организации или новый человек. */
  mode: 'employee' | 'new';
  employeeId: string;
  fullName: string;
  login: string;
  previous: OwnerPreviousMode | null;
  roleId: string;
  reason: string;
  /** null — флажок «Отозвать» не трогали: он следует за выбором для прежнего владельца. */
  revoke: boolean | null;
  setHead: boolean;
}

/** Сколько действующих токенов и ссылок выдал владелец: нет ни одного — флажка «Отозвать» нет. */
export const issuedCount = (info: OwnerChangeInfo) => info.issued.tokens + info.issued.links;

/** «Отозвать токены и ссылки»: при «Отключить» включено, при «Оставить сотрудником» — нет (В4). */
export const revokeOn = (info: OwnerChangeInfo, d: OwnerChangeDraft) =>
  issuedCount(info) > 0 && (d.revoke ?? d.previous === 'off');

/** Кто станет владельцем: ФИО и логин. */
export function nextOwner(info: OwnerChangeInfo, d: OwnerChangeDraft) {
  if (d.mode === 'new')
    return {
      fullName: d.fullName.trim().replace(/\s+/g, ' '),
      login: d.login.trim().toLowerCase(),
    };
  const e = info.staff.find((s) => s.employeeId === d.employeeId);
  return { fullName: e?.fullName ?? '', login: e?.login ?? '' };
}

/** Последствия смены — списком в окне подтверждения (прототип `ownerConfirm`, `list`). */
export function ownerChangeLines(
  t: Translate,
  info: OwnerChangeInfo,
  d: OwnerChangeDraft,
): { key: string; text: string }[] {
  const off = d.previous === 'off';
  const role = info.roles.find((r) => r.id === d.roleId)?.name ?? '';
  const next = d.mode === 'employee' ? info.staff.find((s) => s.employeeId === d.employeeId) : null;
  const kind = next ? 'employee' : 'new';
  const issued = issuedCount(info);
  const h = info.held;
  return [
    {
      key: 'previous',
      text: t(off ? 'orgs.owner.line.off' : 'orgs.owner.line.keep', {
        name: info.owner.fullName,
        role,
      }),
    },
    ...(off
      ? [
          {
            key: 'held',
            text: t('orgs.owner.line.held', { ...h, money: formatSomWithUnit(h.money) }),
          },
        ]
      : []),
    {
      key: 'sessions',
      text: t(`orgs.owner.line.sessions_${kind}`, {
        n: info.owner.sessions + (next?.sessions ?? 0),
      }),
    },
    { key: 'ai', text: t(`orgs.owner.line.ai_${kind}`, { n: info.owner.ai + (next?.ai ?? 0) }) },
    ...(issued
      ? [
          {
            key: 'issued',
            text: revokeOn(info, d)
              ? t('orgs.owner.line.revoked', info.issued)
              : t('orgs.owner.line.kept', { n: issued }),
          },
        ]
      : []),
    {
      key: 'telegram',
      text: t(info.owner.telegram ? 'orgs.owner.line.tg' : 'orgs.owner.line.no_tg'),
    },
  ];
}
