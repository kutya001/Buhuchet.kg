'use client';

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { linkButtonClass } from './button';
import { Icon } from './icon';
import { useWindow } from './modal';
import type { IconName } from './icons';

/** Цвет кружка со значком плашки (`.pl-dot.<цвет>` прототипа). */
export type PlateColor = 'red' | 'yellow' | 'green' | 'blue' | 'orange' | 'purple' | 'gray';

const DOT: Record<PlateColor, string> = {
  red: 'bg-danger-bg text-danger',
  yellow: 'bg-warn-bg text-warn',
  green: 'bg-ok-bg text-ok',
  blue: 'bg-info-bg text-info',
  orange: 'bg-caution-bg text-caution',
  purple: 'bg-violet-bg text-violet',
  gray: 'bg-sel text-muted',
};

export interface PlateProps {
  id: string;
  icon: IconName;
  color: PlateColor;
  label: string;
  /**
   * Число или сумма строкой («12», «1 250,50»); нули показываются, а не пустое место (ТЗ). Без значения —
   * плашка-действие из подписи и пояснения («Добавить язык» в «Локализации»).
   */
  value?: string;
  /** Единица мелко после числа: «сом». */
  unit?: string;
  /** Пояснение под числом. */
  sub?: ReactNode;
  /** Фильтр плашки стоит в списке — плашка нажата. */
  on?: boolean;
  /** Нажатие: поставить или снять фильтр списка, открыть вкладку. Без него — только итог. */
  onClick?: () => void;
  /** Недоступная плашка-действие: видна бледной, не нажимается (прототип `disabled`, `opacity:.6`). */
  disabled?: boolean;
  /**
   * Маленькая карточка в окне (прототип v142 `.cp-hot .plate`: «что горит» на «Основном» контрагента) —
   * отступы меньше, число 20 px.
   */
  small?: boolean;
  /** Число красным (прототип `.pl-val.red`: просрочка, долг). */
  danger?: boolean;
  /** Подсказка при наведении («Открыть вкладку»). */
  title?: string;
  /** На ПК — на две колонки ряда (прототип v177 `.pl-w`: длинная сумма «Должников по обслуживанию»). */
  wide?: boolean;
}

/** Место подсказки плашки: под плашкой, не уходит за края; внизу не помещается — над ней (прототип v176). */
export function plateTipPlace(
  plate: { left: number; top: number; bottom: number },
  tip: { w: number; h: number },
  view: { w: number; h: number },
): { x: number; y: number } {
  const x = Math.min(Math.max(8, plate.left), view.w - tip.w - 8);
  let y = plate.bottom + 6;
  if (y + tip.h > view.h - 8) y = plate.top - tip.h - 6;
  return { x, y };
}

let tipEl: HTMLDivElement | null = null;

function hidePlateTip() {
  if (tipEl) tipEl.hidden = true;
}

/**
 * Подсказка плашки на ПК (доработки 29.11.2026, компактный интерфейс, п. 1; прототип v176 `#pl-tip`):
 * описание плашки при наведении мышью или фокусе с клавиатуры — окошко поверх страницы, прокрутка его не
 * обрезает; прокрутка и нажатие прячут. Текст — описание плашки (оно же остаётся для экранного диктора).
 */
function showPlateTip(plate: HTMLElement) {
  const sub = plate.querySelector('[data-plate-sub]');
  const text = sub?.textContent?.trim();
  if (!text || window.matchMedia('(max-width: 767px)').matches) return hidePlateTip();
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.setAttribute('role', 'tooltip');
    tipEl.dataset.plateTip = '';
    tipEl.className =
      'pointer-events-none fixed z-[400] max-w-[280px] animate-fade-fast rounded-lg border border-line-strong bg-raised px-2.5 py-[7px] text-[12.5px] leading-[1.4] text-muted shadow-pop motion-reduce:animate-none';
    document.body.appendChild(tipEl);
    document.addEventListener('scroll', hidePlateTip, true);
    document.addEventListener('click', hidePlateTip, true);
  }
  tipEl.textContent = text;
  tipEl.hidden = false;
  const r = plate.getBoundingClientRect();
  const { x, y } = plateTipPlace(
    r,
    { w: tipEl.offsetWidth, h: tipEl.offsetHeight },
    { w: window.innerWidth, h: window.innerHeight },
  );
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${y}px`;
}

const tipEvents = {
  onMouseEnter: (e: { currentTarget: HTMLElement }) => showPlateTip(e.currentTarget),
  onMouseLeave: hidePlateTip,
  onFocus: (e: { currentTarget: HTMLElement }) => showPlateTip(e.currentTarget),
  onBlur: hidePlateTip,
};

/**
 * Плашка-итог (прототип modules/home.js, `plate`; стили `.plate`, `.pl-top`, `.pl-dot`, `.pl-val`,
 * `.pl-sub`): значок в цветном кружке и подпись, крупное число, пояснение. Нажатая плашка-фильтр —
 * вдавлена; плашка без действия не нажимается. На ПК (доработки 29.11.2026, п. 1; прототип v176
 * css/compact.css) — одной строкой: подпись слева, число справа, пояснение — подсказкой `showPlateTip`.
 */
export function Plate({
  id,
  icon,
  color,
  label,
  value,
  unit,
  sub,
  on = false,
  onClick,
  disabled = false,
  small = false,
  danger = false,
  title,
  wide = false,
}: PlateProps) {
  const content = (
    <>
      <span
        data-plate-label
        className="flex items-center gap-2 text-[12.5px] font-semibold text-muted md:min-w-min md:flex-[1_1_0] md:gap-[7px] md:leading-[1.25] max-md:group-data-row/plates:block max-md:group-data-row/plates:text-[11.5px] max-md:group-data-row/plates:leading-[1.25] max-md:group-data-static/plates:gap-1.5 max-md:group-data-static/plates:text-[11.5px]"
      >
        <span
          data-plate-dot={color}
          className={`grid h-6 w-6 flex-none place-items-center rounded-[7px] md:h-[22px] md:w-[22px] md:rounded-[6px] max-md:group-data-row/plates:hidden max-md:group-data-static/plates:h-5 max-md:group-data-static/plates:w-5 ${DOT[color]}`}
        >
          <Icon name={icon} size="sm" />
        </span>
        {label}
      </span>
      {value !== undefined && (
        <span
          data-plate-value
          className={`leading-[1.05] font-[720] tracking-[-0.025em] tabular-nums md:ml-auto md:flex-none md:text-right md:whitespace-nowrap md:text-[19px] md:leading-[1.1] ${small ? 'text-[20px]' : 'text-[25px] max-md:text-[21px] max-md:group-data-row/plates:text-[18px] max-md:group-data-static/plates:text-[18px]'}${danger ? ' text-danger' : ''}${color === 'red' ? ' max-md:group-data-row/plates:text-danger' : ''}`}
        >
          {value}
          {unit && (
            <small className="ml-[3px] text-[13px] font-[550] tracking-normal text-faint md:ml-0.5 md:text-[11.5px] max-md:group-data-row/plates:text-[11px]">
              {unit}
            </small>
          )}
        </span>
      )}
      {sub && (
        <span
          data-plate-sub
          className="text-[12px] text-faint group-data-static/plates:leading-[1.35] md:sr-only max-md:group-data-row/plates:hidden max-md:group-data-static/plates:line-clamp-2 max-md:group-data-static/plates:text-[11px]"
        >
          {sub}
        </span>
      )}
    </>
  );
  // ПК (прототип v180 css/compact.css): подпись не уже своего длинного слова и не заходит под число —
  // переносится; число уходит строкой ниже, только когда рядом не помещается и одно слово.
  // Телефон, плашки модуля (прототип v139–v141 css/mobile.css): число сверху, подпись под ним, без
  // значка и пояснения; красное число — только у красной плашки (просрочка).
  const box = `flex min-w-0 flex-col rounded-xl border border-line bg-raised text-left text-ink md:relative md:min-h-[46px] md:flex-row md:flex-wrap md:items-center md:gap-x-2.5 md:gap-y-0.5 md:rounded-lg md:py-2 md:pr-[11px] md:pl-[9px]${wide ? ' md:col-span-2' : ''} max-md:group-data-row/plates:min-w-min max-md:group-data-row/plates:flex-[1_1_0] max-md:group-data-row/plates:flex-col-reverse max-md:group-data-row/plates:justify-end max-md:group-data-row/plates:gap-px max-md:group-data-row/plates:rounded-[10px] max-md:group-data-row/plates:px-[9px] max-md:group-data-row/plates:py-[7px] max-md:group-data-all/plates:basis-[30%] ${small ? 'gap-[5px] px-3 pt-2.5 pb-[11px]' : 'gap-[7px] px-3.5 pt-3 pb-[13px] max-md:group-data-static/plates:gap-1 max-md:group-data-static/plates:px-3 max-md:group-data-static/plates:py-2.5'}`;
  if (disabled) {
    return (
      <button
        type="button"
        data-plate={id}
        disabled
        {...tipEvents}
        className={`${box} cursor-not-allowed font-[inherit] opacity-60`}
      >
        {content}
      </button>
    );
  }
  if (!onClick) {
    return (
      <div data-plate={id} className={box} {...tipEvents}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-plate={id}
      aria-pressed={on}
      title={title}
      onClick={onClick}
      {...tipEvents}
      className={`${box} cursor-pointer font-[inherit] transition-[transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${on ? 'shadow-btn-active' : 'hover:shadow-pane max-md:hover:-translate-y-px'}`}
    >
      {content}
    </button>
  );
}

/** Подписи «Ещё N» и «Свернуть» ряда плашек на телефоне (даёт приложение из словаря). */
export interface PlatesLabels {
  more: (n: number) => string;
  less: string;
}

const PlatesLabelsContext = createContext<PlatesLabels | null>(null);

export function PlatesLabelsProvider({
  labels,
  children,
}: {
  labels: PlatesLabels;
  children: ReactNode;
}) {
  return <PlatesLabelsContext.Provider value={labels}>{children}</PlatesLabelsContext.Provider>;
}

/** Телефон: на виду три плашки; «Ещё N» раскрывает остальные, если их больше четырёх (прототип `plMob`). */
export const PLATES_ROW = 3;
export const PLATES_ALL_MAX = 4;

/** Сколько плашек прячется за «Ещё N»; 0 — все на виду. */
export function platesHidden(count: number): number {
  return count > PLATES_ALL_MAX ? count - PLATES_ROW : 0;
}

/** Раскрытые ряды плашек — по адресу страницы, до перезагрузки (прототип `PL_ALL`: на сеанс). */
const OPENED = new Set<string>();

/**
 * Статистика модуля — ряд плашек-итогов над списком (прототип `.plates`; ТЗ «Статистика модуля
 * (плашки-итоги)»): на ПК — сколько поместится, не уже 184 px (компактные плашки v176). На телефоне (прототип v139–v141,
 * решение заказчика 17.11.2026) — одна строка из трёх чисел с подписями; плашек больше четырёх —
 * «Ещё N» раскрывает остальные, «Свернуть» прячет. Скрыта кнопкой «Статистика» верхней панели
 * (`shown` = false) — ряда нет. `static` — плашки внутри окна (`.plates.static`): на ПК как все,
 * на телефоне по две в строку и компактнее — число 18 px, пояснение в две строки. Обычные плашки внутри
 * окна (активность сотрудника, счёт сотрудника) на телефоне остаются по две в строку со значком и
 * пояснением: одна строка — правило только страницы модуля (прототип `.page .plates:not(.static)`).
 */
export function Plates({
  shown = true,
  static: inWindow = false,
  children,
}: {
  shown?: boolean;
  static?: boolean;
  children: ReactNode;
}) {
  const labels = useContext(PlatesLabelsContext);
  // Одной строкой — только плашки страницы модуля: не `static` и не внутри окна.
  const { inside } = useWindow();
  const line = !inWindow && !inside;
  const row = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => {
    if (!shown || !line) return;
    setCount(row.current?.children.length ?? 0);
    setOpened(OPENED.has(window.location.pathname));
  }, [shown, line, children]);
  if (!shown) return null;
  // Без подписей (экран вне оболочки) ряд не сворачивается.
  const hidden = labels && line ? platesHidden(count) : 0;
  const all = hidden === 0 || opened;
  const toggle = () => {
    const key = window.location.pathname;
    if (opened) OPENED.delete(key);
    else OPENED.add(key);
    setOpened(!opened);
  };
  return (
    <>
      <div
        ref={row}
        data-plates
        data-static={inWindow ? '' : undefined}
        data-row={line ? '' : undefined}
        data-all={line && all ? '' : undefined}
        className={`group/plates grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-2 ${inWindow ? 'max-md:grid-cols-2' : line ? 'max-md:flex max-md:flex-nowrap max-md:gap-1.5 max-md:data-all:flex-wrap max-md:[&:not([data-all])>:nth-child(n+4)]:hidden' : 'max-md:grid-cols-2 max-md:gap-2.5'}`}
      >
        {children}
      </div>
      {labels && hidden > 0 && (
        <button
          type="button"
          data-plates-more
          aria-expanded={opened}
          onClick={toggle}
          className={`${linkButtonClass()} -mt-1.5 hidden min-h-8 self-start text-[13px] max-md:inline-flex max-md:items-center`}
        >
          {opened ? labels.less : labels.more(hidden)}
        </button>
      )}
    </>
  );
}
