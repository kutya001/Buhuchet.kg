'use client';

import {
  MonthLabelsProvider,
  PlatesLabelsProvider,
  ToastProvider,
  WindowProvider,
  type MaxPrefs,
  type MonthLabels,
  type PlatesLabels,
  type ToastLabels,
  type WindowLabels,
} from '@buhuchet/ui';
import { useMemo, type ReactNode } from 'react';
import { useT } from '../l10n/provider';
import { saveMaxPrefs } from './browser';

/**
 * Окна и уведомления `@buhuchet/ui` с текстами словаря и выбором «На весь экран» на этом устройстве —
 * для оболочки и отдельных страниц (образцы компонентов).
 */
export function UiProviders({
  initialMax,
  children,
}: {
  initialMax: MaxPrefs;
  children: ReactNode;
}) {
  const t = useT();
  const windowLabels = useMemo<WindowLabels>(
    () => ({
      maximize: t('window.maximize'),
      restore: t('window.restore'),
      maximizeHint: t('window.maximize_hint'),
      close: t('window.close'),
      cancel: t('btn.cancel'),
      confirm: t('btn.confirm'),
      discardTitle: t('window.discard_title'),
      discardText: t('window.discard_text'),
      discardOk: t('window.discard_ok'),
      discardStay: t('window.discard_stay'),
      tabPosition: (n, total) => t('window.tab_position', { n, total }),
    }),
    [t],
  );
  const toastLabels = useMemo<ToastLabels>(
    () => ({ close: t('toast.close'), closeTitle: t('toast.close_title') }),
    [t],
  );
  const platesLabels = useMemo<PlatesLabels>(
    () => ({ more: (n) => t('plates.more', { n }), less: t('plates.less') }),
    [t],
  );
  const monthLabels = useMemo<MonthLabels>(
    () => ({
      months: Array.from({ length: 12 }, (_, i) => t(`report.month.${(i + 1) as 1}`)),
      month: t('month_input.month'),
      year: t('month_input.year'),
    }),
    [t],
  );
  return (
    <WindowProvider labels={windowLabels} initialMax={initialMax} onMaxChange={saveMaxPrefs}>
      <ToastProvider labels={toastLabels}>
        <PlatesLabelsProvider labels={platesLabels}>
          <MonthLabelsProvider labels={monthLabels}>{children}</MonthLabelsProvider>
        </PlatesLabelsProvider>
      </ToastProvider>
    </WindowProvider>
  );
}
