'use client';

import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import { Icon } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useT } from '../l10n/provider';
import { prodCalStateQuery, viewOf } from '../prod-cal/prod-cal-data';
import { showProdCalDay } from '../prod-cal/prod-cal-store';
import { currentTheme, toggleTheme } from './browser';
import { useShell } from './context';
import { tabHref } from './modules';

/** День недели даты ГГГГ-ММ-ДД: 1 — понедельник … 7 — воскресенье. */
export function isoWeekday(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * Открыть «Производственный календарь» на дне (доработки 23.12.2026, П2; прототип v215 `pcalOpen`):
 * у организации — в «Справочниках», в Админке — в «Справочниках платформы».
 */
function useOpenCalendar() {
  const router = useRouter();
  const { access } = useShell();
  const href = access.admin ? tabHref('pdicts', 'calendar') : tabHref('dicts', 'cal');
  return {
    href,
    open: (day: IsoDate, how: 'push' | 'replace' = 'push') => {
      showProdCalDay(day);
      router[how](href);
    },
  };
}

/**
 * Дата и время по Бишкеку в верхней панели: «Вс 29.11.2026 20:48» (доработки 29.11.2026, компактный
 * интерфейс, v177: день недели сокращённо), подсказка — «Воскресенье, 29.11.2026 20:48, Бишкек ·
 * выходной» (у нерабочего дня — его название). Обновляются в начале каждой минуты. Вкладкам верхней
 * панели не хватает места — дата скрывается, день недели и время остаются (`data-tight` верхней
 * панели). Время — настоящее, по часам устройства. Нажатие открывает «Производственный календарь».
 */
export function Clock({ initial }: { initial: number }) {
  const t = useT();
  const calendarTab = useOpenCalendar();
  // Первый показ — время сервера, тот же текст и в браузере, поэтому разметка совпадает.
  const [now, setNow] = useState(() => new Date(initial));
  // Календарь нужен только подсказке: читаем его, когда на часы навели или перешли клавишей Tab.
  const [asked, setAsked] = useState(false);
  const calendar = useQuery({ ...prodCalStateQuery, enabled: asked }).data;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Сразу после показа — часы устройства, дальше — в начале каждой минуты.
    const tick = (delay: number) => {
      timer = setTimeout(() => {
        setNow(new Date());
        tick(60_000 - (Date.now() % 60_000) + 50);
      }, delay);
    };
    tick(0);
    return () => clearTimeout(timer);
  }, []);

  const iso = bishkekDate(now);
  const date = formatDateRu(iso);
  const time = bishkekTime(now);
  const wd = isoWeekday(iso);
  const day = t(`shell.dow_full.${wd}` as UiTextKey);
  const view = calendar ? viewOf(calendar) : null;
  const off = view ? !view.working(iso) : wd >= 6;
  const holiday = view && off ? view.holiday(iso) : '';
  const title = holiday
    ? t('shell.clock_title_holiday', { day, date, time, name: holiday })
    : t(off ? 'shell.clock_title_off' : 'shell.clock_title_day', { day, date, time });
  return (
    <button
      type="button"
      data-clock=""
      title={t('shell.clock_open', { title })}
      onPointerEnter={() => setAsked(true)}
      onFocus={() => setAsked(true)}
      onClick={() => calendarTab.open(iso)}
      className="cursor-pointer rounded-md border-0 bg-transparent px-2 py-[5px] font-[550] text-inherit hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-blue"
    >
      <span className="mr-1.5 font-semibold text-muted">{t(`shell.dow.${wd}` as UiTextKey)}</span>
      <span className="mr-1.5 font-[450] text-faint group-data-[tight=true]/top:hidden max-md:hidden">
        {date}
      </span>
      <span>{time}</span>
    </button>
  );
}

const watchTheme = (changed: () => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
};

const SHEET_TOP_BUTTON =
  'flex min-h-12 min-w-0 cursor-pointer items-center gap-[9px] rounded-lg border border-line bg-pane-alt px-3 py-2 text-left text-[14px] font-semibold text-ink focus-visible:outline-2 focus-visible:outline-brand-blue';
const SHEET_TOP_SMALL = 'block text-[12px] font-medium text-muted';

/**
 * Верх панели «Меню» на телефоне (прототип v215 `.sheet-top`): дата с переходом в календарь и смена
 * темы одним нажатием — панель при смене темы остаётся открытой.
 */
export function SheetTop({ onClose, leave }: { onClose: () => void; leave: () => void }) {
  const t = useT();
  const pathname = usePathname();
  const calendarTab = useOpenCalendar();
  const theme = useSyncExternalStore(watchTheme, currentTheme, () => 'light' as const);
  const today = bishkekDate(new Date());
  const day = t(`shell.dow_full.${isoWeekday(today)}` as UiTextKey).toLowerCase();
  return (
    <div className="grid grid-cols-2 gap-1.5 pt-1 pb-0.5" data-sheet-top="">
      <button
        type="button"
        data-sheet-calendar=""
        className={SHEET_TOP_BUTTON}
        onClick={() => {
          // Календарь уже открыт — панель просто закрывается, как у выбора открытого модуля.
          if (pathname === calendarTab.href) {
            onClose();
            showProdCalDay(today);
            return;
          }
          leave();
          calendarTab.open(today, 'replace');
        }}
      >
        <Icon name="calendar" />
        <span className="min-w-0">
          {formatDateRu(today)}
          <small className={SHEET_TOP_SMALL}>{t('shell.sheet_calendar', { day })}</small>
        </span>
      </button>
      <button
        type="button"
        data-sheet-theme=""
        className={SHEET_TOP_BUTTON}
        onClick={(e) => toggleTheme(e.currentTarget)}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        <span className="min-w-0">
          {t(theme === 'dark' ? 'shell.sheet_theme.light' : 'shell.sheet_theme.dark')}
          <small className={SHEET_TOP_SMALL}>
            {t(theme === 'dark' ? 'shell.sheet_theme.now_dark' : 'shell.sheet_theme.now_light')}
          </small>
        </span>
      </button>
    </div>
  );
}
