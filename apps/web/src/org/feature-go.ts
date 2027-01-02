'use client';

import { FEATURES } from '@buhuchet/domain';
import { useToast, useWindow } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { flashTarget } from '../kb/kb-go';
import { useT } from '../l10n/provider';
import { useShell } from '../shell/context';

/** Настройки, которые включаются не в списке «Функции», а в «Настройках»: их блоки на экране. */
const SETTINGS: Readonly<Record<string, string>> = {
  ai: '[data-ai-org]',
  api: '[data-ext-api]',
  dash: '[data-dash-links]',
};

/**
 * Ссылка на место, где включается функция, — `#feat:<код>` в новости и статье (доработки 02.01.2027,
 * Ф1; прототип v229 `featGo`): «Моя организация» → «Учётная политика» со строкой функции, у
 * подключения ИИ, API и дашбордов по ссылке — «Настройки». Кому модуль недоступен — уведомление.
 */
export function useFeatureGo(
  hrefOf: (module: string, tab: string | null) => string | null,
): (feature: string) => void {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const { access } = useShell();
  const { leave, inside } = useWindow();
  return useCallback(
    (feature) => {
      const block = Object.hasOwn(SETTINGS, feature) ? SETTINGS[feature]! : null;
      if (!block && !(FEATURES as readonly string[]).includes(feature)) {
        return toast(t('fh.go.unknown'), { bad: true, icon: 'alert' });
      }
      if (access.admin) return toast(t('fh.go.admin'), { icon: 'info' });
      const href = hrefOf('org', block ? 'settings' : 'policy');
      if (!href) return toast(t('fh.go.denied'), { icon: 'lock' });
      leave();
      if (inside) router.replace(href);
      else router.push(href);
      flashTarget(block ?? `[data-feat-row="${feature}"]`, undefined, href);
    },
    [access.admin, hrefOf, inside, leave, router, t, toast],
  );
}
