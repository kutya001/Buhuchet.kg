'use client';

import {
  bishkekDate,
  formatDateRu,
  LEAD_DOCS_LINK_DAYS,
  leadName,
  whatsAppLink,
  type LEAD_DOCS_WAYS,
} from '@buhuchet/domain';
import { AdminLeadCard, type AdminLead, type LeadDocsLink } from '@buhuchet/shared';
import { buttonClass, Field, Icon, inputClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiFailure } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { askLeadDocs, leadCardQuery, leadDocsLinkQuery, useLeadsRefresh } from './leads-data';

/**
 * «Запросить документы» (доработки 22.12.2026, П6; прототип v215 `leadDocsAsk`): ссылка заявителю на
 * второй шаг. Скопировать, отправить в WhatsApp (сообщение отправляет сам администратор) или в Telegram
 * (отправляет бот). Отправленное попадает в «Историю» заявки.
 */
export function LeadAskDocsDialog({
  lead,
  open,
  onClose,
}: {
  lead: AdminLead;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useLeadsRefresh();
  const query = useQuery(leadDocsLinkQuery(lead.id));
  const [busy, setBusy] = useState(false);
  const link: LeadDocsLink | undefined = query.data;
  const tgOff = link && !link.tgLinked ? t('leads.ask.tg_off') : '';

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast(t('leads.ask.copied'), { icon: 'copy' });
    } catch {
      toast(t('leads.ask.copy_failed'), { bad: true });
    }
  };

  const done = async (way: (typeof LEAD_DOCS_WAYS)[number]) => {
    if (busy) return;
    setBusy(true);
    const res = await askLeadDocs(lead.id, { way });
    setBusy(false);
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const card = AdminLeadCard.safeParse(res.data);
    if (card.success) client.setQueryData(leadCardQuery(lead.id).queryKey, card.data);
    if (way === 'telegram') toast(t('leads.ask.sent_tg'), { icon: 'tg' });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('leads.act.ask_docs')}
      sub={leadName(lead)}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('leads.card.close')}
          </button>
          <button
            type="button"
            data-lead-ask="whatsapp"
            className={buttonClass('default')}
            disabled={!link || busy}
            onClick={() => {
              if (!link) return;
              window.open(whatsAppLink(lead.phone, link.text), '_blank', 'noopener,noreferrer');
              void done('whatsapp');
            }}
          >
            <Icon name="chat" size="sm" />
            {t('leads.ask.whatsapp')}
          </button>
          <button
            type="button"
            data-lead-ask="telegram"
            className={`${buttonClass('cta')} aria-disabled:opacity-50 aria-disabled:shadow-none`}
            disabled={!link || busy}
            aria-disabled={tgOff ? true : undefined}
            title={tgOff || undefined}
            onClick={() =>
              tgOff ? toast(tgOff, { bad: true, icon: 'lock' }) : void done('telegram')
            }
          >
            <Icon name="tg" size="sm" />
            {t('leads.ask.telegram')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-lead-ask-docs={lead.id}>
        {query.isError ? (
          <Note tone="bad" alert>
            {errorText(
              query.error instanceof ApiFailure
                ? query.error.error
                : { code: 'unknown', message: '' },
            )}
          </Note>
        ) : null}
        <p className="m-0 leading-[1.55]">{t('leads.ask.text')}</p>
        <Field
          id={`${id}-url`}
          label={t('leads.ask.link')}
          hint={
            link
              ? t('leads.ask.till', {
                  days: LEAD_DOCS_LINK_DAYS,
                  date: formatDateRu(bishkekDate(new Date(link.expiresAt))),
                })
              : undefined
          }
          full
        >
          {(c) => (
            <div className="flex gap-2">
              <input
                {...c}
                readOnly
                data-lead-ask-url=""
                className={`${inputClass()} min-w-0 flex-1 font-mono`}
                value={link?.url ?? ''}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                data-lead-ask-copy=""
                className={buttonClass('default')}
                disabled={!link}
                onClick={() => void copy()}
              >
                <Icon name="copy" size="sm" />
                {t('leads.ask.copy')}
              </button>
            </div>
          )}
        </Field>
      </div>
    </Modal>
  );
}
