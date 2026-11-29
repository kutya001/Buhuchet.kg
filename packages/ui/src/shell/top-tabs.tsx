'use client';

import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../icon';
import { Popover } from '../popover';
import { CountBadge } from './badge';
import type { ShellLink, ShellTab } from './types';

const DefaultLink: ShellLink = (props) => <a {...props} />;

export interface TopTabsProps {
  tabs: readonly ShellTab[];
  activeTab: string | null;
  /** Название ряда вкладок для экранного диктора (название модуля). */
  label: string;
  /** «Ещё» — подпись кнопки со скрытыми вкладками (число — после неё) и подсказка со списком их названий. */
  more: string;
  moreTitle: (names: string) => string;
  Link?: ShellLink;
}

/** Сколько вкладок с конца ряда ушло в «Ещё»: ключи и сумма красных счётчиков на кнопке. */
export function overflowSummary(
  tabs: readonly ShellTab[],
  hidden: readonly string[],
): { list: ShellTab[]; red: number } {
  const list = tabs.filter((t) => hidden.includes(t.id));
  const red = list.reduce(
    (sum, t) =>
      sum + (t.count && t.count.tone === 'red' && !t.count.dot ? Number(t.count.value) || 0 : 0),
    0,
  );
  return { list, red };
}

/**
 * Подгонка вкладок в верхней панели ПК (доработки 29.11.2026, компактный интерфейс, п. 2; прототип
 * v176–v179 `tabsFitTop`, `tabsCenter` в ui/shell.js): не помещаются — по шагам: часы без даты и
 * вкладки плотнее, потом вкладки без значков, потом последние вкладки (кроме открытой) уходят в
 * «Ещё N ▾». Поместились — ряд сдвигается к середине верхней панели, насколько позволяет свободное
 * место между лупой и часами. Возвращает ключи вкладок, ушедших в «Ещё».
 */
function fitTop(nav: HTMLElement, row: HTMLElement, more: HTMLElement): string[] {
  const header = nav.closest('header');
  const box = row.parentElement as HTMLElement;
  const over = () => row.scrollWidth > row.clientWidth + 2;
  box.style.left = '';
  row.dataset.fit = 'full';
  if (header) header.dataset.tight = 'false';
  more.hidden = true;
  const items = [...row.children] as HTMLElement[];
  for (const x of items) x.removeAttribute('data-ov');
  if (over() && header) header.dataset.tight = 'true';
  if (over()) row.dataset.fit = 'tight';
  if (over()) row.dataset.fit = 'labels';
  const hidden: string[] = [];
  if (over()) {
    more.hidden = false;
    const tabs = items.filter((x) => x.dataset.tabId);
    for (let i = tabs.length - 1; i >= 0 && over(); i--) {
      const tab = tabs[i]!;
      if (tab.getAttribute('aria-selected') === 'true') continue;
      tab.setAttribute('data-ov', '');
      hidden.unshift(tab.dataset.tabId!);
      // Подпись «Ещё N» растёт вместе с числом скрытых: меряем с ней.
      const n = more.querySelector('[data-top-more-n]');
      if (n) n.textContent = String(hidden.length);
    }
    // Черта между группами без видимой вкладки после неё не нужна.
    for (const sep of items.filter((x) => x.hasAttribute('data-tab-sep'))) {
      let next = sep.nextElementSibling as HTMLElement | null;
      while (next && next.hasAttribute('data-ov')) next = next.nextElementSibling as HTMLElement;
      if (!next || !next.dataset.tabId) sep.setAttribute('data-ov', '');
    }
  }
  if (!over() && header) {
    const b = nav.getBoundingClientRect();
    const r = box.getBoundingClientRect();
    const p = header.getBoundingClientRect();
    const shift = p.left + p.width / 2 - (r.left + r.width / 2);
    const left = Math.max(r.left - b.left, 0);
    const right = Math.max(b.right - r.right, 0);
    box.style.left = `${Math.round(Math.max(-left, Math.min(right, shift)))}px`;
  }
  return hidden;
}

/**
 * Вкладки модуля в верхней панели ПК (доработки 29.11.2026, компактный интерфейс, п. 2 и v179;
 * прототип `#tb-tabs`, css/compact.css `.tb-tabs`): после лупы, по центру панели; не помещаются —
 * плотнее, без значков, последние — в «Ещё N ▾» с суммой красных счётчиков, в меню — названия со
 * счётчиками. На телефоне ряда нет: вкладки остаются строкой под панелью (`TabRow`).
 */
export function TopTabs({
  tabs,
  activeTab,
  label,
  more,
  moreTitle,
  Link = DefaultLink,
}: TopTabsProps) {
  const nav = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLSpanElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);

  useLayoutEffect(() => {
    const n = nav.current;
    const r = row.current;
    const m = moreRef.current;
    if (!n || !r || !m) return;
    const fit = () => {
      if (!n.offsetParent) return;
      const next = fitTop(n, r, m);
      setHidden((was) => (was.join() === next.join() ? was : next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(n);
    // Шрифты догрузились — ширина вкладок другая (прототип v179).
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [tabs, activeTab]);

  const { list, red } = overflowSummary(tabs, hidden);

  return (
    <div
      ref={nav}
      data-top-tabs=""
      className="flex min-w-0 flex-[1_1_0] items-center justify-center max-md:hidden"
    >
      <div className="relative flex max-w-full min-w-0 flex-[0_1_auto] items-center gap-1">
        <div
          ref={row}
          role="tablist"
          aria-label={label}
          data-fit="full"
          className="group/tt flex min-w-0 flex-[0_1_auto] gap-1 overflow-hidden p-0.5 data-[fit=labels]:gap-[3px] data-[fit=tight]:gap-[3px]"
        >
          {tabs.map((t, i) => {
            const on = t.id === activeTab;
            const sep = i > 0 && !!t.group && t.group !== tabs[i - 1]!.group;
            return (
              <Fragment key={t.id}>
                {sep ? (
                  <span
                    aria-hidden="true"
                    data-tab-sep
                    className="mx-0.5 my-1 w-px flex-none self-stretch bg-line data-ov:hidden"
                  />
                ) : null}
                <Link
                  href={t.href}
                  role="tab"
                  aria-selected={on}
                  title={t.title ?? t.label}
                  data-tab-id={t.id}
                  className={`inline-flex flex-none cursor-pointer items-center gap-1.5 rounded-full border px-[11px] py-[5px] text-[12.5px] font-[550] whitespace-nowrap no-underline transition-[background-color,color] duration-200 group-data-[fit=labels]/tt:gap-[5px] group-data-[fit=labels]/tt:px-2 group-data-[fit=tight]/tt:gap-[5px] group-data-[fit=tight]/tt:px-2 data-ov:hidden ${on ? 'border-transparent bg-raised text-ink shadow-flat' : 'border-line bg-pane-alt text-muted hover:bg-raised hover:text-ink'}`}
                >
                  <span className="inline-grid group-data-[fit=labels]/tt:hidden">
                    <Icon name={t.icon} size="tab" />
                  </span>
                  <span>{t.label}</span>
                  {t.count && (
                    <CountBadge
                      count={t.count}
                      className="min-w-[18px] px-[5px]! text-[10.5px]! leading-4!"
                    />
                  )}
                </Link>
              </Fragment>
            );
          })}
        </div>
        <span ref={moreRef} hidden className="inline-flex flex-none">
          <Popover
            label={`${more} ${list.length}`}
            role="menu"
            placement="bottom-end"
            className="relative inline-flex"
            trigger={({ open, toggle, id }) => (
              <button
                type="button"
                onClick={toggle}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={id}
                title={moreTitle(list.map((t) => t.label).join(', '))}
                data-top-more=""
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-pane-alt px-[11px] py-[5px] text-[12.5px] font-[550] whitespace-nowrap text-muted hover:bg-raised hover:text-ink"
              >
                <span>
                  {more} <span data-top-more-n="">{list.length}</span>
                </span>
                {red > 0 && (
                  <CountBadge
                    count={{ value: red, tone: 'red' }}
                    className="min-w-[18px] px-[5px]! text-[10.5px]! leading-4!"
                  />
                )}
                <Icon name="down" size="sm" />
              </button>
            )}
          >
            {(close) => (
              <div className="flex min-w-[200px] flex-col p-1">
                {list.map((t) => (
                  <Link
                    key={t.id}
                    href={t.href}
                    role="menuitem"
                    onClick={close}
                    data-top-more-tab={t.id}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-ink no-underline hover:bg-hover"
                  >
                    <Icon name={t.icon} size="sm" />
                    <span className="flex-1">{t.label}</span>
                    {t.count && <CountBadge count={t.count} />}
                  </Link>
                ))}
              </div>
            )}
          </Popover>
        </span>
      </div>
    </div>
  );
}
