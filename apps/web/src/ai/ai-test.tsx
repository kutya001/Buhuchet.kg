'use client';

import { Pill } from '@buhuchet/ui';
import { useT } from '../l10n/provider';

/** Жёлтая метка «Тестовый стенд» (версия 224, П2): чтобы не спутать стенд с рабочим сайтом. */
export function AiTestTag() {
  const t = useT();
  return (
    <span data-ai-test="">
      <Pill tone="warn" icon="alert" size="sm">
        {t('ai.test.tag')}
      </Pill>
    </span>
  );
}
