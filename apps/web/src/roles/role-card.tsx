'use client';

import { aiRoleAccess, PERMISSION_IDS } from '@buhuchet/domain';
import type { RoleListItem } from '@buhuchet/shared';
import { buttonClass, Icon, Modal, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../l10n/provider';
import { policyQuery } from '../org/org-data';
import { useShell } from '../shell/context';
import { PermissionGroups } from './permission-groups';
import { permissionCatalogQuery, roleQuery } from './role-data';

/**
 * Карточка роли (прототип modules/staff.js, roleCard): права по группам модулей только для чтения —
 * зелёная галочка у выданного, серый крестик у остального; область групп — ярлыком. Под названием —
 * сколько активных сотрудников с ролью и сколько у неё прав. У роли владельца — пояснение, что её
 * права не меняются, и нет «Изменить». Роль, которую не владелец видит только для чтения (своя, с
 * правами «выдаёт только владелец», шире своей), — «Только для чтения: …» и тоже без «Изменить» (ТЗ,
 * решение заказчика 27.10.2026; прототип roleCard). Ниже прав — «Доступы ИИ» роли (версия 222, П1): видит их
 * тот, кто видит роль, меняет только владелец; у своей роли — «Настроить доступы ИИ».
 */
export function RoleCard({
  role,
  open,
  onClose,
  onEdit,
  onAi,
}: {
  /** Строка списка: название и счётчики видны, пока роль загружается. */
  role: RoleListItem;
  open: boolean;
  onClose: () => void;
  /** «Изменить» — открыть форму роли; нет — кнопки нет. */
  onEdit: ((role: RoleListItem) => void) | null;
  /** «Настроить доступы ИИ» роли владельца. */
  onAi: (role: RoleListItem) => void;
}) {
  const t = useT();
  const full = useQuery(roleQuery(role.id));
  const catalog = useQuery(permissionCatalogQuery);
  const policy = useQuery(policyQuery);
  const { editor } = useShell();
  const shown = full.data ?? role;
  const failed = full.isError || catalog.isError || policy.isError;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={shown.name}
      sub={t('roles.card.sub', {
        n: shown.employees,
        k: shown.permissionCount,
        total: PERMISSION_IDS.length,
      })}
      footer={
        <>
          {onEdit && !role.isOwner && !shown.readOnly ? (
            <button type="button" className={buttonClass('default')} onClick={() => onEdit(shown)}>
              <Icon name="edit" size="sm" />
              {t('roles.action.edit')}
            </button>
          ) : null}
          {role.isOwner && editor?.isOwner ? (
            <button
              type="button"
              data-role-ai=""
              className={buttonClass('default')}
              onClick={() => onAi(shown)}
            >
              <Icon name="spark" size="sm" />
              {t('ai.role.set')}
            </button>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('btn.done')}
          </button>
        </>
      }
    >
      <div data-role-card={role.id} className="flex flex-col gap-3.5">
        {role.isOwner ? <Note icon="lock">{t('roles.card.owner_note')}</Note> : null}
        {!role.isOwner && shown.readOnly ? (
          <Note icon="lock">{t(`roles.readonly.${shown.readOnly}`)}</Note>
        ) : null}
        {failed ? <Note tone="bad">{t('roles.load_error')}</Note> : null}
        {full.data && catalog.data ? (
          <PermissionGroups
            catalog={catalog.data}
            state={{ selected: new Set(full.data.permissions), scopes: full.data.scopes }}
            ai={
              policy.data && {
                access: aiRoleAccess(policy.data, role.id),
                ownerRole: role.isOwner,
                enabled: policy.data.aiEnabled,
              }
            }
          />
        ) : null}
      </div>
    </Modal>
  );
}
