'use client';

import { formatMomentRu } from '@buhuchet/domain';
import { AI_MESSAGE_MAX, type AiProposal, type AiProposalLine } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Hint,
  Icon,
  inputClass,
  Modal,
  Note,
  StatusPill,
  useToast,
} from '@buhuchet/ui';
import { useId, useState } from 'react';
import { openContractorCard, useContractorCardOn } from '../contractors/card-store';
import { useT } from '../l10n/provider';
import { BotChat } from '../tgadm/bot-chat';
import { parseSent, proposalCalls, useProposalAct } from './proposal-data';
import { PROPOSAL_LOOK } from './proposal-dialog';

/** Шаги окна: «1. Текст», «2. Отправка» (прототип `.ai-stp`). */
function Steps({ at }: { at: 1 | 2 }) {
  const t = useT();
  return (
    <ol className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[13px]">
      {([1, 2] as const).map((n) => (
        <li
          key={n}
          aria-current={n === at ? 'step' : undefined}
          className={`inline-flex items-center gap-1.5 ${n === at ? 'font-bold text-ink' : n < at ? 'font-[550] text-ok' : 'text-muted'}`}
        >
          {n < at ? <Icon name="check" size="sm" /> : null}
          {t(n === 1 ? 'ai.msg.step1' : 'ai.msg.step2')}
        </li>
      ))}
    </ol>
  );
}

/** Название и ИНН клиента; `big` — на шаге «Отправка»: видно, кому уйдёт (прототип `.ai-to-h`). */
function ClientName({ line, big = false }: { line: AiProposalLine; big?: boolean }) {
  const t = useT();
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
      <b className={`min-w-0 [overflow-wrap:anywhere] ${big ? 'text-[19px] leading-tight' : ''}`}>
        {line.message!.name}
      </b>
      <span className={`text-muted ${big ? 'text-[15px]' : 'text-[13px]'}`}>
        {t('ai.msg.inn', { инн: line.message!.inn })}
      </span>
    </span>
  );
}

const live = (l: AiProposalLine) => l.state !== 'rejected';

/**
 * «Сообщение клиенту» (доработки 25.12.2026, П11; прототип v221 `aiMsgDlg`): шаг 1 — текст, его правят и
 * принимают; шаг 2 — кому уйдёт и как это увидит клиент, отдельной кнопкой «Отправить». Закрытое между
 * шагами окно ждёт в «Ждут моих действий».
 */
export function MessageDialog({
  p,
  open,
  onClose,
}: {
  p: AiProposal;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [edit, setEdit] = useState(false);
  const common = { p, open, onClose };
  if (p.state !== 'wait' && p.state !== 'text')
    return (
      <Modal
        open={open}
        onClose={onClose}
        size="mid"
        title={t('ai.msg.window')}
        sub={p.title}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('ai.prop.btn.close')}
          </button>
        }
      >
        <div data-ai-message={p.id} data-state={p.state} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill
              {...PROPOSAL_LOOK[p.state]}
              label={p.state === 'done' ? t('ai.msg.done') : t(`ai.prop.st.${p.state}`)}
            />
            <Hint>{formatMomentRu(new Date(p.decidedAt ?? p.createdAt))}</Hint>
          </div>
          {p.lines
            .filter((l) => l.state === 'sent' || l.state === 'copied')
            .map((l) => (
              <Box
                key={l.id}
                title={t(l.state === 'sent' ? 'ai.msg.row.sent_tg' : 'ai.msg.row.copied', {
                  кто: l.message!.name,
                })}
              >
                <div className="text-[13.5px] whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {l.message!.text}
                </div>
              </Box>
            ))}
        </div>
      </Modal>
    );
  return p.state === 'text' && !edit ? (
    <SendStep {...common} onBack={() => setEdit(true)} />
  ) : (
    <TextStep {...common} onDone={() => setEdit(false)} />
  );
}

function TextStep({
  p,
  open,
  onClose,
  onDone,
}: {
  p: AiProposal;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const uid = useId();
  const act = useProposalAct(p.id);
  // Отправленное не правят; снятые раньше клиенты — без галочки.
  const lines = p.lines.filter((l) => l.state !== 'sent');
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, l.message!.text])),
  );
  const [off, setOff] = useState<ReadonlySet<string>>(
    () => new Set(lines.filter((l) => !live(l)).map((l) => l.id)),
  );
  const [checked, setChecked] = useState(false);
  const many = p.lines.length > 1;
  const picked = lines.filter((l) => !off.has(l.id));
  const empty = (l: AiProposalLine) => !texts[l.id]!.trim();

  const accept = async () => {
    setChecked(true);
    if (picked.some(empty)) return;
    const done = await act.change(() =>
      proposalCalls.text(p.id, {
        lines: picked.map((l) => ({ id: l.id, text: texts[l.id]!.trim() })),
      }),
    );
    if (done) onDone();
  };
  const reject = async () => {
    if (await act.change(() => proposalCalls.reject(p.id))) {
      toast(t('ai.msg.toast.no'), { icon: 'x' });
      onClose();
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      dirty={lines.some((l) => texts[l.id] !== l.message!.text)}
      title={t('ai.msg.window')}
      sub={t('ai.msg.sub1')}
      footer={
        <>
          {p.lines.some((l) => l.state === 'sent') ? null : (
            <button
              type="button"
              data-ai-reject=""
              className={buttonClass('ghost')}
              disabled={act.busy}
              onClick={() => void reject()}
            >
              {t('ai.prop.btn.no')}
            </button>
          )}
          <div className="flex-1" />
          <button
            type="button"
            data-ai-text-ok=""
            className={buttonClass('cta')}
            disabled={act.busy || !!p.stop || !picked.length}
            onClick={() => void accept()}
          >
            {many ? t('ai.msg.btn.text_n', { n: picked.length }) : t('ai.msg.btn.text')}
          </button>
        </>
      }
    >
      <div
        data-ai-message={p.id}
        data-state={p.state}
        data-step="1"
        className="flex flex-col gap-3"
      >
        <Steps at={1} />
        {p.stop ? (
          <Note tone="bad" icon="lock">
            {p.stop}
          </Note>
        ) : null}
        {lines.map((l) => {
          const id = `${uid}-${l.id}`;
          return (
            <Box key={l.id}>
              <div className="flex items-start gap-2">
                {many ? (
                  <input
                    type="checkbox"
                    data-ai-line={l.id}
                    className={`${CHECKBOX_CLASS} mt-0.5`}
                    aria-label={t('ai.msg.pick', { кто: l.message!.name })}
                    checked={!off.has(l.id)}
                    onChange={(e) => {
                      const next = new Set(off);
                      if (e.target.checked) next.delete(l.id);
                      else next.add(l.id);
                      setOff(next);
                    }}
                  />
                ) : null}
                <ClientName line={l} />
              </div>
              {off.has(l.id) ? null : (
                <Field
                  id={id}
                  label={t('ai.msg.text')}
                  hint={t('ai.msg.text_hint', { n: AI_MESSAGE_MAX, кнопка: l.message!.button })}
                  error={checked && empty(l) ? t('ai.msg.text_empty') : undefined}
                  full
                >
                  {(f) => (
                    <textarea
                      {...f}
                      data-ai-text=""
                      rows={6}
                      maxLength={AI_MESSAGE_MAX}
                      className={`${inputClass({ multiline: true })} min-h-32`}
                      value={texts[l.id]}
                      onChange={(e) => setTexts({ ...texts, [l.id]: e.target.value })}
                    />
                  )}
                </Field>
              )}
            </Box>
          );
        })}
        {p.note ? <Note icon="info">{p.note}</Note> : null}
      </div>
    </Modal>
  );
}

function SendStep({
  p,
  open,
  onClose,
  onBack,
}: {
  p: AiProposal;
  open: boolean;
  onClose: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const act = useProposalAct(p.id);
  const cards = useContractorCardOn();
  const lines = p.lines.filter(live);
  const ready = p.stop ? [] : lines.filter((l) => l.state === 'text' && !l.why);
  const why = p.stop ?? lines.find((l) => l.why)?.why ?? undefined;

  const send = async () => {
    const res = await act.run(
      () => proposalCalls.send(p.id),
      parseSent,
      (v) => v.proposal,
    );
    if (!res) return;
    const [first] = res.sent;
    if (!first) return toast(res.why ?? t('ai.msg.toast.again'), { icon: 'info' });
    if (res.proposal.state === 'done') onClose();
    toast(
      res.sent.length === 1
        ? t('ai.msg.toast.sent', { кто: first.name })
        : t('ai.msg.toast.sent_n', { n: res.sent.length }),
      {
        icon: 'tg',
        ...(res.sent.length === 1 && cards
          ? {
              action: {
                label: t('ai.msg.toast.history'),
                run: () => openContractorCard({ id: first.contractorId }, 'hist'),
              },
            }
          : {}),
      },
    );
  };
  const copy = async (l: AiProposalLine) => {
    try {
      await navigator.clipboard.writeText(l.message!.text);
    } catch {
      // Браузер не дал буфер обмена: текст виден в окне, его можно выделить; строка остаётся ждать.
      return toast(l.message!.text, { icon: 'copy' });
    }
    if (await act.change(() => proposalCalls.copied(p.id, l.id)))
      toast(t('ai.msg.toast.copied'), { icon: 'copy' });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('ai.msg.window')}
      sub={t('ai.msg.sub2')}
      footer={
        <>
          <button
            type="button"
            data-ai-back=""
            className={buttonClass('ghost')}
            disabled={act.busy}
            onClick={onBack}
          >
            <Icon name="edit" size="sm" />
            {t('ai.msg.btn.back')}
          </button>
          <div className="flex-1" />
          <button
            type="button"
            data-ai-send=""
            className={buttonClass('cta')}
            disabled={act.busy || !ready.length}
            title={ready.length ? undefined : why}
            onClick={() => void send()}
          >
            <Icon name="send" size="sm" />
            {lines.length > 1 && ready.length
              ? t('ai.msg.btn.send_n', { n: ready.length })
              : t('ai.msg.btn.send')}
          </button>
        </>
      }
    >
      <div
        data-ai-message={p.id}
        data-state={p.state}
        data-step="2"
        className="flex flex-col gap-3"
      >
        <Steps at={2} />
        {p.stop ? (
          <Note tone="bad" icon="lock">
            {p.stop}
          </Note>
        ) : null}
        {lines.map((l) => {
          const m = l.message!;
          return (
            <Box key={l.id}>
              <div className="flex">
                <ClientName line={l} big />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {m.recipients.map((r) => (
                  <StatusPill key={r} tone="blue" icon="tg" label={r} size="sm" />
                ))}
                {l.state === 'sent' ? (
                  <StatusPill tone="green" icon="check" label={t('ai.msg.row.sent')} size="sm" />
                ) : l.state === 'copied' ? (
                  <StatusPill tone="green" icon="copy" label={t('ai.msg.toast.copied')} size="sm" />
                ) : l.why ? (
                  <StatusPill tone="orange" icon="alert" label={l.why} size="sm" />
                ) : null}
              </div>
              <BotChat
                who={m.name}
                plain={false}
                list={[
                  {
                    kind: 'message',
                    message: {
                      heading: m.heading,
                      sub: m.sub,
                      text: m.text,
                      buttons: [[{ text: m.button, action: 'cp-ask' }]],
                    },
                  },
                ]}
                onPress={() => toast(t('ai.msg.toast.client_btn'), { icon: 'chat' })}
              />
              {l.state === 'text' && l.why ? (
                <div>
                  <button
                    type="button"
                    data-ai-copy=""
                    className={buttonClass('default', 'sm')}
                    disabled={act.busy}
                    onClick={() => void copy(l)}
                  >
                    <Icon name="copy" size="sm" />
                    {t('ai.msg.btn.copy')}
                  </button>
                </div>
              ) : null}
            </Box>
          );
        })}
        <Hint>{t('ai.msg.later')}</Hint>
      </div>
    </Modal>
  );
}
