'use client';

import {
  aiRoleAccess,
  PERMISSION_IDS,
  sameAiRole,
  withAiRole,
  type AiRoleAccess,
} from '@buhuchet/domain';
import { OrgPolicy, type RoleListItem } from '@buhuchet/shared';
import { buttonClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { ApiErrorLike } from '../l10n/translate';
import { policyQuery, useOrgRefresh } from '../org/org-data';
import { PermissionGroups } from './permission-groups';
import { permissionCatalogQuery } from './role-data';

/**
 * Запись доступов ИИ одной роли (версия 222, П1): хранит их учётная политика, поэтому сохраняются только
 * перемены этого окна поверх свежей политики — правки других ролей и настроек не теряются. Политику поменяли в
 * ту же секунду — читаем заново и пробуем ещё раз.
 */
export function useAiRoleSave(): (
  roleId: string,
  was: AiRoleAccess,
  now: AiRoleAccess,
) => Promise<ApiErrorLike | null> {
  const client = useQueryClient();
  const refresh = useOrgRefresh();
  return async (roleId, was, now) => {
    for (let again = true; ; again = false) {
      const fresh = await callApi(() => api.api.org.policy.$get());
      if (!fresh.ok) return fresh.error;
      const policy = OrgPolicy.parse(fresh.data);
      const patch = withAiRole(policy, roleId, was, now);
      if (!Object.keys(patch).length) return null;
      const res = await callApi(() =>
        api.api.org.policy.$patch({ json: { version: policy.version, ...patch } }),
      );
      if (res.ok) {
        client.setQueryData(policyQuery.queryKey, OrgPolicy.parse(res.data));
        refresh(false);
        void client.invalidateQueries({ queryKey: ['ai'] });
        return null;
      }
      if (res.error.code !== 'record_changed' || !again) return res.error;
    }
  };
}

/**
 * «Доступы ИИ» роли владельца (прототип v222 `aiRoleDlg`): права владельца не меняются, поэтому доступы его
 * собственного ИИ — отдельным окном.
 */
export function RoleAiDialog({
  role,
  open,
  onClose,
}: {
  role: RoleListItem;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const policy = useQuery(policyQuery);
  const catalog = useQuery(permissionCatalogQuery);
  const toast = useToast();
  const errorText = useErrorText();
  const save = useAiRoleSave();
  const [draft, setDraft] = useState<{ was: AiRoleAccess; now: AiRoleAccess } | null>(null);
  const [busy, setBusy] = useState(false);
  const seen = policy.data ? aiRoleAccess(policy.data, role.id) : null;
  const now = draft?.now ?? seen;
  const dirty = !!draft && !sameAiRole(draft.was, draft.now);

  const submit = async () => {
    if (!draft || !dirty) {
      toast(t('ai.acts.same'), { icon: 'spark' });
      return onClose();
    }
    setBusy(true);
    const error = await save(role.id, draft.was, draft.now);
    setBusy(false);
    if (error) return toast(errorText(error), { bad: true, icon: 'alert' });
    onClose();
    toast(t('ai.role.saved'), { icon: 'spark' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      title={t('ai.role.title')}
      sub={t('ai.role.sub', { роль: role.name })}
      dirty={dirty}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-ai-role-save=""
            className={buttonClass('cta')}
            disabled={busy || !now}
            onClick={() => void submit()}
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div data-ai-role-dialog={role.id} className="flex flex-col gap-3.5">
        <Note>{t('ai.role.owner_note')}</Note>
        {policy.isError || catalog.isError ? <Note tone="bad">{t('roles.load_error')}</Note> : null}
        {now && seen && policy.data && catalog.data ? (
          <PermissionGroups
            catalog={catalog.data}
            state={{ selected: new Set(PERMISSION_IDS), scopes: {} }}
            aiOnly
            ai={{
              access: now,
              ownerRole: true,
              enabled: policy.data.aiEnabled,
              onChange: (next) => setDraft({ was: draft?.was ?? seen, now: next }),
            }}
          />
        ) : null}
      </div>
    </Modal>
  );
}
