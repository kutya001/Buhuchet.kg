import type { UiTextKey } from '@buhuchet/domain';
import type { IconName } from '@buhuchet/ui';

/** Виды предложений словами; незнакомый вид — без подписи. */
export const AI_KIND_TEXT: Readonly<Record<string, UiTextKey>> = {
  sums: 'ai.prop.kind.sums',
  kpi: 'ai.prop.kind.kpi',
  tasks: 'ai.prop.kind.tasks',
  comments: 'ai.prop.kind.comments',
  message: 'ai.prop.kind.message',
};

/** Значок вида предложения (прототип `AI_KIND`); у незнакомого — общий. */
export const AI_KIND_ICON: Readonly<Record<string, IconName>> = {
  sums: 'coins',
  kpi: 'gauge',
  tasks: 'task',
  comments: 'chat',
  message: 'tg',
};
