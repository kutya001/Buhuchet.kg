'use client';

import { AI_ACTION_RULES, AI_DAY_LIMIT_MAX, type AiAction } from '@buhuchet/domain';
import type { UpdateOrgPolicyRequest } from '@buhuchet/shared';
import { Hint, inputClass, Tag, useToast } from '@buhuchet/ui';
import { useId, useState } from 'react';
import { useT } from '../l10n/provider';

export type AiPolicySave = (
  patch: Pick<UpdateOrgPolicyRequest, 'aiFast' | 'aiChat' | 'aiDayLimit'>,
  done: string,
) => Promise<void>;

/** «только владелец», «всегда «Принять»» или «всегда два шага» — условия действия. */
export function AiActTag({ act }: { act: AiAction }) {
  const t = useT();
  const { confirm, owner } = AI_ACTION_RULES[act];
  return (
    <>
      {owner ? <Tag>{t('ai.acts.owner')}</Tag> : null}
      {confirm === 'mode' ? null : <Tag>{t(`ai.acts.${confirm}`)}</Tag>}
    </>
  );
}

/** «Предел изменений в день на сотрудника» (доработки 25.12.2026, П16; прототип v222 `aiLimHtml`). */
export function DayLimit({
  value,
  busy,
  save,
}: {
  value: number;
  busy: boolean;
  save: AiPolicySave;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Number(text);
    if (n === value) return;
    if (!text.trim() || !Number.isInteger(n) || n < 1 || n > AI_DAY_LIMIT_MAX) {
      setText(String(value));
      toast(t('ai.acts.limit_bad', { max: AI_DAY_LIMIT_MAX }), { bad: true, icon: 'alert' });
      return;
    }
    void save({ aiDayLimit: n }, t('ai.acts.limit_done', { n }));
  };
  return (
    <label htmlFor={id} data-ai-limit-box="" className="flex items-center gap-3">
      <span className="flex min-w-0 grow flex-col">
        <b className="text-[13.5px]">{t('ai.acts.limit')}</b>
        <Hint>{t('ai.acts.limit_hint', { max: AI_DAY_LIMIT_MAX })}</Hint>
      </span>
      <input
        id={id}
        data-ai-limit=""
        inputMode="numeric"
        className={`${inputClass({ full: false })} w-24 flex-none`}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
