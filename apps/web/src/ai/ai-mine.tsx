'use client';

import { AI_IDLE_DAYS, aiServerTitle, formatDateRu } from '@buhuchet/domain';
import type { AiMine } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Hint,
  Icon,
  Modal,
  Note,
  Pill,
  Segments,
  useToast,
  useWindow,
  type CardTab,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { api, callApi } from '../api-client';
import { useCopyText } from '../kb/video/video-copy';
import { useErrorText, useT } from '../l10n/provider';
import { FeatureHelp } from '../org/feature-help';
import { AiAddress, AiConnectionList } from './ai-org-box';
import { AiActTag } from './ai-acts';
import { aiMineQuery } from './ai-data';
import { AiLogGrid } from './ai-log-grid';
import { AI_KIND_ICON, AI_KIND_TEXT } from './ai-look';
import { AI_CELL, AI_ROW, AiTable } from './ai-table';
import { openAiProposal } from './proposal-store';

export type AiMineTab = 'conn' | 'acc' | 'log';
type Tab = AiMineTab;

/**
 * «Мой профиль» → «Мой ИИ» (доработки 25.12.2026, П3; прототип v221 `aiMyDlg`): подключения и что ждёт моего
 * ответа, как подключить Claude и с чего начать; режим изменений и что доступно моему ИИ; мои обращения.
 */
export function AiMineDialog({
  open,
  onClose,
  sub,
  start = 'conn',
}: {
  open: boolean;
  onClose: () => void;
  sub: string;
  /** С какой вкладки открыть: колокольчик «Ваш ИИ теперь может…» ведёт на «Доступы». */
  start?: AiMineTab;
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>(start);
  const { data, isError } = useQuery({ ...aiMineQuery, enabled: open });
  const items = useMemo<CardTab[]>(
    () => [
      { id: 'conn', label: t('ai.my.tab_conn'), icon: 'link' },
      { id: 'acc', label: t('ai.my.tab_acc'), icon: 'shield' },
      { id: 'log', label: t('ai.my.tab_log'), icon: 'history' },
    ],
    [t],
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={t('ai.my.title')}
      sub={sub}
      tabs={{
        items,
        active: tab,
        onSelect: (next) => setTab(next as Tab),
        label: t('ai.my.title'),
      }}
      footer={<Footer />}
    >
      {isError ? <Note tone="bad">{t('ai.my.error')}</Note> : null}
      {data?.stop ? <Note tone="warn">{data.stop}</Note> : null}
      {data && tab === 'conn' ? <Connect mine={data} /> : null}
      {data && tab === 'acc' ? (
        <>
          <Mode mine={data} />
          <Access mine={data} />
          <Acts mine={data} />
        </>
      ) : null}
      {tab === 'log' ? (
        <div data-ai-my-log="" className="flex flex-col gap-2.5">
          <Hint>{t('ai.my.log_hint')}</Hint>
          <AiLogGrid scope="mine" />
        </div>
      ) : null}
    </Modal>
  );
}

function Footer() {
  const t = useT();
  const { close } = useWindow();
  return (
    <>
      <div className="flex-1" />
      <button type="button" className={buttonClass('cta')} onClick={close}>
        {t('btn.done')}
      </button>
    </>
  );
}

/** Какой ИИ подключают: названия программ, словарь их не переводит. */
const AI_PICK = ['Claude', 'ChatGPT'] as const;
type AiPick = (typeof AI_PICK)[number];

function Connect({ mine }: { mine: AiMine }) {
  const t = useT();
  const [ai, setAi] = useState<AiPick>(() =>
    mine.connections.find((x) => !x.closedAt)?.name.startsWith('ChatGPT') ? 'ChatGPT' : 'Claude',
  );
  return (
    <>
      <Box title={t('ai.my.conns')}>
        {mine.connections.length ? (
          <AiConnectionList items={mine.connections} stopped={mine.stop !== null} />
        ) : (
          <Hint>{t('ai.my.conns_none')}</Hint>
        )}
        <Hint>{t('ai.my.conns_hint', { n: AI_IDLE_DAYS })}</Hint>
      </Box>
      {mine.waiting.length ? <Waiting items={mine.waiting} /> : null}
      <div data-ai-how="">
        <Box
          title={
            <>
              {t('ai.my.how')} <FeatureHelp feature="ai" on={mine.stop === null} />
            </>
          }
        >
          <Segments
            label={t('ai.my.how_pick')}
            value={ai}
            onChange={setAi}
            options={AI_PICK.map((v) => ({ value: v, label: v }))}
          />
          <AiAddress url={mine.url} test={mine.test} hint={false} />
          <Steps ai={ai} server={aiServerTitle(mine.test)} />
          <Note>{t(ai === 'ChatGPT' ? 'ai.my.privacy_gpt' : 'ai.my.privacy')}</Note>
        </Box>
      </div>
      <Asks />
    </>
  );
}

/** «Ждут вас»: предложения моего ИИ; нажатие открывает окно предложения. */
function Waiting({ items }: { items: AiMine['waiting'] }) {
  const t = useT();
  return (
    <Box
      title={
        <span className="inline-flex items-center gap-2">
          {t('ai.my.wait')}
          <Pill size="sm">{items.length}</Pill>
        </span>
      }
    >
      <div className="flex flex-col gap-1.5">
        {items.map((p) => {
          const kind = AI_KIND_TEXT[p.kind];
          return (
            <button
              key={p.id}
              type="button"
              data-ai-wait={p.id}
              className="flex min-w-0 items-center gap-2.5 rounded-lg border border-line px-2.5 py-2 text-left hover:bg-row-hover max-md:py-1.5"
              onClick={() => openAiProposal(p.id)}
            >
              <span className="grid h-[26px] w-[26px] flex-none place-items-center rounded-[7px] bg-warn-bg text-warn">
                <Icon name={AI_KIND_ICON[p.kind] ?? 'spark'} />
              </span>
              <span className="min-w-0 grow">
                <span className="block truncate text-[13.5px] font-semibold">{p.title}</span>
                <span className="block text-[12.5px] text-muted">
                  {p.send
                    ? t('ai.prop.wait_send')
                    : kind
                      ? t('ai.prop.wait', { вид: t(kind), дата: formatDateRu(p.till) })
                      : t('ai.prop.window')}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </Box>
  );
}

/**
 * Рисунки шагов — кнопки самих Claude и ChatGPT, они по-английски; словарь их не переводит (прототип `aiPic`). Пустой
 * заголовок — название нашего сервера: на стенде оно своё (версия 224, П2).
 */
const STEPS = {
  Claude: [
    ['claude.ai', 'Customize', ''],
    ['Connectors', '', 'Add custom connector'],
    ['', '/api/mcp', 'Add'],
  ],
  ChatGPT: [
    ['chatgpt.com', 'Plugins', ''],
    ['Plugins', '', 'Add custom MCP server'],
    ['', 'OAuth', 'Create as a plugin'],
  ],
} as const;

/** Подписи шагов. */
const STEP_TEXT = {
  Claude: ['ai.my.s1', 'ai.my.s2', 'ai.my.s3', 'ai.my.s4'],
  ChatGPT: ['ai.my.g1', 'ai.my.g2', 'ai.my.g3', 'ai.my.g4'],
} as const;

function Steps({ ai, server }: { ai: AiPick; server: string }) {
  const t = useT();
  const pics = [...STEPS[ai], [t('ai.consent.title', { ии: ai }), '', t('ai.consent.ok')] as const];
  return (
    <ol data-ai-steps="" className="m-0 grid list-none grid-cols-4 gap-3 p-0 max-md:grid-cols-2">
      {pics.map(([title, line, button], i) => (
        <li key={title} className="flex min-w-0 flex-col gap-[3px]">
          <div
            aria-hidden="true"
            className="mb-1 flex h-[92px] flex-col gap-[5px] overflow-hidden rounded-xl border border-line bg-pane-alt px-2.5 py-[9px] text-[11px] text-muted"
          >
            <span className="truncate font-[650] text-fg">{title || server}</span>
            <span
              className={`min-h-[21px] truncate rounded-md border border-line bg-field px-[7px] py-[3px] ${line ? '' : 'border-dashed'}`}
            >
              {line}
            </span>
            {button ? (
              <span className="max-w-full self-end truncate rounded-md bg-accent px-[9px] py-0.5 font-[650] text-on-accent">
                {button}
              </span>
            ) : null}
          </div>
          <b className="text-[13px]">
            {i + 1}. {t(STEP_TEXT[ai][i]!)}
          </b>
          <Hint>{t(`${STEP_TEXT[ai][i]!}_x`, { сервер: server })}</Hint>
        </li>
      ))}
    </ol>
  );
}

const ASKS = [1, 2, 3, 4, 5, 6] as const;

/** «С чего начать»: вопрос копируется — разговор идёт в самом Claude (docs/deviations.md#О-238). */
function Asks() {
  const t = useT();
  const { copy, node } = useCopyText();
  return (
    <div data-ai-asks="">
      <Box title={t('ai.my.asks')}>
        <Hint>{t('ai.my.asks_hint')}</Hint>
        <div className="flex flex-wrap gap-2">
          {ASKS.map((n) => (
            <button
              key={n}
              type="button"
              data-ai-ask={n}
              className="flex cursor-pointer flex-col rounded-xl border border-line bg-btn px-3 py-2 text-left text-[13px] hover:border-line-strong hover:bg-btn-hover"
              onClick={() => void copy(t(`ai.my.ask${n}_q`), t('ai.my.ask_copied'))}
            >
              <b>{t(`ai.my.ask${n}`)}</b>
              <Hint>{t(`ai.my.ask${n}_q`)}</Hint>
            </button>
          ))}
        </div>
        {node}
      </Box>
    </div>
  );
}

function Mode({ mine }: { mine: AiMine }) {
  const t = useT();
  const name = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const set = async (fast: boolean) => {
    setBusy(true);
    const res = await callApi(() => api.api.ai.mine.mode.$put({ json: { fast } }));
    if (res.ok) {
      client.setQueryData(aiMineQuery.queryKey, (v) => v && { ...v, fast });
      toast(t(fast ? 'ai.my.mode_done_fast' : 'ai.my.mode_done_ask'), { icon: 'check' });
    } else toast(errorText(res.error), { bad: true, icon: 'alert' });
    void client.invalidateQueries({ queryKey: aiMineQuery.queryKey });
    setBusy(false);
  };
  return (
    <div data-ai-mode="">
      <Box title={t('ai.my.mode')}>
        <div
          role="radiogroup"
          aria-label={t('ai.my.mode')}
          className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1"
        >
          {([false, true] as const).map((fast) => {
            const on = mine.fast === fast;
            const closed = fast && !mine.fastAllowed;
            const key = fast ? 'fast' : 'ask';
            return (
              <label
                key={key}
                data-ai-mode-pick={key}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 ${closed ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'} ${on ? 'border-accent bg-sel' : 'border-line'}`}
              >
                <input
                  type="radio"
                  name={name}
                  className="mt-0.5 accent-accent"
                  checked={on}
                  disabled={busy || closed || mine.stop !== null}
                  onChange={() => void set(fast)}
                />
                <span className="flex flex-col gap-0.5 text-[13.5px]">
                  <b>{t(`ai.my.mode_${key}`)}</b>
                  <Hint>{t(closed ? 'ai.my.mode_closed' : `ai.my.mode_${key}_x`)}</Hint>
                </span>
              </label>
            );
          })}
        </div>
        <Hint>{t('ai.my.mode_hint')}</Hint>
      </Box>
    </div>
  );
}

function YesNo({ stop }: { stop: string | null }) {
  const t = useT();
  return (
    <Pill tone={stop ? 'bad' : 'ok'} icon={stop ? 'ban' : 'check'}>
      {t(stop ? 'ai.my.no' : 'ai.my.yes')}
    </Pill>
  );
}

/** «Что мой ИИ может менять» (П13): причина «Нет» — своими словами, пометка — у важных действий. */
function Acts({ mine }: { mine: AiMine }) {
  const t = useT();
  return (
    <div data-ai-my-acts="">
      <Box title={t('ai.my.acts')}>
        <AiTable label={t('ai.my.acts')} heads={[t('ai.my.act_col'), t('ai.my.can')]}>
          {mine.acts.map((a) => {
            const why = a.closed ? t('ai.my.act_closed') : a.why;
            return (
              <div role="row" key={a.id} data-ai-act={a.id} className={AI_ROW}>
                <span role="cell" className="flex min-w-0 flex-col items-start gap-px">
                  <b className="text-[13.5px]">{t(`ai.act.${a.id}`)}</b>
                  <AiActTag act={a.id} />
                  {why ? <Hint>{why}</Hint> : null}
                </span>
                <span role="cell" data-ai-can="act" className={AI_CELL}>
                  <YesNo stop={why} />
                </span>
              </div>
            );
          })}
        </AiTable>
        <Hint>{t('ai.my.acts_hint', { n: mine.today.written, max: mine.today.max })}</Hint>
      </Box>
    </div>
  );
}

/** «Что мой ИИ может читать»: «Да» или «Нет» с причиной — теми же словами, какими откажет сам ИИ. */
function Access({ mine }: { mine: AiMine }) {
  const t = useT();
  return (
    <div data-ai-my-acc="">
      <Box title={t('ai.my.acc')}>
        <AiTable label={t('ai.my.acc')} heads={[t('ai.acc.sec'), t('ai.acc.r')]}>
          {mine.sections.map((s) => (
            <div role="row" key={s.id} data-ai-section={s.id} className={AI_ROW}>
              <span role="cell" className="flex min-w-0 flex-col gap-px">
                <b className="text-[13.5px]">{t(`ai.sec.${s.id}`)}</b>
                <Hint>{s.read ?? t(`ai.sec.${s.id}.x`)}</Hint>
              </span>
              <span role="cell" data-ai-can="r" className={AI_CELL}>
                <YesNo stop={s.read} />
              </span>
            </div>
          ))}
        </AiTable>
        <Hint>{t('ai.my.acc_hint')}</Hint>
      </Box>
    </div>
  );
}
