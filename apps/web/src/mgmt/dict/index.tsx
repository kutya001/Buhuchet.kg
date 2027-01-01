'use client';

import { Hint, Segments } from '@buhuchet/ui';
import { useEffect, useEffectEvent } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { tabSubStore, useTabSub, useTabSubParam } from '../../shell/tab-sub';
import { useMoneyWindows } from '../ops/windows';
import { SetupNote } from '../setup/setup-note';
import { AccountsList, CategoriesList, SuppliersList } from './lists';

type Section = 'sup' | 'cats' | 'accs';

/** «Учёт» → «Справочники»: поставщики, статьи расходов, счета и касса (К2; прототип v229 renderMaDict). */
export function MgmtDict() {
  const t = useT();
  const { addRequest, clearAddRequest } = useShell();
  const windows = useMoneyWindows();
  useTabSubParam('ma', 'dict');
  const sub = (useTabSub('ma', 'dict') ?? 'sup') as Section;
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  const start = useEffectEvent((id: string) => {
    if (id === 'supplier') windows.newSupplier();
    else if (id === 'category') windows.category();
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-ma-dict={sub}>
      <SetupNote />
      <Segments
        label={t('tab.ma.dict')}
        value={sub}
        onChange={(v) => tabSubStore.set('ma', 'dict', v)}
        options={(['sup', 'cats', 'accs'] as const).map((value) => ({
          value,
          label: t(`ma.dict.${value}`),
        }))}
      />
      <Hint>{t(`ma.dict.${sub}_hint`)}</Hint>
      {sub === 'sup' ? (
        <SuppliersList windows={windows} />
      ) : sub === 'cats' ? (
        <CategoriesList windows={windows} />
      ) : (
        <AccountsList windows={windows} />
      )}
      {windows.dialogs}
    </div>
  );
}
