import { viaText } from '../status/via';
import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  LEAD_DOCS_KEEP_DAYS,
  LEAD_DOCS_KEEP_REJECTED_DAYS,
  type LeadStatus,
} from '@buhuchet/domain';
import type { AdminLeadCard, AdminLeadEvent } from '@buhuchet/shared';
import type { TimelineItem } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { statusName } from '../status/status-view';

// «История» окна заявки (прототип admin/leads.js — тексты `leadLog`, modules/landing.js — заявка и
// повтор с того же телефона).

/** Что произошло — строкой «Истории» (прототип: тексты `leadLog`). */
export function leadEventText(
  t: Translate,
  e: AdminLeadEvent,
  fromStand: boolean,
  /** Заявка с документами: организацию по ней создаёт «Одобрить» (прототип v114: «Одобрена: …»). */
  approved = false,
): string {
  const name = (code: LeadStatus | null) => (code ? statusName(t, 'lead', code) : '—');
  const from = name(e.from);
  const to = name(e.to);
  switch (e.kind) {
    case 'created':
      return t(fromStand ? 'leads.hist.created_stand' : 'leads.hist.created');
    case 'repeat':
      return t(e.text ? 'leads.hist.repeat_note' : 'leads.hist.repeat');
    case 'note':
      return t('leads.hist.note');
    // Заявитель нажал «Старт» по ссылке «Подключить Telegram» (доработки 14.11.2026, блок 1, пункт 2).
    case 'tg':
      return t('leads.hist.tg', { name: e.text ?? '' });
    case 'rollback':
      return t('leads.hist.rollback', { from, to, reason: e.text ?? '' });
    case 'org':
      return e.from && e.from !== e.to
        ? t(approved ? 'leads.hist.approved_status' : 'leads.hist.org_status', {
            from,
            to,
            name: e.text ?? '',
          })
        : t(approved ? 'leads.hist.approved' : 'leads.hist.org', { name: e.text ?? '' });
    // Файлы заявки удалены по сроку (прототип v114 ldPurge): после отказа или без решения.
    case 'docs':
      return e.text === 'rejected'
        ? t('leads.hist.docs_rejected', { days: LEAD_DOCS_KEEP_REJECTED_DAYS })
        : t('leads.hist.docs_kept', { days: LEAD_DOCS_KEEP_DAYS });
    // Второй шаг: сколько файлов; `other` — повтор из другого браузера, `tg` — привязка Telegram снята
    // (docs/deviations.md п. О-225).
    case 'docs_in': {
      const [n = '', ...marks] = (e.text ?? '').split(' ');
      return (
        t('leads.hist.docs_in', { n }) +
        (marks.includes('other') ? t('leads.hist.docs_in_other') : '') +
        (marks.includes('tg') ? t('leads.hist.docs_in_tg') : '')
      );
    }
    case 'docs_ask':
      return t(e.text === 'telegram' ? 'leads.hist.ask_telegram' : 'leads.hist.ask_whatsapp');
    case 'status':
      return e.text
        ? t('leads.hist.status_reason', { from, to, reason: e.text })
        : t('leads.hist.status', { from, to });
  }
}

/** Пояснение под файлами заявки (прототип ldCardBox `.hint`): срок, «удалены», «переданы организации». */
export function leadDocsHint(t: Translate, l: AdminLeadCard): string {
  const dateOf = (iso: string) => formatDateRu(bishkekDate(new Date(iso)));
  if (l.docsGoneAt) return t('leads.docs.gone_at', { date: dateOf(l.docsGoneAt) });
  if (l.org) return t('leads.docs.to_org', { name: l.org.name });
  if (!l.docsPurgeAt) return '';
  const date = dateOf(l.docsPurgeAt);
  return l.status === 'rejected'
    ? t('leads.docs.till_rejected', { date, days: LEAD_DOCS_KEEP_REJECTED_DAYS })
    : t('leads.docs.till', { date });
}

/** «История» — сверху новые (прототип: `o.hist.slice().reverse()`). */
export function leadHistoryItems(t: Translate, l: AdminLeadCard): TimelineItem[] {
  return l.history
    .map((e, i) => {
      const at = new Date(e.at);
      return {
        id: `${e.at}-${i}`,
        date: formatDateRu(bishkekDate(at)),
        time: bishkekTime(at),
        text: leadEventText(t, e, l.fromStand, l.legalForm !== null),
        who: e.actor,
        via: viaText(t, e.via),
      };
    })
    .reverse();
}
