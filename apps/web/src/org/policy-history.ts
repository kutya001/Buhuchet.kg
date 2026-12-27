import {
  AI_ACTIONS,
  bishkekDate,
  bishkekTime,
  FEATURES,
  formatDateRu,
  isAiSection,
  monthLabel,
  PAGE_SECTIONS,
  type Feature,
  type PageSection,
  weekDayOf,
  type YearMonth,
} from '@buhuchet/domain';
import type { OrgPolicyHistory } from '@buhuchet/shared';
import type { TimelineItem } from '@buhuchet/ui';
import { cpDaysText } from '../contractor-page/notice-days';
import type { Translate } from '../l10n/translate';

type HistoryItem = OrgPolicyHistory['items'][number];
type HistoryChange = HistoryItem['changes'][number];

const flags = (value: unknown): Partial<Record<Feature, boolean>> =>
  value && typeof value === 'object' ? (value as Partial<Record<Feature, boolean>>) : {};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const numbers = (value: unknown): number[] =>
  list(value).filter((v): v is number => typeof v === 'number');

/** Одно изменение «Что доступно ИИ» в истории; роли нет — «все роли». */
interface AiAccessLine {
  role: string | null;
  reset?: boolean;
  section?: string;
  what?: 'r' | 'w';
  on?: boolean;
}

function aiAccessLine(x: AiAccessLine, t: Translate): string[] {
  const who = x.role === null ? t('ai.acc.hist_all') : t('ai.acc.hist_role', { роль: x.role });
  if (x.reset) return [t('ai.acc.hist_same', { кто: who })];
  if (!x.section || !isAiSection(x.section)) return [];
  return [
    t('ai.acc.hist', {
      кто: who,
      раздел: t(`ai.sec.${x.section}`),
      что: t(x.what === 'w' ? 'ai.acc.hist_w' : 'ai.acc.hist_r'),
      да: t(x.on ? 'ai.acc.yes' : 'ai.acc.no'),
    }),
  ];
}

interface AiActLine {
  act: string;
  from: string[];
  to: string[];
}

function aiActLine(x: AiActLine, t: Translate): string[] {
  const act = AI_ACTIONS.find((a) => a === x.act);
  const roles = (names: string[]) => names.join(', ') || t('ai.act.nobody');
  return act
    ? [t('ai.act.hist', { действие: t(`ai.act.${act}`), было: roles(x.from), стало: roles(x.to) })]
    : [];
}

/** Строки одного изменения — словами, как записи прототипа (modules/org.js: log('org', 'policy', …)). */
function changeLines(change: HistoryChange, t: Translate): string[] {
  const state = (v: unknown) => t(v ? 'org.history.on' : 'org.history.off');
  switch (change.field) {
    case 'features': {
      const from = flags(change.from);
      const to = flags(change.to);
      return FEATURES.filter((f) => Boolean(from[f]) !== Boolean(to[f])).map((f) =>
        t(to[f] ? 'org.history.feature_on' : 'org.history.feature_off', {
          name: t(`org.feature.${f}`),
        }),
      );
    }
    case 'taskConfirm':
      return [t('org.history.task_confirm', { state: state(change.to) })];
    case 'reportConfirm':
      return [t('org.history.report_confirm', { state: state(change.to) })];
    // Сколько ждущих отчётов подтвердило выключение (прототип repConfSet: «…; считаются подтверждёнными: N»).
    case 'confirmedReports':
      return [t('report.confirm_off.history', { n: Number(change.to) })];
    case 'payBeforeSubmit':
      return [t('org.history.pay_first', { state: state(change.to) })];
    // Доработки 05.12.2026, П3 (прототип v195 polDiff: «Статус «В работе» у отчётов: выключено»).
    case 'inWorkStatus':
      return [t('org.history.work_st', { state: state(change.to) })];
    case 'partialPay':
      return [t('org.history.part_pay', { state: state(change.to) })];
    // Сколько отчётов «В работе» стали «К сдаче» при выключении (у каждого — строка «Истории статусов»).
    case 'inWorkReports':
      return [t('org.history.work_st_reset', { n: Number(change.to) })];
    // «Telegram контрагентов» (доработки 13.11.2026, К4; прототип pgTgOrgMount: «Отправлять «К оплате»
    // контрагентам: включено»).
    case 'cpTgPay':
      return [t('cppage.org.toggled', { name: t('cppage.org.pay'), state: state(change.to) })];
    // «Напоминать контрагентам о долге» (доработки 13.11.2026, К5).
    case 'cpTgDebt':
      return [t('cppage.org.toggled', { name: t('cppage.org.debt'), state: state(change.to) })];
    // «Контрагент может отправлять файлы» (доработки 14.11.2026, блок 2; прототип v112 `pol-cpup`).
    case 'cpFilesUpload':
      return [t('files.sent.hist.upload', { state: state(change.to) })];
    // «Внешний доступ по API» (доработки 20.11.2026: Витрина данных, блок 5, пункт 9; прототип v155
    // `dmApiMount`: «Внешний доступ по API: включён»).
    case 'extApi':
      return [t(change.to ? 'dm.api.hist_on' : 'dm.api.hist_off')];
    // «Дашборды по ссылке» (доработки 11.12.2026: дашборды, блок 5, пункт 10; прототип v207
    // `dlMount`: «Дашборды по ссылке: включены»).
    case 'dashLinks':
      return [t(change.to ? 'dm.dl.hist_on' : 'dm.dl.hist_off')];
    // «Подключение ИИ» (доработки 25.12.2026, П1; прототип v221 `aiOrgMount`).
    case 'aiEnabled':
      return [t(change.to ? 'ai.org.hist_on' : 'ai.org.hist_off')];
    // «Доступы для ИИ, роль «Бухгалтер»: «Отчёты» — читать: нет» (прототип `aiAccSet`): строки готовит сервер.
    case 'aiAccess':
      return [];
    case 'aiAccessLines':
      return list(change.to).flatMap((v) => aiAccessLine(v as AiAccessLine, t));
    // «Что ИИ может менять» (П13): действие, роли было и стало.
    case 'aiActs':
      return [];
    case 'aiActLines':
      return list(change.to).flatMap((v) => aiActLine(v as AiActLine, t));
    case 'aiDayLimit':
      return [t('ai.act.hist_limit', { было: Number(change.from), стало: Number(change.to) })];
    case 'aiFast':
      return [t(change.to ? 'ai.acc.hist_fast_on' : 'ai.acc.hist_fast_off')];
    // «Одобрять изменения прямо в чате» (версия 224, П1; прототип `aiChatMount`).
    case 'aiChat':
      return [t(change.to ? 'ai.chat.hist_on' : 'ai.chat.hist_off')];
    // Было → стало (ТЗ «История изменений учётной политики»; прототип пишет только новое значение).
    case 'confirmWaitDays':
      return [
        t('org.history.wait_days', {
          from: change.from === undefined ? '—' : Number(change.from),
          n: Number(change.to),
        }),
      ];
    case 'remindDays':
      return [
        t('org.history.remind_days', {
          from: list(change.from).join(', ') || '—',
          days: list(change.to).join(', ') || '—',
        }),
      ];
    case 'pageSections': {
      const from = new Set(list(change.from));
      const to = new Set(list(change.to));
      return PAGE_SECTIONS.filter((s: PageSection) => from.has(s) !== to.has(s)).map((s) =>
        t(to.has(s) ? 'org.history.page_on' : 'org.history.page_off', {
          name: t(`org.page.section.${s}`),
        }),
      );
    }
    // «Закрыть <месяц>» во вкладке «Списания в бонус» (задача 2.22; прототип modules/staff.js:
    // log('org', 'policy', `Месяц … закрыт отчётом о списаниях`)).
    case 'monthClosed':
      return typeof change.to === 'string' && /^\d{4}-\d{2}$/.test(change.to)
        ? [t('org.history.month_closed', { month: monthLabel(change.to as YearMonth) })]
        : [];
    // Общий чат фирмы в Telegram (поток Т, задача Т8; прототип v105 modules/tg-group.js): подключён —
    // новое название, отключён — прежнее; «бота удалили» и сводка дня.
    case 'telegramGroup':
      return typeof change.to === 'string'
        ? [t('org.history.tg_group_on', { title: change.to })]
        : typeof change.from === 'string'
          ? [t('org.history.tg_group_off', { title: change.from })]
          : [];
    case 'telegramGroupGone':
      return [t('org.history.tg_group_gone', { title: String(change.to ?? '') })];
    case 'telegramGroupSummary':
      return [
        t('org.history.tg_group_summary', {
          state: t(
            change.to ? 'org.history.tg_group_summary_on' : 'org.history.tg_group_summary_off',
          ),
        }),
      ];
    // Блок «Telegram-уведомления» (пакет 14.11.2026, блок 3; прототип v111 `tgnMount`): «Час
    // напоминаний: 09:00 → 08:30», «Недельная сводка: понедельник → пятница».
    case 'digestTime':
      return typeof change.to === 'string'
        ? [
            t('org.history.digest_time', {
              from: typeof change.from === 'string' ? change.from.slice(0, 5) : '—',
              to: change.to.slice(0, 5),
            }),
          ]
        : [];
    // «Повторять напоминание при просрочке каждый день: включено» (прототип v111 `tgnMount`).
    case 'overdueRepeat':
      return [t('org.history.overdue_repeat', { state: state(change.to) })];
    case 'weekDay':
      return [
        t('org.history.week_day', {
          from: t(`tgn.wd.${weekDayOf(Number(change.from))}`),
          to: t(`tgn.wd.${weekDayOf(Number(change.to))}`),
        }),
      ];
    // Строки «К оплате» и «Оплата за обслуживание» (поток К, этап 2; прототип v115 pgTgNoticeMount):
    // ««К оплате»: дни за 5 дней → за 5, 1 день до срока», «…: время 10:00 → 09:30»,
    // «Напоминание о долге: понедельник → пятница».
    case 'cpPayDays':
    case 'cpFeeDays':
      return [
        t('org.history.cp_days', {
          name: t(change.field === 'cpPayDays' ? 'tgn.cp_pay.title' : 'tgn.cp_fee.title'),
          from: cpDaysText(t, numbers(change.from)),
          to: cpDaysText(t, numbers(change.to)),
        }),
      ];
    case 'cpPayAt':
    case 'cpFeeAt':
      return [
        t('org.history.cp_at', {
          name: t(change.field === 'cpPayAt' ? 'tgn.cp_pay.title' : 'tgn.cp_fee.title'),
          from: typeof change.from === 'string' ? change.from : '—',
          to: typeof change.to === 'string' ? change.to : '—',
        }),
      ];
    case 'cpDebtWeekDay':
      return [
        t('org.history.cp_debt_wd', {
          from: t(`tgn.wd.${weekDayOf(Number(change.from))}`),
          to: t(`tgn.wd.${weekDayOf(Number(change.to))}`),
        }),
      ];
    default:
      return [];
  }
}

/**
 * Запись «по опроснику» одной строкой, как в прототипе (modules/onboard.js, obApply): включены и
 * выключены функции, «Задачи требуют подтверждения»; ничего не изменилось — «без изменений».
 * «Пройден заново» — опросник из учётной политики (задача 2.33).
 */
function quizText(changes: readonly HistoryChange[], again: boolean, t: Translate): string {
  const features = changes.find((c) => c.field === 'features');
  const from = flags(features?.from);
  const to = flags(features?.to);
  const names = (list: Feature[]) =>
    list.map((f) => t('onboarding.history.name', { name: t(`org.feature.${f}`) })).join(', ');
  const on = features ? FEATURES.filter((f) => !from[f] && to[f]) : [];
  const off = features ? FEATURES.filter((f) => from[f] && !to[f]) : [];
  const confirm = changes.find((c) => c.field === 'taskConfirm');
  const parts = [
    on.length ? t('onboarding.history.on', { list: names(on) }) : '',
    off.length ? t('onboarding.history.off', { list: names(off) }) : '',
    confirm
      ? t('onboarding.history.task_confirm', {
          state: t(confirm.to ? 'org.history.on' : 'org.history.off'),
        })
      : '',
  ].filter(Boolean);
  return t(again ? 'onboarding.history.again' : 'onboarding.history.first', {
    text: parts.join('; ') || t('onboarding.history.same'),
  });
}

/**
 * Запись «Истории изменений учётной политики» для ленты: дата и время по Бишкеку, что изменено
 * словами (было → стало сравнивается здесь: включена или отключена функция, новый набор дней), кто
 * изменил; создание политики — «Учётная политика по умолчанию», опросник — «по опроснику»; причина — в
 * скобках.
 */
export function policyHistoryItem(item: HistoryItem, index: number, t: Translate): TimelineItem {
  const at = new Date(item.at);
  const quiz = item.changes.find((c) => c.field === 'quiz');
  const lines =
    item.action === 'create'
      ? [t('org.history.created')]
      : quiz
        ? [quizText(item.changes, quiz.to === 'again', t)]
        : item.changes.flatMap((c) => changeLines(c, t));
  const text = lines.join('; ');
  return {
    id: `${item.at}-${index}`,
    date: formatDateRu(bishkekDate(at)),
    time: bishkekTime(at),
    text: item.reason ? t('org.history.reason', { text, reason: item.reason }) : text,
    who: item.actor ?? t('org.history.system'),
  };
}
