'use client';

import { bishkekDate, bishkekTime, formatDateRu, type UiTextKey } from '@buhuchet/domain';
import { useEffect, useState } from 'react';
import { useT } from '../l10n/provider';

/** День недели даты ГГГГ-ММ-ДД: 1 — понедельник … 7 — воскресенье. */
export function isoWeekday(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * Дата и время по Бишкеку в верхней панели: «Вс 29.11.2026 20:48» (доработки 29.11.2026, компактный
 * интерфейс, v177: день недели сокращённо), подсказка — «Воскресенье, 29.11.2026 20:48, Бишкек ·
 * выходной» («выходной» — в субботу и воскресенье). Обновляются в начале каждой минуты. Вкладкам
 * верхней панели не хватает места — дата скрывается, день недели и время остаются
 * (`data-tight` верхней панели). Время — настоящее, по часам устройства.
 */
export function Clock({ initial }: { initial: number }) {
  const t = useT();
  // Первый показ — время сервера, тот же текст и в браузере, поэтому разметка совпадает.
  const [now, setNow] = useState(() => new Date(initial));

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
  return (
    <span
      data-clock=""
      title={t(wd >= 6 ? 'shell.clock_title_off' : 'shell.clock_title_day', { day, date, time })}
    >
      <span className="mr-1.5 font-semibold text-muted">{t(`shell.dow.${wd}` as UiTextKey)}</span>
      <span className="mr-1.5 font-[450] text-faint group-data-[tight=true]/top:hidden max-md:hidden">
        {date}
      </span>
      <span>{time}</span>
    </span>
  );
}
