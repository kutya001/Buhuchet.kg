'use client';

import {
  AI_ADMIN_SECTIONS,
  AI_ADMIN_WRITE,
  AI_ADMIN_WRITE_ONLY,
  AI_IDLE_DAYS_ADMIN,
  formatDateRu,
  formatMomentRu,
  type UiTextKey,
} from '@buhuchet/domain';
import type { AiAdminSummary } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Hint,
  Icon,
  linkButtonClass,
  Note,
  Pill,
  SWITCH_CLASS,
  useToast,
  type IconName,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AiAddress } from '../../ai/ai-org-box';
import { openAiProposal } from '../../ai/proposal-store';
import { api, callApi } from '../../api-client';
import { useErrorText, useFailText, useT } from '../../l10n/provider';
import { aiAdminSummaryQuery, useAiAdminRefresh, useAiAdminSave } from './ai-admin-data';

/**
 * Админка → «ИИ» → «Доступы» (доработки 25.12.2026, П12; прототип v221 `renderAiAdmAcc`): «Мой Claude», что
 * ИИ администратора может читать и предлагать по разделам Админки и режим изменений. Каждое нажатие
 * сохраняется сразу.
 */
export function AiAccess() {
  const summary = useQuery(aiAdminSummaryQuery);
  const t = useT();
  const failText = useFailText();
  const s = summary.data;
  if (!s) {
    return summary.isError && !summary.isFetching ? (
      <Note tone="bad">
        {failText(summary.error)}{' '}
        <button type="button" className={linkButtonClass()} onClick={() => void summary.refetch()}>
          {t('grid.retry')}
        </button>
      </Note>
    ) : null;
  }
  return (
    <div data-ai-admin="acc" className="flex flex-col gap-3.5">
      <Waiting s={s} />
      <div data-ai-adm-my="">
        <MyClaude s={s} />
      </div>
      <div data-ai-adm-acc="">
        <AccessTable s={s} />
      </div>
      <div data-ai-adm-mode="">
        <Mode s={s} />
      </div>
    </div>
  );
}

/** Значки видов предложений администратора (прототип `AI_KIND`). */
const KIND_ICON: Readonly<Record<string, IconName>> = {
  reply: 'msg',
  request_note: 'msg',
  lead_note: 'user',
  lead_status: 'user',
  news: 'edit',
  article: 'edit',
  dict: 'book',
};

/** «Ждут вашего «Принять»»: предложения моего ИИ; нажатие открывает окно предложения. */
function Waiting({ s }: { s: AiAdminSummary }) {
  const t = useT();
  if (!s.waiting.length) return null;
  return (
    <Box
      title={
        <span className="inline-flex items-center gap-2">
          {t('ai.adm.wait')}
          <Pill size="sm">{s.waiting.length}</Pill>
        </span>
      }
    >
      <div className="flex flex-col gap-1.5">
        {s.waiting.map((p) => (
          <button
            key={p.id}
            type="button"
            data-ai-wait={p.id}
            className="flex min-w-0 items-center gap-2.5 rounded-lg border border-line px-2.5 py-2 text-left hover:bg-row-hover max-md:py-1.5"
            onClick={() => openAiProposal(p.id)}
          >
            <span className="grid h-[26px] w-[26px] flex-none place-items-center rounded-[7px] bg-caution-bg text-caution">
              <Icon name={KIND_ICON[p.kind] ?? 'spark'} />
            </span>
            <span className="min-w-0 grow">
              <span className="block truncate text-[13.5px] font-semibold">{p.title}</span>
              <span className="block text-[12.5px] text-muted">
                {t('ai.prop.wait', {
                  вид: t(`ai.prop.kind.${p.kind}` as UiTextKey),
                  дата: formatDateRu(p.till),
                })}
              </span>
            </span>
          </button>
        ))}
      </div>
    </Box>
  );
}

function MyClaude({ s }: { s: AiAdminSummary }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAiAdminRefresh();
  const [ask, setAsk] = useState<AiAdminSummary['mine'][number] | null>(null);
  const close = async (id: string) => {
    const res = await callApi(() =>
      api.api.admin.ai.connections[':id'].close.$post({ param: { id } }),
    );
    refresh();
    if (res.ok) toast(t('ai.conn.off_done'), { icon: 'spark' });
    else toast(errorText(res.error), { bad: true });
  };
  return (
    <Box title={t('ai.adm.my')}>
      {s.mine.length ? (
        s.mine.map((c) => (
          <div key={c.id} data-ai-mine={c.name} className="flex flex-wrap items-center gap-2.5">
            <span className="flex min-w-0 grow flex-wrap items-center gap-2">
              <Pill tone="ok" icon="check">
                {t('ai.adm.st_on')}
              </Pill>
              <Hint>
                {c.name} · {t('ai.adm.my_last', { время: formatMomentRu(new Date(c.lastAt)) })}
              </Hint>
            </span>
            <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setAsk(c)}>
              {t('ai.adm.act_off')}
            </button>
          </div>
        ))
      ) : (
        <Hint>{t('ai.adm.my_none', { n: AI_IDLE_DAYS_ADMIN })}</Hint>
      )}
      <AiAddress url={s.url} test={s.test} admin />
      <ConfirmDialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={t('ai.adm.off_title', { имя: ask?.name ?? '' })}
        text={t('ai.conn.off_mine')}
        ok={t('ai.adm.act_off')}
        danger
        onConfirm={() => ask && void close(ask.id)}
      />
    </Box>
  );
}

const ROW =
  'grid grid-cols-[minmax(0,1fr)_90px_170px] items-center gap-3 border-t border-line px-3 py-2 first:border-t-0 max-md:grid-cols-2 max-md:gap-x-2.5 max-md:gap-y-1.5';
const CELL = 'flex items-center justify-center gap-2 max-md:justify-start';

function AccessTable({ s }: { s: AiAdminSummary }) {
  const t = useT();
  const { busy, save } = useAiAdminSave();
  return (
    <Box title={t('ai.adm.acc')}>
      <div
        role="table"
        aria-label={t('ai.adm.acc')}
        className="overflow-hidden rounded-xl border border-line"
      >
        <div
          role="row"
          className={`${ROW} bg-pane-alt text-[12px] font-[650] text-muted max-md:hidden`}
        >
          <span role="columnheader">{t('ai.adm.acc_sec')}</span>
          <span role="columnheader" className="text-center">
            {t('ai.adm.acc_r')}
          </span>
          <span role="columnheader" className="text-center">
            {t('ai.adm.acc_w')}
          </span>
        </div>
        {AI_ADMIN_SECTIONS.map((id) => {
          const open = s.access[id];
          const canWrite = AI_ADMIN_WRITE.has(id);
          const name = t(`ai.adm.${id}`);
          const about = t(`ai.adm.${id}.x`);
          return (
            <div role="row" key={id} data-ai-section={id} className={ROW}>
              <span role="cell" className="flex min-w-0 flex-col gap-px max-md:col-span-2">
                <b className="text-[13.5px]">{name}</b>
                <Hint>
                  {canWrite
                    ? t('ai.adm.acc_offers', {
                        что: about,
                        предлагает: t(`ai.adm.${id}.w` as UiTextKey),
                      })
                    : about}
                </Hint>
              </span>
              {(['r', 'w'] as const).map((what) => {
                // У правки статей и рассылки читать нечего: только сами предложения (версия 224, П6).
                if (what === 'r' && AI_ADMIN_WRITE_ONLY.has(id)) {
                  return (
                    <span role="cell" key={what} className={`${CELL} text-faint max-md:hidden`}>
                      —
                    </span>
                  );
                }
                const none = what === 'w' && !canWrite;
                return (
                  <label role="cell" key={what} className={CELL}>
                    <input
                      type="checkbox"
                      role="switch"
                      className={SWITCH_CLASS}
                      aria-label={t(`ai.adm.acc_aria_${what}`, { раздел: name })}
                      title={none ? t('ai.adm.acc_none') : undefined}
                      checked={open[what]}
                      disabled={busy || none || (what === 'w' && !open.r)}
                      onChange={(e) =>
                        void save(
                          s.version,
                          { k: 'access', section: id, what, v: e.target.checked },
                          'ai.adm.saved',
                        )
                      }
                    />
                    <span className="text-[12.5px] text-muted md:hidden">
                      {t(none ? 'ai.adm.acc_none' : `ai.adm.acc_${what}`)}
                    </span>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
      <Hint>{t('ai.adm.never')}</Hint>
    </Box>
  );
}

function Mode({ s }: { s: AiAdminSummary }) {
  const t = useT();
  const { busy, save } = useAiAdminSave();
  return (
    <Box title={t('ai.adm.mode')}>
      <div
        role="radiogroup"
        aria-label={t('ai.adm.mode')}
        className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1"
      >
        {([false, true] as const).map((fast) => {
          const key = fast ? 'fast' : 'ask';
          const on = s.fast === fast;
          return (
            <label
              key={key}
              data-ai-mode={key}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 ${on ? 'border-accent bg-sel' : 'border-line'}`}
            >
              <input
                type="radio"
                name="ai-admin-mode"
                className="mt-0.5 accent-accent"
                checked={on}
                disabled={busy}
                onChange={() =>
                  void save(s.version, { k: 'fast', v: fast }, `ai.adm.mode_done_${key}`)
                }
              />
              <span className="flex flex-col gap-0.5 text-[13.5px]">
                <b>{t(`ai.adm.mode_${key}`)}</b>
                <Hint>{t(`ai.adm.mode_${key}_x`)}</Hint>
              </span>
            </label>
          );
        })}
      </div>
      <CheckRow
        data-ai-adm-chat=""
        checked={s.chat}
        disabled={busy}
        onChange={(v) =>
          void save(s.version, { k: 'chat', v }, v ? 'ai.chat.switch_on' : 'ai.chat.switch_off')
        }
        label={t('ai.chat.switch')}
      >
        <Hint>{t('ai.chat.switch_adm_x')}</Hint>
      </CheckRow>
    </Box>
  );
}
