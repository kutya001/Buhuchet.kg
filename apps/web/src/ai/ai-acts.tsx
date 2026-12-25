'use client';

import {
  AI_ACCESS_ALL,
  AI_ACTION_RULES,
  AI_ACTIONS,
  AI_DAY_LIMIT_MAX,
  aiReadOpen,
  type AiAction,
} from '@buhuchet/domain';
import type { OrgPolicy } from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  Hint,
  inputClass,
  Modal,
  Note,
  Tag,
  useToast,
  useWindow,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useId, useState } from 'react';
import { useT } from '../l10n/provider';
import { aiActRolesQuery } from './ai-data';
import type { AiPolicySave } from './ai-org-access';

const groupOf = (act: AiAction) => {
  const { section } = AI_ACTION_RULES[act];
  return section === 'cps' || section === 'rep' ? section : 'other';
};

/** «всегда «Принять»» или «всегда два шага» — у действий, которых режим «Делать сразу» не касается. */
export function AiActTag({ act }: { act: AiAction }) {
  const t = useT();
  const { confirm } = AI_ACTION_RULES[act];
  return confirm === 'mode' ? null : <Tag>{t(`ai.acts.${confirm}`)}</Tag>;
}

/**
 * «Что ИИ может менять» (доработки 25.12.2026, П13, П16; прототип v222 `aiActsHtml`): действие и роли, которым
 * его открыл владелец, — сначала «Никому»; под списком — предел записанных строк в день на сотрудника.
 */
export function AiActs({
  policy,
  busy,
  save,
}: {
  policy: OrgPolicy;
  busy: boolean;
  save: AiPolicySave;
}) {
  const t = useT();
  const roles = useQuery(aiActRolesQuery).data ?? [];
  const [act, setAct] = useState<AiAction | null>(null);
  const [open, setOpen] = useState(false);
  const namesOf = (ids: readonly string[]) =>
    roles
      .filter((r) => ids.includes(r.id))
      .map((r) => r.name)
      .join(', ') || t('ai.act.nobody');

  return (
    <div data-ai-acts="" className="flex flex-col gap-2 border-t border-line pt-3">
      <b className="text-[13px]">{t('ai.acts.title')}</b>
      <Hint>{t('ai.acts.hint')}</Hint>
      <div className="overflow-hidden rounded-xl border border-line">
        {AI_ACTIONS.map((id, i) => {
          const group = groupOf(id);
          const names = namesOf(policy.aiActs[id] ?? []);
          return (
            <Fragment key={id}>
              {i === 0 || groupOf(AI_ACTIONS[i - 1]!) !== group ? (
                <div className="border-t border-line bg-pane-alt px-3 py-[7px] text-[12px] font-[650] text-muted first:border-t-0">
                  {t(`ai.acts.g.${group}`)}
                </div>
              ) : null}
              <div
                data-ai-act={id}
                className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-3 py-[7px] max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-2.5 max-md:gap-y-1"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere max-md:col-span-2">
                  <b className="text-[13.5px]">{t(`ai.act.${id}`)}</b>
                  <AiActTag act={id} />
                </span>
                <span
                  data-ai-act-roles=""
                  className={`min-w-0 text-[13px] wrap-anywhere ${policy.aiActs[id]?.length ? '' : 'text-faint'}`}
                >
                  {names}
                </span>
                <button
                  type="button"
                  className={buttonClass('default', 'sm')}
                  aria-label={t('ai.acts.set_aria', { действие: t(`ai.act.${id}`) })}
                  disabled={busy || !roles.length}
                  onClick={() => {
                    setAct(id);
                    setOpen(true);
                  }}
                >
                  {t('ai.acts.set')}
                </button>
              </div>
            </Fragment>
          );
        })}
      </div>
      <Note icon="lock">{t('ai.acts.never')}</Note>
      <DayLimit key={policy.aiDayLimit} value={policy.aiDayLimit} busy={busy} save={save} />
      {act ? (
        <ActRoles
          key={act}
          act={act}
          open={open}
          onClose={() => setOpen(false)}
          policy={policy}
          namesOf={namesOf}
          save={save}
        />
      ) : null}
    </div>
  );
}

function DayLimit({ value, busy, save }: { value: number; busy: boolean; save: AiPolicySave }) {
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
    <label htmlFor={id} className="flex items-center gap-3">
      <span className="flex min-w-0 grow flex-col">
        <b className="text-[13.5px]">{t('ai.acts.limit')}</b>
        <Hint>{t('ai.acts.limit_hint', { max: AI_DAY_LIMIT_MAX })}</Hint>
      </span>
      <input
        id={id}
        data-ai-limit=""
        inputMode="numeric"
        className={`${inputClass()} w-24 flex-none`}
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

/** «Кому открыть действие» (прототип `aiActDlg`): роли с галочками; чего роли не хватает — видно сразу. */
function ActRoles({
  act,
  open,
  onClose,
  policy,
  namesOf,
  save,
}: {
  act: AiAction;
  open: boolean;
  onClose: () => void;
  policy: OrgPolicy;
  namesOf: (ids: readonly string[]) => string;
  save: AiPolicySave;
}) {
  const t = useT();
  const roles = useQuery(aiActRolesQuery).data ?? [];
  const rule = AI_ACTION_RULES[act];
  // Удалённые роли в списке не остаются: сохраняются только показанные.
  const was = (policy.aiActs[act] ?? []).filter((id) => roles.some((r) => r.id === id));
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const now = draft ?? was;
  const close = () => {
    setDraft(null);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title={t('ai.acts.who')}
      sub={t(`ai.act.${act}`)}
      dirty={now.length !== was.length || was.some((id) => !now.includes(id))}
      footer={
        <ActFooter
          onSave={async () => {
            if (was.length === now.length && was.every((id) => now.includes(id))) return false;
            const { [act]: _was, ...rest } = policy.aiActs;
            await save(
              { aiActs: now.length ? { ...rest, [act]: [...now] } : rest },
              now.length ? t('ai.acts.opened', { кому: namesOf(now) }) : t('ai.acts.closed'),
            );
            return true;
          }}
          onDone={close}
        />
      }
    >
      <div data-ai-act-who={act} className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          {roles.map((r) => {
            const right = r.noRight[act];
            const key = Object.hasOwn(policy.aiAccess, r.id) ? r.id : AI_ACCESS_ALL;
            return (
              <CheckRow
                key={r.id}
                kind="check"
                data-ai-act-role={r.name}
                checked={now.includes(r.id)}
                onChange={(on) => setDraft(on ? [...now, r.id] : now.filter((id) => id !== r.id))}
                label={r.name}
              >
                {right ? <span className="text-[12.5px] text-caution">{right}</span> : null}
                {aiReadOpen(policy.aiAccess, key, rule.section) ? null : (
                  <span className="block text-[12.5px] text-caution">
                    {t('ai.acts.closed_read', { раздел: t(`ai.sec.${rule.section}`) })}
                  </span>
                )}
              </CheckRow>
            );
          })}
        </div>
        <Note>{t(`ai.acts.note_${rule.confirm}`)}</Note>
      </div>
    </Modal>
  );
}

function ActFooter({ onSave, onDone }: { onSave: () => Promise<boolean>; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const { close } = useWindow();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={close}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        data-ai-act-save=""
        className={buttonClass('cta')}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onSave().then((saved) => {
            if (!saved) toast(t('ai.acts.same'));
            setBusy(false);
            onDone();
          });
        }}
      >
        {t('btn.save')}
      </button>
    </>
  );
}
