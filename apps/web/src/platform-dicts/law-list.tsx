'use client';

import { lawHttps, lawLabel, lawMarks, type LawLinkValue } from '@buhuchet/domain';
import { buttonClass, Icon, linkButtonClass } from '@buhuchet/ui';
import type { ReactNode } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';

/*
 * Показ ссылок на закон (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 4–5;
 * прототип v181 modules/law-links.js: lawHtml, lawA, lawLabel, lawMarks; план разработки 01.12.2026,
 * этап 1, П7 и этап 2, П10, П13). Одно место для Админки и для организаций: ссылка `<a>` — только из
 * `lawHttps` (https без пробелов, кавычек и угловых скобок), всегда в новой вкладке без адреса нашей
 * страницы; подпись и пометки — текстом. Страницу закона платформа не загружает.
 */

export type LawLinkShown = Pick<
  LawLinkValue,
  'act' | 'place' | 'edition' | 'url' | 'exact' | 'opensAt' | 'verify'
>;

/**
 * Ссылка открывается в новой вкладке без адреса нашей страницы (прототип lawA): ровно `target`, `rel` и
 * `referrerPolicy` — в одном месте для всех экранов. Нажатие не доходит до строки списка под ссылкой.
 * `button` — вид кнопки («Открыть» внизу окна акта), `small` — вид маленькой кнопки-ссылки в строке.
 */
export function LawAnchor({
  href,
  children,
  button = false,
  small = false,
  className = '',
}: {
  href: string;
  children: ReactNode;
  button?: boolean;
  small?: boolean;
  className?: string;
}) {
  // Адрес проверяется здесь ещё раз, кто бы его ни передал: не https — текст, а не `<a>` (П13).
  const url = lawHttps(href);
  if (!url) return <span className={className || undefined}>{children}</span>;
  const look = button
    ? buttonClass('default')
    : small
      ? `${linkButtonClass()} inline-flex items-center gap-1`
      : 'text-link underline decoration-1 underline-offset-[3px]';
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className={`${look}${className ? ` ${className}` : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  );
}

/**
 * Открыть ссылку на закон из пункта меню, где `<a>` не поставить («Открыть» акта в Админке): та же
 * проверка `lawHttps`, новая вкладка без `opener` и адреса нашей страницы. Других мест, где ссылка на
 * закон открывается не через `LawAnchor`, нет.
 */
export function openLawUrl(href: string | null | undefined) {
  const url = lawHttps(href);
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
}

/** Акт для подписи ссылки: ключ и короткое название (у Админки и у организации). */
export type LawActName = { readonly key: string; readonly shortName: string };

/** Подпись ссылки: «Налоговый кодекс, ст. 423 · ред. 06.08.2026». */
export const lawLinkLabel = (t: Translate, l: LawLinkShown, acts: readonly LawActName[]) =>
  lawLabel(l, acts.find((a) => a.key === l.act)?.shortName, (ed) => t('law.ed', { ed }));

/** Серые пометки ссылки словами: «адрес уточняется», «откроется: глава 25», «сверить». */
export const lawMarkTexts = (t: Translate, l: LawLinkShown) =>
  lawMarks(l).map((m) =>
    m.kind === 'opens' ? t('law.mark.opens', { at: m.at }) : t(`law.mark.${m.kind}`),
  );

/**
 * Ссылки записи по одной в строке (прототип lawHtml): подпись — ссылкой, только если адрес https;
 * пометки — серым после точки; нет ссылок — ничего. Одно место показа ссылок на закон и в Админке, и у
 * организаций (план 01.12.2026, этап 2, П10, П13): `<a>` — только из `lawHttps`, подпись и пометки — текстом.
 */
export function LawList({
  links,
  acts,
}: {
  links: readonly LawLinkShown[];
  acts: readonly LawActName[];
}) {
  const t = useT();
  const shown = links.filter((l) => l.act || l.place);
  if (!shown.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]" data-law-list="">
      {shown.map((l, i) => {
        const url = lawHttps(l.url);
        const label = lawLinkLabel(t, l, acts);
        const marks = lawMarkTexts(t, l);
        return (
          <li key={i} className="flex items-start gap-1.5" data-law-link="">
            <Icon name="link" size="sm" className="mt-[3px] flex-none text-muted" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {url ? <LawAnchor href={url}>{label}</LawAnchor> : <span>{label}</span>}
              {marks.length ? (
                <span className="text-[12px] text-faint"> · {marks.join(' · ')}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
