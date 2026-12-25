import type { UiTextKey } from '@buhuchet/domain';
import type { IconName } from '@buhuchet/ui';

/** Виды предложений словами; незнакомый вид — без подписи. */
export const AI_KIND_TEXT: Readonly<Record<string, UiTextKey>> = {
  sums: 'ai.prop.kind.sums',
  kpi: 'ai.prop.kind.kpi',
  tasks: 'ai.prop.kind.tasks',
  comments: 'ai.prop.kind.comments',
  message: 'ai.prop.kind.message',
  rep_work: 'ai.prop.kind.rep_work',
  rep_done: 'ai.prop.kind.rep_done',
  rep_none: 'ai.prop.kind.rep_none',
  rep_due: 'ai.prop.kind.rep_due',
  rep_resp: 'ai.prop.kind.rep_resp',
  rep_make: 'ai.prop.kind.rep_make',
};

/** Значок вида предложения (прототип `AI_KIND`); у незнакомого — общий. */
export const AI_KIND_ICON: Readonly<Record<string, IconName>> = {
  sums: 'coins',
  kpi: 'gauge',
  tasks: 'task',
  comments: 'chat',
  message: 'tg',
  rep_work: 'clock',
  rep_done: 'send',
  rep_none: 'ban',
  rep_due: 'calendar',
  rep_resp: 'user',
  rep_make: 'file',
};
