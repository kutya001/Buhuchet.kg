'use client';

import {
  AI_ACCESS_ALL,
  AI_SECTIONS,
  aiAccessOf,
  aiCanWriteSection,
  withAiAccess,
  type UiTextKey,
} from '@buhuchet/domain';
import type { OrgPolicy, UpdateOrgPolicyRequest } from '@buhuchet/shared';
import { CheckRow, Hint, inputClass, linkButtonClass, SWITCH_CLASS } from '@buhuchet/ui';
import { useId } from 'react';
import { useT } from '../l10n/provider';
import { AI_CELL, AI_ROW, AiTable } from './ai-table';

export type AiPolicySave = (
  patch: Pick<UpdateOrgPolicyRequest, 'aiAccess' | 'aiFast'>,
  done: string,
) => Promise<void>;

/** Для какой роли открыта таблица; `ownerId` — роль владельца: у него тоже может быть своя настройка. */
export interface AiRolePick {
  role: string;
  onRole: (role: string) => void;
  ownerId: string | null;
}

/**
 * «Что доступно ИИ» (доработки 25.12.2026, П1; прототип v221 `aiAccHtml`): какие разделы ИИ сотрудников
 * может читать и где предлагать изменения — для всех ролей или своя настройка роли, — и разрешён ли режим
 * «Делать сразу». Каждое нажатие сохраняется сразу.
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
        <AiTable label={t('ai.acc.table')} heads={[t('ai.acc.sec'), t('ai.acc.r'), t('ai.acc.w')]}>
          {AI_SECTIONS.map((section) => {
            const open = aiAccessOf(access, key, section);
            const canWrite = aiCanWriteSection(section);
            const name = t(`ai.sec.${section}`);
            const about = t(`ai.sec.${section}.x`);
            return (
              <div role="row" key={section} data-ai-section={section} className={AI_ROW}>
                <span role="cell" className="flex min-w-0 flex-col gap-px max-md:col-span-2">
                  <b className="text-[13.5px]">{name}</b>
                  <Hint>
                    {canWrite
                      ? t('ai.acc.offers', {
                          что: about,
                          предлагает: t(`ai.sec.${section}.w` as UiTextKey),
                        })
                      : about}
                  </Hint>
                </span>
                {(['r', 'w'] as const).map((what) => {
                  const none = what === 'w' && !canWrite;
                  return (
                    <label role="cell" key={what} className={AI_CELL}>
                      <input
                        type="checkbox"
                        role="switch"
                        className={SWITCH_CLASS}
                        aria-label={t(`ai.acc.aria_${what}`, { раздел: name })}
                        title={none ? t('ai.acc.none') : undefined}
                        checked={what === 'r' ? open.read : open.write}
                        disabled={busy || none || (what === 'w' && !open.read)}
                        onChange={(e) =>
                          void save(
                            {
                              aiAccess: withAiAccess(access, key, section, what, e.target.checked),
                            },
                            t('ai.acc.saved'),
                          )
                        }
                      />
                      <span className="text-[12.5px] text-muted md:hidden">
                        {t(none ? 'ai.acc.none' : `ai.acc.${what}`)}
                      </span>
                    </label>
                  );
                })}
              </div>
            );
          })}
        </AiTable>
      </div>
      <Hint>{t('ai.acc.hint')}</Hint>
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
