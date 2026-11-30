'use client';

import { formatDateRu, pluralForm, type IsoDate } from '@buhuchet/domain';
import type { AdminTechDocsMeta } from '@buhuchet/shared';
import { buttonClass, Icon, Note } from '@buhuchet/ui';
import { useEffect, type ReactNode } from 'react';
import { useT } from '../l10n/provider';
import { APP_PATH } from '../shell/modules';
import { techDocsStore, useTechDocsState } from './techdocs-data';
import { tdocWindows } from './techdocs-windows';

export const tdocDay = (date: string) =>
  /^\d{4}-\d{2}-\d{2}/.test(date) ? formatDateRu(date.slice(0, 10) as IsoDate) : date;

/** Открыто окно или всплывающее окошко программы: Esc сначала закрывает его. */
export const overlayOpen = () => document.querySelector('[data-window], [data-popover]') !== null;

/*
 * «На весь экран» — один режим на весь модуль (доработки 29.11.2026, блок 1; прототип v170 tdFull):
 * левая панель и нижняя панель телефона прячутся, верхняя панель с вкладками остаётся, браузер по
 * возможности переходит в полноэкранный режим. Окна открываются поверх. Выход — кнопкой «Обычный вид»,
 * Esc (сначала закрывается открытое окно) или уходом из модуля.
 */
let browserFull = false;

export function setTdocFull(on: boolean) {
  if (on === techDocsStore.get().full) return;
  techDocsStore.setFull(on);
  document.body.classList.toggle('td-full-on', on);
  const root = document.documentElement;
  if (on && !document.fullscreenElement && typeof root.requestFullscreen === 'function') {
    browserFull = true;
    root.requestFullscreen().catch(() => {
      browserFull = false;
    });
  }
  if (!on && browserFull) {
    browserFull = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }
  techDocsStore.post({ full: on });
  // Рамка «Схемы связей» подгоняет высоту под новую область модуля.
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

/** Esc закрывает окно «Документации», без него — полноэкранный режим (из рамки схемы и браузера). */
export function tdocEsc() {
  if (tdocWindows.closeTop()) return;
  if (techDocsStore.get().full && !overlayOpen()) setTdocFull(false);
}

let mounted = 0;
let unlisten: (() => void) | null = null;

function listen() {
  // Esc в программе (фокус вне схемы): окна закрывают себя сами, без окон — обычный вид.
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !techDocsStore.get().full || overlayOpen()) return;
    e.preventDefault();
    setTdocFull(false);
  };
  // Esc в полноэкранном режиме браузера забирает сам браузер: выходим из него, а Esc срабатывает как
  // обычно — закрывает открытое окно, без окон возвращает обычный вид.
  const browser = () => {
    if (document.fullscreenElement || !browserFull) return;
    browserFull = false;
    if (techDocsStore.get().full) tdocEsc();
  };
  window.addEventListener('keydown', key, true);
  document.addEventListener('fullscreenchange', browser);
  return () => {
    window.removeEventListener('keydown', key, true);
    document.removeEventListener('fullscreenchange', browser);
  };
}

/**
 * Режим «На весь экран» на экране модуля: слушатели — один раз на все экраны вкладок (на телефоне при
 * листании видны две вкладки); уход из модуля снимает режим.
 */
export function useTdocFullMode() {
  useEffect(() => {
    mounted += 1;
    if (mounted === 1) unlisten = listen();
    return () => {
      mounted -= 1;
      if (mounted > 0) return;
      unlisten?.();
      unlisten = null;
      // Соседняя вкладка модуля монтируется следом — режим остаётся.
      setTimeout(() => {
        const here = window.location.pathname;
        if (mounted === 0 && here !== `${APP_PATH}/tdocs` && !here.startsWith(`${APP_PATH}/tdocs/`))
          setTdocFull(false);
      }, 0);
    };
  }, []);
}

/** Кнопка режима на строке версии каждой вкладки (прототип tdHead). */
function FullButton() {
  const t = useT();
  const { full } = useTechDocsState();
  return (
    <button
      type="button"
      data-td-full={full ? 'on' : ''}
      aria-pressed={full}
      title={t(full ? 'tdocs.full.off.title' : 'tdocs.full.title')}
      className={`${buttonClass('default', 'sm')} -mt-1 ml-auto flex-none max-md:mt-0 max-md:ml-0`}
      onClick={() => setTdocFull(!full)}
    >
      <Icon name={full ? 'minimize' : 'maximize'} size="sm" />
      {t(full ? 'tdocs.full.off' : 'tdocs.full')}
    </button>
  );
}

/**
 * Строка версии (прототип tdVer): по какому коммиту продукта собрано описание API и какой версии
 * описание базы, справа — «На весь экран»; описание API старее схемы — жёлтое предупреждение.
 */
export function VersionLine({ meta, extra }: { meta: AdminTechDocsMeta; extra?: ReactNode }) {
  const t = useT();
  const { api: a, schema: s } = meta;
  return (
    <>
      <div
        data-td-version=""
        className="flex items-start gap-2 text-[12.5px] leading-normal text-muted max-md:flex-wrap"
      >
        <Icon name="info" size="sm" />
        <span>
          {t('tdocs.ver.repo', { repo: a.repo })} <b>{a.branch}</b>
          {t('tdocs.ver.commit')} <code className="text-[12px]">{a.commit}</code>{' '}
          {t('tdocs.ver.rest', {
            date: tdocDay(a.date),
            methods: t(`tdocs.methods.${pluralForm(a.methods)}`, { n: a.methods }),
            version: s.version ?? '—',
            updated: tdocDay(s.updated),
            tables: t(`tdocs.tables.${pluralForm(s.tables)}`, { n: s.tables }),
          })}
        </span>
        {extra}
        <FullButton />
      </div>
      {meta.stale ? (
        <Note tone="beta" icon="alert">
          {t('tdocs.ver.stale')}
        </Note>
      ) : null}
    </>
  );
}
