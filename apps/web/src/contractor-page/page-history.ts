import {
  formatSomWithUnit,
  isYearMonth,
  monthLabel,
  PAGE_SECTIONS,
  type PageSection,
} from '@buhuchet/domain';
import type { Translate } from '../l10n/translate';

/** Запись истории контрагента о его странице (сущность `contractor_page`). */
export interface PageHistoryEntry {
  action: string;
  changes: readonly { field: string; from?: unknown; to?: unknown }[];
}

const ACTION_TEXT = {
  page_on: 'cppage.hist.page_on',
  page_off: 'cppage.hist.page_off',
  page_code: 'cppage.hist.page_code',
  page_copy: 'cppage.hist.page_copy',
  page_code_copy: 'cppage.hist.page_code_copy',
  page_send: 'cppage.hist.page_send',
  page_lock: 'cppage.hist.page_lock',
  page_close: 'cppage.hist.page_close',
  // «Написать бухгалтеру» и ответ (доработки 20.12.2026, сайт П9).
  page_msg: 'cppage.hist.page_msg',
  page_msg_answer: 'cppage.hist.page_msg_answer',
} as const;

/** Telegram контрагента (прототип v92 cp-telegram.js): запрос, решение сотрудника, отключение клиентом. */
const TELEGRAM_TEXT = {
  page_tg_request: 'cppage.hist.page_tg_request',
  page_tg_on: 'cppage.hist.page_tg_on',
  page_tg_no: 'cppage.hist.page_tg_no',
  page_tg_off: 'cppage.hist.page_tg_off',
  page_tg_leave: 'cppage.hist.page_tg_leave',
  // Напоминания о долге: клиент выключил кнопкой «Не напоминать» и включил командой «Напоминать» (К5).
  page_tg_nodebt: 'cppage.hist.page_tg_nodebt',
  page_tg_debt_on: 'cppage.hist.page_tg_debt_on',
} as const;

const sectionsOf = (value: unknown): PageSection[] =>
  Array.isArray(value) ? PAGE_SECTIONS.filter((s) => value.includes(s)) : [];

/**
 * Что произошло со страницей — строкой, как в истории прототипа (`log('cp', …)`, pubSeen): включена,
 * выключена, код изменён, ссылка скопирована и отправлена, открыта с устройства, ввод закрыт после
 * неверных кодов, закрыта после 5 неверных кодов за сутки; Telegram контрагента — запрос, решение и
 * отключение с именем в Telegram; скрытые разделы — по разделу: «раздел «Оплата за обслуживание» скрыт». Подключит
 * вкладка «История» карточки контрагента (задача 2.11).
 */
export function pageHistoryText(t: Translate, entry: PageHistoryEntry): string {
  if (entry.action === 'page_open') {
    const device = entry.changes.find((c) => c.field === 'device')?.to;
    return t('cppage.hist.page_open', { device: typeof device === 'string' ? device : '' });
  }
  if (entry.action in TELEGRAM_TEXT) {
    const change = entry.changes.find((c) => c.field === 'telegram');
    const name = change?.to ?? change?.from;
    return t(TELEGRAM_TEXT[entry.action as keyof typeof TELEGRAM_TEXT], {
      name: typeof name === 'string' ? name : '',
    });
  }
  // «Напомнить в Telegram» об оплате за обслуживание и «Оплатил» под ним (доработки 14.11.2026, блок 4,
  // пункт 5; прототип v110 pgFeeSend, tgAct('cp-feepaid')): у сотрудника без права на плату записи нет.
  const fee = entry.changes.find((c) => c.field === 'tgFee' || c.field === 'tgFeePaid');
  if (fee && (entry.action === 'page_tg_pay' || entry.action === 'page_tg_paid')) {
    const p = (fee.to ?? {}) as Record<string, unknown>;
    const total = typeof p.total === 'number' ? formatSomWithUnit(p.total) : '';
    return fee.field === 'tgFee'
      ? t('cppage.hist.page_tg_fee', {
          total,
          n: typeof p.recipients === 'number' ? p.recipients : 0,
        })
      : t('cppage.hist.page_tg_fee_paid', {
          total,
          name: typeof p.name === 'string' ? p.name : '',
        });
  }
  // «Сообщение клиенту» от ИИ (доработки 25.12.2026, П11; прототип v221 `aiMsgSend`).
  const text = entry.changes.find((c) => c.field === 'tgText');
  if (text && entry.action === 'page_tg_pay') {
    const p = (text.to ?? {}) as Record<string, unknown>;
    return t('cppage.hist.page_tg_text', {
      n: typeof p.recipients === 'number' ? p.recipients : 0,
      text: typeof p.text === 'string' ? p.text : '',
    });
  }
  // «К оплате» клиенту в Telegram (задача К4; прототип v94 pgPaySend, tgAct('cp-paid'), pgTgAsk).
  if (entry.action === 'page_tg_pay' || entry.action === 'page_tg_paid') {
    const field = entry.action === 'page_tg_pay' ? 'tgPay' : 'tgPaid';
    const p = (entry.changes.find((c) => c.field === field)?.to ?? {}) as Record<string, unknown>;
    const values = {
      month: isYearMonth(String(p.month)) ? monthLabel(String(p.month)) : '',
      total: typeof p.total === 'number' ? formatSomWithUnit(p.total) : '',
    };
    return entry.action === 'page_tg_pay'
      ? t('cppage.hist.page_tg_pay', {
          ...values,
          n: typeof p.recipients === 'number' ? p.recipients : 0,
        })
      : t('cppage.hist.page_tg_paid', {
          ...values,
          name: typeof p.name === 'string' ? p.name : '',
        });
  }
  // «Я оплатил» со страницы (доработки 14.11.2026, блок 6; прототип v116 pubPaidDlg): что, сколько, чек.
  const paid = entry.changes.find((c) => c.field === 'pagePaid' || c.field === 'pagePaidFee');
  if (entry.action === 'page_paid' && paid) {
    const p = (paid.to ?? {}) as Record<string, unknown>;
    const purpose = p.purpose === 'fee' || paid.field === 'pagePaidFee' ? 'fee' : 'tax';
    const month = typeof p.month === 'string' && isYearMonth(p.month) ? p.month : null;
    const what = t(`pub.paid.what.${purpose}${month ? '_month' : ''}`, {
      month: month ? monthLabel(month).toLowerCase() : '',
    });
    const note = typeof p.note === 'string' && p.note ? p.note : '';
    return (
      t('cppage.hist.page_paid', {
        what: what.charAt(0).toLowerCase() + what.slice(1),
        sum: typeof p.amount === 'number' ? formatSomWithUnit(p.amount) : '',
        file: typeof p.file === 'string' ? p.file : '',
      }) + (note ? t('cppage.hist.page_paid_note', { note }) : '')
    );
  }
  // Код страницы в Telegram: «Забыли код?» на странице или команда бота «Код от страницы» (прототип v116).
  if (entry.action === 'page_code_tg') {
    const p = (entry.changes.find((c) => c.field === 'tgCode')?.to ?? {}) as Record<
      string,
      unknown
    >;
    const chats = Array.isArray(p.chats)
      ? p.chats.filter((x): x is string => typeof x === 'string').map((x) => `«${x}»`)
      : [];
    return t('cppage.hist.page_code_tg', {
      chats: chats.join(', '),
      via: t(p.via === 'cmd' ? 'cppage.hist.code_via.cmd' : 'cppage.hist.code_via.page'),
    });
  }
  // Вопрос клиента бухгалтеру и ответ сотрудника клиенту из Telegram (прототип pgTgAsk, pgTgAnswer).
  if (entry.action === 'page_tg_question' || entry.action === 'page_tg_answer') {
    const question = entry.action === 'page_tg_question';
    const p = (entry.changes.find((c) => c.field === (question ? 'tgQuestion' : 'tgAnswer'))?.to ??
      {}) as Record<string, unknown>;
    return t(question ? 'cppage.hist.page_tg_question' : 'cppage.hist.page_tg_answer', {
      name: typeof p.name === 'string' ? p.name : '',
      text: typeof p.text === 'string' ? p.text : '',
    });
  }
  // Обзор страницы (доработки 15.11.2026, пункт 2; прототип v120 `cphTourEnd`): посмотрел до конца
  // или закрыл на шаге N из M.
  if (entry.action === 'page_tour') {
    const num = (field: string) => {
      const v = entry.changes.find((c) => c.field === field)?.to;
      return typeof v === 'number' ? v : null;
    };
    const step = num('step');
    return step === null
      ? t('cppage.hist.page_tour_full')
      : t('cppage.hist.page_tour_step', { step, of: num('of') ?? step });
  }
  if (entry.action in ACTION_TEXT) {
    return t(ACTION_TEXT[entry.action as keyof typeof ACTION_TEXT]);
  }
  // «Напоминать о долге в Telegram» у контрагента (задача К5; прототип pgTgBoxClick, `debt`).
  const debt = entry.changes.find((c) => c.field === 'tgDebtOff');
  if (debt) return t(debt.to === true ? 'cppage.hist.debt_off' : 'cppage.hist.debt_on');
  // «Контрагент может отправлять файлы» у контрагента (доработки 14.11.2026, блок 2; прототип v112 `data-pg-up`).
  const upload = entry.changes.find((c) => c.field === 'filesUpload');
  if (upload) {
    return t('files.sent.hist.upload', {
      state: t(upload.to === true ? 'org.history.on' : 'org.history.off'),
    });
  }
  const change = entry.changes.find((c) => c.field === 'hiddenSections');
  if (!change) return '';
  const before = sectionsOf(change.from);
  const after = sectionsOf(change.to);
  return PAGE_SECTIONS.flatMap((s) => {
    const name = t(`org.page.section.${s}`);
    if (after.includes(s) && !before.includes(s))
      return [t('cppage.hist.hidden', { section: name })];
    if (before.includes(s) && !after.includes(s))
      return [t('cppage.hist.shown', { section: name })];
    return [];
  }).join('; ');
}

/** Кто сделал: открытие страницы и перерыв после неверных кодов — «Контрагент», без сотрудника. */
export function pageHistoryActor(t: Translate, actor: string | null, action?: string): string {
  // «К оплате» без автора отправила задача по расписанию (за 5 дней до срока), а не контрагент.
  if (!actor && action === 'page_tg_pay') return t('status.system');
  return actor ?? t('cppage.hist.client');
}
