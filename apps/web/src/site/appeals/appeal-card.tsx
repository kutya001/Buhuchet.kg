'use client';

import { SITE_MESSAGE_MAX, siteAppealResults, type SiteAppealResult } from '@buhuchet/domain';
import { SiteAppealReplied, type SiteAppealCard } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Hint,
  Icon,
  inputClass,
  KeyValues,
  linkButtonClass,
  MenuItems,
  Modal,
  Popover,
  useToast,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { ApiResult } from '../../api-client';
import { openContractorCard, useContractorCardOn } from '../../contractors/card-store';
import { useErrorText, useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { AppealStatusPill, appealHistoryText, appealMoment } from './appeal-look';
import { appealCalls, appealCardQuery, useAppealAct } from './appeals-data';
import { openAppealClose, openAppealContractor } from './appeals-store';

/** Блок текста посетителя (прототип `.sap-txt`): всегда обычный текст, переносы строк сохраняются. */
const Said = ({ children, out = false }: { children: string; out?: boolean }) => (
  <div
    className={`rounded-lg border px-3 py-2.5 text-[13.5px] leading-normal whitespace-pre-wrap [overflow-wrap:anywhere] ${out ? 'border-transparent bg-info-bg' : 'border-line bg-pane-alt'}`}
  >
    {children}
  </div>
);
const Head = ({ children }: { children: ReactNode }) => (
  <h3 className="m-0 mt-1.5 text-[13.5px] font-[650]">{children}</h3>
);

/** Окно карточки обращения: «Обращение не найдено» — уведомлением, иначе карточка (прототип `siteApOpen`). */
export function AppealCardWindow({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const query = useQuery(appealCardQuery(id));
  const failed = query.isError && !query.data;
  useEffect(() => {
    if (!failed) return;
    toast(t('site.ap.none'), { icon: 'lock', bad: true });
    onClose();
  }, [failed, onClose, t, toast]);
  return query.data ? <AppealCard card={query.data} open={open} onClose={onClose} /> : null;
}

function AppealCard({
  card,
  open,
  onClose,
}: {
  card: SiteAppealCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const { access } = useShell();
  const cpOn = useContractorCardOn();
  const act = useAppealAct();
  const [note, setNote] = useState(card.note);
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState('');
  const [sending, setSending] = useState(false);
  const cp = card.kind === 'cp';
  const done = card.status === 'done';

  const run = async (
    call: (v: number) => Promise<ApiResult<unknown>>,
    ok?: { text: string; icon: 'user' | 'check' },
  ) => {
    const res = await act(card, call);
    if (!res.ok) toast(errorText(res.error), { icon: 'alert', bad: true });
    else if (ok) toast(ok.text, { icon: ok.icon });
    return res.ok;
  };
  const saveNote = () => {
    const v = note.trim();
    if (v === card.note) return;
    void run(appealCalls.note(card.id, v), { text: t('site.ap.note_f.saved'), icon: 'check' });
  };
  const send = async () => {
    const text = reply.trim();
    const bad = !text
      ? t('site.ap.reply.need')
      : text.length > SITE_MESSAGE_MAX
        ? t('site.ap.too_long')
        : '';
    setReplyError(bad);
    if (bad || sending) return;
    setSending(true);
    const res = await act(card, appealCalls.reply(card.id, text));
    setSending(false);
    if (!res.ok) return setReplyError(errorText(res.error));
    setReply('');
    const telegram = SiteAppealReplied.safeParse(res.data).data?.telegram;
    toast(t(telegram ? 'site.ap.reply.sent_tg' : 'site.ap.reply.sent'), { icon: 'send' });
  };
  const goContractor = (contractorId: string) => {
    onClose();
    openContractorCard({ id: contractorId });
  };
  const cpLink = (c: { id: string; name: string }) =>
    cpOn ? (
      <button
        type="button"
        data-ap-cp={c.id}
        className={linkButtonClass()}
        onClick={() => goContractor(c.id)}
      >
        {c.name}
      </button>
    ) : (
      c.name
    );

  const facts: KeyValueItem[] = [
    cp
      ? {
          id: 'cp',
          label: t('site.ap.f.cp'),
          value: card.contractor ? cpLink(card.contractor) : card.name,
        }
      : { id: 'name', label: t('site.ap.f.name'), value: card.ownName },
    ...(!cp && card.firm ? [{ id: 'firm', label: t('site.ap.f.firm'), value: card.firm }] : []),
    { id: 'phone', label: t('site.ap.col.phone'), value: card.phoneText || '—', mono: true },
    ...(card.tg ? [{ id: 'tg', label: t('site.ap.b.tg'), value: card.tg, mono: true }] : []),
    {
      id: 'resp',
      label: t('site.ap.col.resp'),
      value: (
        <span data-ap-resp="" className="inline-flex flex-wrap items-center gap-x-2">
          {card.responsible ?? <span className="text-faint">{t('site.ap.f.resp_none')}</span>}
          {card.staff.length && !done ? (
            <Popover
              role="menu"
              label={t('site.ap.a.assign')}
              trigger={({ open: on, toggle, id: menuId }) => (
                <button
                  type="button"
                  data-ap-assign=""
                  className={linkButtonClass()}
                  aria-haspopup="menu"
                  aria-expanded={on}
                  aria-controls={menuId}
                  onClick={toggle}
                >
                  {t('site.ap.a.assign')}
                </button>
              )}
            >
              {(close) => (
                <div className="flex min-w-[220px] flex-col p-1">
                  <MenuItems
                    items={card.staff.map((p) => ({ id: p.id, label: p.name, icon: 'user' }))}
                    active={card.responsibleId ?? undefined}
                    onSelect={(userId) => {
                      close();
                      void run(appealCalls.assign(card.id, userId));
                    }}
                  />
                </div>
              )}
            </Popover>
          ) : null}
        </span>
      ),
    },
    ...(card.created
      ? [{ id: 'created', label: t('site.ap.f.created'), value: cpLink(card.created) }]
      : []),
  ];

  const contact = (href: string, icon: 'phone' | 'chat' | 'tg', label: string, out = true) => (
    <a
      className={buttonClass('default', 'sm')}
      href={href}
      data-ap-contact={icon}
      {...(out ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      <Icon name={icon} size="sm" />
      {label}
    </a>
  );

  const createContractor = () => {
    onClose();
    openAppealContractor({
      appealId: card.id,
      name: card.firm || card.ownName,
      phone: card.phone,
      contact: card.ownName,
      note: [
        card.tg ? t('site.ap.cp_note.tg', { tg: card.tg }) : '',
        t('site.ap.cp_note.from', { at: appealMoment(card.createdAt) }),
      ]
        .filter(Boolean)
        .join('. '),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      dirty={reply.trim() !== '' || note.trim() !== card.note}
      title={card.name}
      sub={`${t(`site.ap.kind.${card.kind}`)} · ${appealMoment(card.createdAt)}`}
      head={<AppealStatusPill t={t} status={card.status} result={card.result} size="md" />}
      footer={
        <>
          {card.status === 'new' ? (
            <button
              type="button"
              data-ap-take=""
              className={buttonClass()}
              onClick={() =>
                void run(appealCalls.take(card.id), { text: t('site.ap.taken'), icon: 'user' })
              }
            >
              <Icon name="user" size="sm" />
              {t('site.ap.a.take')}
            </button>
          ) : null}
          {!cp && !done && access.can('createCp') ? (
            <button
              type="button"
              data-ap-create=""
              className={buttonClass()}
              onClick={createContractor}
            >
              <Icon name="building" size="sm" />
              {t('site.ap.a.create')}
            </button>
          ) : null}
          {done ? (
            <button
              type="button"
              data-ap-reopen=""
              className={buttonClass()}
              onClick={() => void run(appealCalls.reopen(card.id))}
            >
              <Icon name="refresh" size="sm" />
              {t('site.ap.a.reopen')}
            </button>
          ) : (
            <button
              type="button"
              data-ap-close=""
              className={buttonClass('cta')}
              onClick={() => openAppealClose(card.id)}
            >
              <Icon name="check" size="sm" />
              {t('site.ap.a.close')}
            </button>
          )}
        </>
      }
    >
      <div data-ap-card={card.id} className="flex flex-col gap-3">
        <KeyValues items={facts} />
        {card.phone || card.telegram ? (
          <div className="flex flex-wrap gap-2">
            {card.phone ? contact(`tel:${card.phone}`, 'phone', t('site.ap.b.call'), false) : null}
            {card.whatsApp ? contact(card.whatsApp, 'chat', t('site.ap.b.wa')) : null}
            {card.telegram
              ? contact(`https://t.me/${card.telegram}`, 'tg', t('site.ap.b.tg'))
              : null}
          </div>
        ) : null}
        {card.needs.length ? (
          <>
            <Head>{t('site.ap.f.need')}</Head>
            <div className="flex flex-wrap gap-1.5">
              {card.needs.map((x, i) => (
                <span
                  key={i}
                  className="rounded-full bg-row-hover px-2.5 py-0.5 text-[12px] font-[550] [overflow-wrap:anywhere]"
                >
                  {x}
                </span>
              ))}
            </div>
          </>
        ) : null}
        {!cp && card.text ? (
          <>
            <Head>{t(card.kind === 'q' ? 'site.ap.f.q' : 'site.ap.f.lead')}</Head>
            <Said>{card.text}</Said>
          </>
        ) : null}
        {card.more.map((x, i) => (
          <div key={i} data-ap-more="" className="flex flex-col gap-2">
            <Head>
              {t(x.kind === 'q' ? 'site.ap.more.q' : 'site.ap.more.lead', {
                at: appealMoment(x.at),
              })}
            </Head>
            {x.by ? <Hint>{t('site.ap.more.by', { who: x.by })}</Hint> : null}
            <Said>{x.text || t('site.ap.no_text')}</Said>
            {x.needs.length ? (
              <Hint>{t('site.ap.more.need', { list: x.needs.join(', ') })}</Hint>
            ) : null}
          </div>
        ))}
        {cp ? (
          <>
            <Head>{t('site.ap.thread')}</Head>
            <div data-ap-thread="" className="flex flex-col gap-2">
              {card.messages.map((m) => (
                <div
                  key={m.id}
                  data-ap-msg={m.mine ? 'out' : 'in'}
                  className={`flex max-w-[85%] flex-col gap-[3px] ${m.mine ? 'items-end self-end' : 'self-start'}`}
                >
                  <Hint>
                    {m.mine ? (m.by ?? t('site.ap.accountant')) : card.name} · {appealMoment(m.at)}
                  </Hint>
                  <Said out={m.mine}>{m.text}</Said>
                </div>
              ))}
            </div>
            {done ? null : (
              <>
                <Field
                  id={`${id}-r`}
                  label={t('site.ap.reply')}
                  error={replyError || undefined}
                  full
                >
                  {(p) => (
                    <textarea
                      {...p}
                      rows={3}
                      maxLength={SITE_MESSAGE_MAX + 100}
                      className={inputClass({ multiline: true })}
                      placeholder={t('site.ap.reply.ph')}
                      value={reply}
                      onChange={(e) => {
                        setReply(e.target.value);
                        if (replyError) setReplyError('');
                      }}
                    />
                  )}
                </Field>
                <div>
                  <button
                    type="button"
                    data-ap-send=""
                    className={buttonClass('cta', 'sm')}
                    disabled={sending}
                    onClick={() => void send()}
                  >
                    <Icon name="send" size="sm" />
                    {t('site.ap.reply')}
                  </button>
                </div>
              </>
            )}
          </>
        ) : null}
        <Field id={`${id}-n`} label={t('site.ap.note_f')} full>
          {(p) => (
            <textarea
              {...p}
              rows={2}
              maxLength={SITE_MESSAGE_MAX}
              className={`${inputClass({ multiline: true })} min-h-[60px]`}
              placeholder={t('site.ap.note_f.ph')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onBlur={saveNote}
            />
          )}
        </Field>
        <details data-ap-history="">
          <summary className="cursor-pointer text-[13px] font-semibold text-muted">
            {t('site.ap.hist')}
          </summary>
          {card.history.map((h, i) => (
            <div key={i} className="mt-1 text-[13px]">
              <span className="text-[12px] text-muted tabular-nums">{appealMoment(h.at)}</span>{' '}
              {appealHistoryText(t, card.kind, h)}
              {h.by ? <span className="text-[12px] text-muted"> · {h.by}</span> : null}
            </div>
          ))}
        </details>
      </div>
    </Modal>
  );
}

/** «Закрыть обращение» (прототип `sapCloseDlg`): итог обязателен; «Спам» закрывает этому телефону форму сайта. */
export function AppealCloseDialog({
  id: appealId,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const query = useQuery(appealCardQuery(appealId));
  const toast = useToast();
  const failed = query.isError && !query.data;
  useEffect(() => {
    if (!failed) return;
    toast(t('site.ap.none'), { icon: 'lock', bad: true });
    onClose();
  }, [failed, onClose, t, toast]);
  return query.data ? <CloseForm card={query.data} open={open} onClose={onClose} /> : null;
}

function CloseForm({
  card,
  open,
  onClose,
}: {
  card: SiteAppealCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const act = useAppealAct();
  const [result, setResult] = useState<SiteAppealResult | null>(
    card.kind === 'cp' ? 'answered' : null,
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!result) return setError(t('site.ap.close.need'));
    if (busy) return;
    setBusy(true);
    const res = await act(card, appealCalls.close(card.id, result));
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error));
    onClose();
    toast(t('site.ap.closed'), { icon: 'check' });
  };
  const hint = (r: SiteAppealResult) =>
    r === 'spam' ? 'site.ap.close.spam_hint' : r === 'client' ? 'site.ap.close.client_hint' : null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={t('site.ap.close.title')}
      sub={card.name}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-ap-close-ok=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void save()}
          >
            {t('site.ap.a.close')}
          </button>
        </>
      }
    >
      <Field
        id={`${id}-res`}
        label={t('site.ap.close.result')}
        required
        error={error || undefined}
        full
      >
        {(p) => (
          <div
            id={p.id}
            role="radiogroup"
            aria-label={t('site.ap.close.result')}
            aria-describedby={p['aria-describedby']}
            className="flex flex-col"
          >
            {siteAppealResults(card.kind).map((r) => {
              const h = hint(r);
              return (
                <label key={r} className="flex cursor-pointer items-start gap-2.5 py-1.5">
                  <input
                    type="radio"
                    name={`${id}-result`}
                    value={r}
                    className={`${CHECKBOX_CLASS} mt-0.5`}
                    checked={result === r}
                    onChange={() => {
                      setResult(r);
                      setError('');
                    }}
                  />
                  <span className="min-w-0">
                    {t(`site.ap.res.${r}`)}
                    {h ? <Hint>{t(h)}</Hint> : null}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </Field>
    </Modal>
  );
}
