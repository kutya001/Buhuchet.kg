'use client';

import { formatDateRu, formatMomentRu, type StatusTone } from '@buhuchet/domain';
import type { AiProposal, AiProposalLine } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  ConfirmDialog,
  Hint,
  Icon,
  MiniTable,
  miniWide,
  Modal,
  Note,
  StatusPill,
  useToast,
  useWindow,
  type IconName,
} from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useT } from '../l10n/provider';
import { KbArticlePreview } from '../kbadm/article-preview';
import { tabHref } from '../shell/modules';
import { requestCastFromAi } from '../tgadm/cast-store';
import { AI_LINE_FORMS } from './line-forms';
import { OpenAiRecord } from './open-record';
import { parseAccepted, proposalCalls, useProposalAct } from './proposal-data';

/** Метка состояния предложения (прототип `AI_PST`, `AI_PSC`). */
export const PROPOSAL_LOOK: Readonly<
  Record<'wait' | 'done' | 'rejected' | 'expired', { tone: StatusTone; icon: IconName }>
> = {
  wait: { tone: 'yellow', icon: 'hourglass' },
  done: { tone: 'green', icon: 'check' },
  rejected: { tone: 'gray', icon: 'x' },
  expired: { tone: 'orange', icon: 'clock' },
};

/**
 * «Предложение от ИИ» (доработки 25.12.2026, П6; прототип v221 `aiPropDlg`): строки «Было / Станет» с
 * галочками; изменившиеся с тех пор и недоступные — с причиной и без галочки; чего не хватает, дополняют в обычной
 * форме (П15). «Принять» записывает отмеченные,
 * «Отклонить» закрывает предложение без записи. Решённое — что записано и «Открыть» у записи.
 */
export function ProposalDialog({
  p,
  open,
  onClose,
}: {
  p: AiProposal;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const act = useProposalAct(p.id);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const wait = p.state === 'wait' || p.state === 'text';
  const state = wait ? 'wait' : (p.state as 'done' | 'rejected' | 'expired');
  const [form, setForm] = useState<{ line: AiProposalLine; open: boolean } | null>(null);
  const can = (l: AiProposalLine) => !p.stop && !l.why && !l.need && l.state === 'wait';
  const LineForm = AI_LINE_FORMS[p.kind];
  const picked = wait ? p.lines.filter((l) => can(l) && !off.has(l.id)) : [];
  const written = p.lines.filter((l) => l.state === 'accepted').length;

  const toggle = (id: string) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const accept = async () => {
    const res = await act.run(
      () =>
        proposalCalls.accept(
          p.id,
          picked.map((l) => l.id),
        ),
      parseAccepted,
      (v) => v.proposal,
    );
    if (!res) return;
    if (res.written) {
      const left = res.proposal.state === 'wait';
      toast(t(left ? 'ai.prop.toast.done_left' : 'ai.prop.toast.done', { n: res.written }));
    } else toast(t('ai.prop.toast.none'), { bad: true, icon: 'alert' });
  };
  const reject = async () => {
    if (await act.change(() => proposalCalls.reject(p.id)))
      toast(t('ai.prop.toast.no'), { icon: 'x' });
  };

  const status = (l: AiProposalLine) => {
    if (wait && l.state === 'wait') {
      if (p.stop) return null;
      if (l.why) return <StatusPill tone="orange" icon="alert" label={l.why} size="sm" />;
      return l.need ? (
        <span className="inline-flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-ai-need={l.id}
            className={buttonClass('default', 'sm')}
            disabled={act.busy || !LineForm || p.limit?.left === 0}
            onClick={() => setForm({ line: l, open: true })}
          >
            {l.need.button}
          </button>
          {l.need.text ? <Hint>{l.need.text}</Hint> : null}
        </span>
      ) : null;
    }
    if (l.state !== 'accepted')
      return (
        <span className="text-faint">
          {t('ai.prop.row.none')}
          {l.why ? `: ${l.why}` : ''}
        </span>
      );
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <StatusPill tone="green" icon="check" label={t('ai.prop.row.done')} size="sm" />
        {l.open ? <OpenAiRecord to={l.open}>{t('ai.prop.row.open')}</OpenAiRecord> : null}
      </span>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('ai.prop.window')}
      sub={t('ai.prop.sub', {
        no: p.no,
        что: p.title,
        ии: p.aiName,
        когда: formatMomentRu(new Date(p.createdAt)),
      })}
      footer={
        wait ? (
          <>
            <button
              type="button"
              data-ai-reject=""
              className={buttonClass('ghost')}
              disabled={act.busy}
              onClick={() => void reject()}
            >
              {t('ai.prop.btn.no')}
            </button>
            <div className="flex-1" />
            <button
              type="button"
              data-ai-accept=""
              className={buttonClass('cta')}
              disabled={act.busy || !picked.length || p.limit?.left === 0}
              onClick={() => void accept()}
            >
              {picked.length === p.lines.length
                ? t('ai.prop.btn.ok')
                : t('ai.prop.btn.ok_n', { n: picked.length, из: p.lines.length })}
            </button>
          </>
        ) : (
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('ai.prop.btn.close')}
          </button>
        )
      }
    >
      <div data-ai-proposal={p.id} data-state={p.state} className="flex flex-col gap-3">
        {wait ? (
          <Hint>{t('ai.prop.hint', { дата: formatDateRu(p.till) })}</Hint>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill {...PROPOSAL_LOOK[state]} label={t(`ai.prop.st.${state}`)} />
            <Hint>
              {state === 'done'
                ? [
                    t('ai.prop.st.done_hint', {
                      n: written,
                      из: p.lines.length,
                      когда: p.decidedAt ? formatMomentRu(new Date(p.decidedAt)) : '',
                    }),
                    p.direct ? t('ai.prop.st.direct') : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : t(state === 'expired' ? 'ai.prop.st.expired_hint' : 'ai.prop.st.rejected_hint')}
            </Hint>
          </div>
        )}
        {p.limit ? (
          <div data-ai-day-limit="">
            <Note tone="warn" icon="clock">
              {t(p.limit.left ? 'ai.prop.limit_left' : 'ai.prop.limit_out', p.limit)}
            </Note>
          </div>
        ) : null}
        {p.stop ? (
          <Note tone="bad" icon="lock">
            {p.stop}
          </Note>
        ) : null}
        <MiniTable
          label={t('ai.prop.table')}
          empty=""
          columns={[
            ...p.head.map((label, i) => ({ key: `c${i}`, label })),
            { key: 'state', label: '' },
          ]}
          rows={p.lines.map((l) => {
            const cells: Record<string, string> = Object.fromEntries(
              l.cells.map((x, i) => [`c${i}`, x]),
            );
            const node = status(l);
            const muted = wait && (!can(l) || off.has(l.id));
            return {
              key: l.id,
              wide: [...miniWide(cells), 'state'],
              blank: node ? [] : ['state'],
              cells: {
                ...Object.fromEntries(
                  Object.entries(cells).map(([k, x]) => [
                    k,
                    <span
                      key={k}
                      className={
                        muted
                          ? 'text-faint'
                          : p.diff && k === 'c2'
                            ? 'text-muted'
                            : p.diff && k === 'c3'
                              ? 'font-semibold'
                              : undefined
                      }
                    >
                      {x}
                    </span>,
                  ]),
                ),
                c0: wait ? (
                  <label className="inline-flex items-start gap-2">
                    <input
                      type="checkbox"
                      data-ai-line={l.id}
                      className={`${CHECKBOX_CLASS} mt-0.5`}
                      aria-label={t('ai.prop.pick', {
                        что: [l.cells[0]!.split('\n')[0]!, l.cells[1]!].join(', '),
                      })}
                      checked={can(l) && !off.has(l.id)}
                      disabled={!can(l) || act.busy}
                      onChange={() => toggle(l.id)}
                    />
                    <span className={`whitespace-pre-line ${muted ? 'text-faint' : ''}`}>
                      {l.cells[0]}
                    </span>
                  </label>
                ) : (
                  <span className="whitespace-pre-line">{l.cells[0]}</span>
                ),
                state: node,
              },
            };
          })}
        />
        {p.hints.map((hint) => (
          <Note key={hint} icon="info">
            {hint}
          </Note>
        ))}
        {p.note ? <Note icon="info">{p.note}</Note> : null}
        {p.table ? <ProposalTable table={p.table} title={p.title} /> : null}
        <ProposalExtra p={p} act={act} />
      </div>
      {form && LineForm ? (
        <LineForm
          key={form.line.id}
          p={p}
          line={form.line}
          open={form.open}
          onClose={() => setForm((v) => v && { ...v, open: false })}
        />
      ) : null}
    </Modal>
  );
}

/** Что одобряют целиком: ведомость или список выплат с итогом (доработки 01.01.2027, П14). */
function ProposalTable({
  table,
  title,
}: {
  table: NonNullable<AiProposal['table']>;
  title: string;
}) {
  return (
    <div className="grid gap-2" data-ai-table="">
      <MiniTable
        label={title}
        empty=""
        columns={table.head.map((label, i) => ({ key: `c${i}`, label, numeric: i > 0 }))}
        rows={table.rows.map((cells, r) => ({
          key: String(r),
          total: r === table.rows.length - 1,
          cells: Object.fromEntries(cells.map((v, i) => [`c${i}`, v])),
        }))}
      />
      {table.note ? <Note icon="info">{table.note}</Note> : null}
    </div>
  );
}

/** Что возвращает «Вернуть прежний…»: статью, шаблон или дашборд Витрины (версия 226). */
const BACK_TEXTS: Partial<Record<string, 'ai.dm' | 'ai.dash'>> = {
  dm_live: 'ai.dm',
  dash_pub: 'ai.dash',
};

/**
 * Кнопки своих видов (версия 224, П6; прототип `extra`): «Готовый вид статьи», «Вернуть прежний текст» и
 * «Добавить картинку в «Рассылке»».
 */
function ProposalExtra({ p, act }: { p: AiProposal; act: ReturnType<typeof useProposalAct> }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const { leave } = useWindow();
  const [preview, setPreview] = useState(false);
  const [ask, setAsk] = useState(false);
  const { cast } = p;
  const back = BACK_TEXTS[p.kind] ?? 'ai.art';
  if (!p.preview && !p.restore && !cast) return null;
  const restore = async () => {
    setAsk(false);
    if (await act.change(() => proposalCalls.restore(p.id))) toast(t(`${back}.back_done`));
  };
  return (
    <div className="flex flex-wrap gap-2">
      {p.preview ? (
        <button
          type="button"
          data-ai-preview=""
          className={buttonClass('default', 'sm')}
          onClick={() => setPreview(true)}
        >
          <Icon name="eye" size="sm" />
          {t('ai.art.preview')}
        </button>
      ) : null}
      {p.restore ? (
        <button
          type="button"
          data-ai-restore=""
          className={buttonClass('default', 'sm')}
          disabled={act.busy}
          onClick={() => setAsk(true)}
        >
          <Icon name="history" size="sm" />
          {t(`${back}.back`)}
        </button>
      ) : null}
      {cast ? (
        <button
          type="button"
          data-ai-cast=""
          className={buttonClass('default', 'sm')}
          onClick={() => {
            requestCastFromAi({ ...cast, proposal: p.id });
            leave();
            router.replace(tabHref('tg', 'cast'));
          }}
        >
          <Icon name="edit" size="sm" />
          {t('ai.cast.picture')}
        </button>
      ) : null}
      {p.preview ? (
        <KbArticlePreview article={p.preview} open={preview} onClose={() => setPreview(false)} />
      ) : null}
      <ConfirmDialog
        open={ask}
        title={t(`${back}.back_ask`)}
        text={t(`${back}.back_text`)}
        ok={t('ai.art.back_ok')}
        onConfirm={() => void restore()}
        onClose={() => setAsk(false)}
      />
    </div>
  );
}
