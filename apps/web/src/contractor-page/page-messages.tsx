'use client';

import {
  bishkekDate,
  bishkekTime,
  pageDateWords,
  pluralForm,
  SITE_MESSAGE_MAX,
} from '@buhuchet/domain';
import type { PageMessages } from '@buhuchet/shared';
import { buttonClass, Field, Icon, inputClass, Modal, useToast } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useId, useState, type ReactNode } from 'react';
import { callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import type { PageAddress } from './page-telegram';

/*
 * «Сообщения» и «Написать бухгалтеру» на странице контрагента (доработки 20.12.2026, сайт П9; прототип v212
 * `pubMsgSec`, `siteCpMsgDlg`). Запрос идёт под адресом страницы (`/<организация>/inn/<ИНН>/message`): только
 * туда браузер отправляет cookie этой ссылки.
 */

/** Итог в заголовке: «3 сообщения, ответов: 1». */
export function pageMessagesSum(t: Translate, m: PageMessages): string {
  if (!m.total) return '';
  const all = `${m.total} ${t(`pub.msg.count.${pluralForm(m.total)}`)}`;
  return m.answers ? `${all}, ${t('pub.msg.answers', { n: m.answers })}` : all;
}

/** Последние сообщения: свои — справа, ответы бухгалтера — слева; текст — всегда обычный текст. */
export function PageMessagesSection({
  messages,
  today,
}: {
  messages: PageMessages;
  today: string;
}) {
  const t = useT();
  if (!messages.items.length) return <span className="text-faint">{t('pub.msg.empty')}</span>;
  return (
    <div data-pub-msgs="" className="flex flex-col gap-2">
      {messages.items.map((m) => {
        const at = new Date(m.at);
        const who = m.mine
          ? t('pub.msg.you')
          : [t('pub.msg.accountant'), m.by].filter(Boolean).join(' · ');
        return (
          <div
            key={m.id}
            data-pub-m={m.mine ? 'out' : 'in'}
            className={`flex max-w-[85%] flex-col gap-[3px] ${m.mine ? 'items-end self-end' : 'self-start'}`}
          >
            <span className="text-[11.5px] text-muted">
              {who} · {pageDateWords(bishkekDate(at), today)}, {bishkekTime(at)}
            </span>
            <div
              className={`rounded-lg border px-3 py-2.5 text-[13.5px] leading-normal whitespace-pre-wrap [overflow-wrap:anywhere] ${m.mine ? 'border-transparent bg-info-bg' : 'border-line bg-pane-alt'}`}
            >
              {m.text}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** «Написать бухгалтеру»: кнопка раздела «Сообщения» и блока «Связь» и окно с одним полем. */
export function usePageMessage(
  address: PageAddress,
  orgName: string,
  onSent: () => void,
): { button: ReactNode; dialog: ReactNode } {
  const t = useT();
  const [slot, setSlot] = useState({ n: 0, open: false });
  return {
    button: (
      <button
        type="button"
        data-pub-msg=""
        className={buttonClass('default', 'sm')}
        onClick={() => setSlot((s) => ({ n: s.n + 1, open: true }))}
      >
        <Icon name="chat" size="sm" />
        {t('pub.msg.write')}
      </button>
    ),
    dialog: slot.n ? (
      <MessageDialog
        key={slot.n}
        address={address}
        orgName={orgName}
        open={slot.open}
        onClose={() => setSlot((s) => ({ ...s, open: false }))}
        onSent={onSent}
      />
    ) : null,
  };
}

function MessageDialog({
  address,
  orgName,
  open,
  onClose,
  onSent,
}: {
  address: PageAddress;
  orgName: string;
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const router = useRouter();
  const errorText = useErrorText();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const value = text.trim();
    if (!value) return setError(t('pub.msg.need'));
    if (value.length > SITE_MESSAGE_MAX) return setError(t('pub.msg.too_long'));
    if (busy) return;
    setBusy(true);
    const res = await callApi(() =>
      fetch(`/${address.slug}/inn/${address.inn}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value }),
      }),
    );
    setBusy(false);
    if (!res.ok) {
      // Предел в час и закрытая страница — словами сервера; остальное — «Не удалось отправить», текст остаётся.
      const known = res.status === 429 || res.status === 404;
      return setError(known ? errorText(res.error) : t('pub.msg.fail'));
    }
    onClose();
    toast(t('pub.msg.sent'), { icon: 'send' });
    onSent();
    router.refresh();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={t('pub.msg.write')}
      sub={orgName}
      dirty={text.trim() !== ''}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-pub-msg-send=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void send()}
          >
            <Icon name="send" size="sm" />
            {t('pub.msg.send')}
          </button>
        </>
      }
    >
      <Field
        id={`${id}-t`}
        label={t('pub.msg.f')}
        required
        hint={t('pub.msg.f_hint')}
        error={error || undefined}
        full
      >
        {(p) => (
          <textarea
            {...p}
            rows={5}
            maxLength={SITE_MESSAGE_MAX + 100}
            className={inputClass({ multiline: true })}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError('');
            }}
          />
        )}
      </Field>
    </Modal>
  );
}
