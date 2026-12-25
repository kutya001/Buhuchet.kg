'use client';

import { AI_ACCESS_ALL, AI_SECTIONS, aiReadOpen, withAiAccess } from '@buhuchet/domain';
import type { OrgPolicy, UpdateOrgPolicyRequest } from '@buhuchet/shared';
import { CheckRow, Hint, inputClass, linkButtonClass, SWITCH_CLASS } from '@buhuchet/ui';
import { useId } from 'react';
import { useT } from '../l10n/provider';
import { AiActs } from './ai-acts';
import { AI_CELL, AI_ROW, AiTable } from './ai-table';

export type AiPolicySave = (
  patch: Pick<UpdateOrgPolicyRequest, 'aiAccess' | 'aiFast' | 'aiActs' | 'aiDayLimit'>,
  done: string,
) => Promise<void>;

/** Для какой роли открыта таблица; `ownerId` — роль владельца: у него тоже может быть своя настройка. */
export interface AiRolePick {
  role: string;
  onRole: (role: string) => void;
  ownerId: string | null;
}

/**
 * «Что ИИ может читать» (доработки 25.12.2026, П1, П13; прототип v222 `aiAccHtml`): разделы — для всех ролей
 * или своя настройка роли; ниже — «Что ИИ может менять» и разрешён ли режим «Делать сразу». Каждое нажатие сохраняется сразу.
 */
export function AiOrgAccess({
  policy,
  roles,
  pick,
  busy,
  save,
}: {
  policy: OrgPolicy;
  roles: readonly { id: string; name: string }[];
  pick: AiRolePick;
  busy: boolean;
  save: AiPolicySave;
}) {
  const t = useT();
  const id = useId();
  const access = policy.aiAccess;
  const all = pick.ownerId ? [...roles, { id: pick.ownerId, name: t('ai.acc.owner') }] : roles;
  // Роль удалили, пока окно открыто, — снова «Все роли».
  const key = all.some((r) => r.id === pick.role) ? pick.role : AI_ACCESS_ALL;
  const own = key !== AI_ACCESS_ALL && Object.hasOwn(access, key);

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2.5" data-ai-acc-head="">
        <b className="grow text-[13px]">{t('ai.acc.title')}</b>
        <label htmlFor={id} className="flex items-center gap-2 whitespace-nowrap">
          <Hint>{t('ai.acc.for')}</Hint>
          <select
            id={id}
            data-ai-acc-role=""
            className={`${inputClass()} w-auto max-w-[240px] cursor-pointer`}
            value={key}
            onChange={(e) => pick.onRole(e.target.value)}
          >
            <option value={AI_ACCESS_ALL}>{t('ai.acc.all')}</option>
            {all.map((r) => (
              <option key={r.id} value={r.id}>
                {Object.hasOwn(access, r.id) ? t('ai.acc.role_own', { роль: r.name }) : r.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {own ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="grow">
            <Hint>{t('ai.acc.has_own')}</Hint>
          </span>
          <button
            type="button"
            data-ai-acc-same=""
            className={linkButtonClass()}
            disabled={busy}
            onClick={() => {
              const { [key]: _own, ...rest } = access;
              void save({ aiAccess: rest }, t('ai.acc.same_done'));
            }}
          >
            {t('ai.acc.same')}
          </button>
        </div>
      ) : null}
      <div data-ai-acc="">
        <AiTable label={t('ai.acc.table')} heads={[t('ai.acc.sec'), t('ai.acc.r')]}>
          {AI_SECTIONS.map((section) => {
            const name = t(`ai.sec.${section}`);
            return (
              <div role="row" key={section} data-ai-section={section} className={AI_ROW}>
                <span role="cell" className="flex min-w-0 flex-col gap-px">
                  <b className="text-[13.5px]">{name}</b>
                  <Hint>{t(`ai.sec.${section}.x`)}</Hint>
                </span>
                <label role="cell" className={AI_CELL}>
                  <input
                    type="checkbox"
                    role="switch"
                    className={SWITCH_CLASS}
                    aria-label={t('ai.acc.aria_r', { раздел: name })}
                    checked={aiReadOpen(access, key, section)}
                    disabled={busy}
                    onChange={(e) =>
                      void save(
                        { aiAccess: withAiAccess(access, key, section, e.target.checked) },
                        t('ai.acc.saved'),
                      )
                    }
                  />
                </label>
              </div>
            );
          })}
        </AiTable>
      </div>
      <Hint>{t('ai.acc.hint')}</Hint>
      <AiActs policy={policy} busy={busy} save={save} />
      <CheckRow
        data-ai-org-fast=""
        checked={policy.aiFast}
        disabled={busy}
        onChange={(on) => void save({ aiFast: on }, t(on ? 'ai.acc.fast_on' : 'ai.acc.fast_off'))}
        label={t('ai.acc.fast')}
      >
        <Hint>{t('ai.acc.fast_hint')}</Hint>
      </CheckRow>
    </div>
  );
}
