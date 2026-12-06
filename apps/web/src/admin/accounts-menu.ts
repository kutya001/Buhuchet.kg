import { accountActionRefusal } from '@buhuchet/domain';
import type { AdminUser } from '@buhuchet/shared';
import type { ActionEntry, ActionItem } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';

/** Что делают пункты меню учётной записи. */
export interface AccountMenuRun {
  /** «Открыть карточку» — первым пунктом меню строки списка; в шапке карточки его нет. */
  open?: (u: AdminUser) => void;
  resetPassword: (u: AdminUser) => void;
  /** «Завершить сеансы» — только у другого администратора платформы (П17). */
  endSessions: (u: AdminUser) => void;
  block: (u: AdminUser) => void;
  unblock: (u: AdminUser) => void;
}

/**
 * Пункты меню учётной записи в Админке (прототип admin/accounts-orgs.js, accActions): «Сбросить
 * пароль», черта и «Заблокировать» (красным, после вопроса) или у заблокированной администратором —
 * «Разблокировать» (сразу). Блокировку сотрудника владельцем администратор не снимает: у такой записи
 * «Заблокировать» (docs/deviations.md, п. 49). На своей строке — недоступный пункт «Это вы», как в
 * прототипе. У другого администратора платформы вместо «Сбросить пароль» — «Завершить сеансы» после
 * вопроса (ТЗ «Доработки 06.12.2026», П17; прототип v196). В меню строки списка первым идёт «Открыть
 * карточку» (прототип v83, renderAccounts: `run.open`).
 */
export function accountMenu({
  userId,
  t,
  run,
}: {
  /** Вошедший администратор. */
  userId: string;
  t: Translate;
  run: AccountMenuRun;
}): (u: AdminUser) => ActionEntry[] {
  return (u) => {
    const open = run.open;
    const card: ActionEntry[] = open
      ? [{ id: 'card', label: t('accounts.action.card'), icon: 'user', run: () => open(u) }]
      : [];
    const head: ActionEntry[] = card.length ? [...card, { id: 'sep-card', separator: true }] : [];
    const refusal = accountActionRefusal(userId, u);
    if (refusal === 'self') {
      return [
        ...head,
        { id: 'self', label: t('accounts.self'), icon: 'user', disabled: true, run: () => {} },
      ];
    }
    const first: ActionEntry =
      refusal === 'platform_admin'
        ? {
            id: 'end-sessions',
            label: t('accounts.action.end_sessions'),
            icon: 'logout',
            run: () => run.endSessions(u),
          }
        : {
            id: 'reset-password',
            label: t('accounts.action.reset'),
            icon: 'key',
            run: () => run.resetPassword(u),
          };
    return [
      ...head,
      first,
      { id: 'sep', separator: true },
      u.blocked
        ? {
            id: 'unblock',
            label: t('accounts.action.unblock'),
            icon: 'key',
            run: () => run.unblock(u),
          }
        : {
            id: 'block',
            label: t('accounts.action.block'),
            icon: 'lock',
            danger: true,
            run: () => run.block(u),
          },
    ];
  };
}

/**
 * Кнопки шапки карточки пользователя: пункты меню без черт и без «Это вы» — у своей записи кнопок в
 * шапке нет; у администратора платформы — тоже (прототип admin/admin-cards.js, accCard:
 * `acts=adm?[]:accActions(...)`; его действия — в меню строки списка).
 */
export function accountHeadActions(
  entries: readonly ActionEntry[],
  account?: Pick<AdminUser, 'isPlatformAdmin'>,
): ActionItem[] {
  if (account?.isPlatformAdmin) return [];
  return entries.filter((a): a is ActionItem => !('separator' in a) && a.id !== 'self');
}
