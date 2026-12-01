'use client';

import { lawEditionText, lawHttps, pluralForm } from '@buhuchet/domain';
import type { LawCatalog } from '@buhuchet/shared';
import { Icon } from '@buhuchet/ui';
import { LawAnchor } from '../platform-dicts/law-list';
import { useT } from '../l10n/provider';
import { kv, Para, Section, SECTIONS_CLASS } from './type-guide';

/*
 * Окно акта «Актов и редакций» у организации (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и
 * отчётов», блок 2, пункт 3; прототип v181 modules/law-links.js `lawActViewDlg`, `lawUses`; план
 * разработки 01.12.2026, этап 2, П11): только просмотр — полное название, редакция, чем внесена, адрес,
 * примечание и сколько ссылок справочников ведёт на акт, по редакциям. Кнопок правки и перевода нет.
 */

type Act = LawCatalog['acts'][number];

/** Сколько ссылок ведёт на акт, по редакциям ссылок (прототип `lawUses`; без редакции — «—»). */
export function lawUses(catalog: LawCatalog, key: string) {
  const by = new Map<string, number>();
  let n = 0;
  for (const l of catalog.links) {
    if (l.act !== key) continue;
    n++;
    const ed = lawEditionText(l.edition) || '—';
    by.set(ed, (by.get(ed) ?? 0) + 1);
  }
  return { n, by: [...by] };
}

export function LawActView({ act, catalog }: { act: Act; catalog: LawCatalog }) {
  const t = useT();
  const url = lawHttps(act.url);
  const uses = lawUses(catalog, act.key);
  return (
    <div className={SECTIONS_CLASS} data-law-act={act.key}>
      <Section title={t('law.act.sec')} icon="book">
        {kv([
          [t('pdicts.law.col.name'), act.name],
          [
            t('pdicts.law.col.edition'),
            act.edition
              ? t('law.act.edition_on', { date: lawEditionText(act.edition) })
              : t('law.act.no_edition'),
          ],
          [t('pdicts.law.col.edition_law'), act.editionLaw],
          [
            t('pdicts.law.col.url'),
            url ? (
              <LawAnchor href={url} className="[overflow-wrap:anywhere]">
                {url.replace(/^https:\/\//, '')}
              </LawAnchor>
            ) : (
              t('law.mark.no_url')
            ),
          ],
          [t('pdicts.law.col.note'), act.note],
        ])}
      </Section>
      <Section title={t('law.act.uses')} icon="list">
        <div data-law-uses={uses.n}>
          {uses.n ? (
            <Para>
              {t('law.act.uses_text', {
                n: t(`law.act.uses_n.${pluralForm(uses.n)}`, { n: uses.n }),
                list: uses.by.map(([ed, c]) => t('law.act.uses_ed', { ed, n: c })).join(', '),
              })}
            </Para>
          ) : (
            <span className="text-faint">{t('law.act.uses_none')}</span>
          )}
        </div>
      </Section>
    </div>
  );
}

/** «Открыть» внизу окна акта — только при https-адресе. */
export function LawActOpen({ act }: { act: Act }) {
  const t = useT();
  const url = lawHttps(act.url);
  if (!url) return null;
  return (
    <LawAnchor href={url} button>
      <Icon name="link" size="sm" />
      {t('law.open')}
    </LawAnchor>
  );
}
