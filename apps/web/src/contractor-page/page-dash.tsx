'use client';

import { formatDateRu, pluralForm } from '@buhuchet/domain';
import type { PageDashLink } from '@buhuchet/shared';
import { buttonClass, Icon, MONO_CLASS, Note } from '@buhuchet/ui';
import { useCallback, useState } from 'react';
import { api, callApi } from '../api-client';
import { useDashData, type DashPartInput } from '../dm/dash/dash-data';
import { DashView } from '../dm/dash/dash-view';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useCopy } from './page-pay';
import type { PageAddress } from './page-telegram';

/*
 * Блок «Дашборды» страницы контрагента (доработки 11.12.2026: дашборды, блок 7, пункт 2; идея 7;
 * прототип v207 `dlCpSec`, `dlCpMount`): действующие ссылки, выданные этому контрагенту. «Открыть» —
 * прямо в блоке без второго кода (страница уже открыта по своему коду), «На весь экран», «Открыть
 * отдельно» — адрес ссылки и её код для другого устройства. Данные — `/api/page/<адрес>/dash/<номер>/data`:
 * только строки этого контрагента, открытие пишется в журнал ссылки «Со страницы контрагента».
 */

/** «2 дашборда» — итог свёрнутого раздела (прототип `plural(L.length,'дашборд','дашборда','дашбордов')`). */
export function pageDashSum(t: Translate, n: number): string {
  return t(`pub.dash.count.${pluralForm(n)}`, { n });
}

export function PageDashSection({
  links,
  address,
  cpName,
}: {
  links: readonly PageDashLink[];
  address: PageAddress;
  cpName: string;
}) {
  const t = useT();
  const copy = useCopy();
  // `n` — номер нажатия «На весь экран»: открыть уже открытый блок сразу на весь экран.
  const [open, setOpen] = useState<{ id: string; full: boolean; n: number } | null>(null);
  return (
    <div className="flex flex-col gap-2.5" data-pub-dash="">
      {links.map((k) => {
        const on = open?.id === k.id;
        return (
          <div
            key={k.id}
            className="flex min-w-0 flex-col gap-2 border-b border-line pb-2.5 last:border-b-0 last:pb-0"
            data-pub-dash-item={k.id}
          >
            <div className="min-w-0">
              <b>{k.templateName}</b>
              <div className="text-[12px] text-muted">
                {t('pub.dash.hint', { name: k.name, date: formatDateRu(k.till) })}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={buttonClass(on ? 'cta' : 'default', 'sm')}
                aria-expanded={on}
                data-pub-dash-open={k.id}
                onClick={() => setOpen(on ? null : { id: k.id, full: false, n: 0 })}
              >
                <Icon name={on ? 'up' : 'eye'} size="sm" />
                {t(on ? 'pub.dash.close' : 'pub.dash.open')}
              </button>
              <button
                type="button"
                className={buttonClass('default', 'sm')}
                data-pub-dash-full={k.id}
                onClick={() => setOpen({ id: k.id, full: true, n: (open?.n ?? 0) + 1 })}
              >
                <Icon name="maximize" size="sm" />
                {t('pub.dash.full')}
              </button>
              <a
                className={buttonClass('default', 'sm')}
                href={k.path}
                target="_blank"
                rel="noopener noreferrer"
                title={t('pub.dash.apart_title')}
                data-pub-dash-apart={k.id}
              >
                <Icon name="link" size="sm" />
                {t('pub.dash.apart')}
              </a>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                {t('pub.dash.code')}
                <button
                  type="button"
                  className={`${MONO_CLASS} cursor-pointer rounded-md border border-dashed border-line-strong bg-transparent px-1.5 py-0.5 text-[13px] text-ink`}
                  data-pub-dash-code={k.id}
                  onClick={() => void copy(k.code, t('pub.dash.copied'))}
                >
                  {k.code}
                </button>
              </span>
            </div>
            {on ? (
              <PageDash
                key={`${k.id}-${open.n}`}
                address={address}
                link={k}
                cpName={cpName}
                full={open.full}
                onFull={(full) => setOpen((o) => (o ? { ...o, full } : o))}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function PageDash({
  address,
  link,
  cpName,
  full,
  onFull,
}: {
  address: PageAddress;
  link: PageDashLink;
  cpName: string;
  full: boolean;
  onFull: (full: boolean) => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const fetchPart = useCallback(
    (input: DashPartInput) =>
      callApi(() =>
        api.api.page[':slug'][':inn'].dash[':id'].data.$post({
          param: { slug: address.slug, inn: address.inn, id: link.id },
          json: input,
        }),
      ),
    [address.slug, address.inn, link.id],
  );
  const st = useDashData(link.id, fetchPart);
  if (st.error && !st.refreshing) {
    return (
      <Note tone="bad" icon="alert" alert>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 grow" data-pub-dash-error="">
            {errorText(st.error)}
          </span>
          <button type="button" className={buttonClass('default', 'sm')} onClick={st.refresh}>
            {t('dm.pub.retry')}
          </button>
        </div>
      </Note>
    );
  }
  if (!st.data) {
    return (
      <div
        className="min-h-[200px] rounded-xl border border-line bg-raised"
        aria-busy="true"
        data-dd-loading=""
      />
    );
  }
  if (!st.data.dash) {
    return (
      <Note tone="warn" icon="alert">
        {t('err.dm_link_unavailable')}
      </Note>
    );
  }
  return (
    <div data-dd-out="">
      <DashView
        mode="cp"
        dash={st.data.dash}
        data={st.data}
        label={link.templateName}
        cpName={cpName}
        refreshing={st.refreshing}
        onRefresh={st.refresh}
        initialFull={full}
        onFullChange={onFull}
      />
    </div>
  );
}
