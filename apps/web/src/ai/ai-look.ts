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
  ma_exp: 'ai.prop.kind.ma_exp',
  ma_pay: 'ai.prop.kind.ma_pay',
  ma_move: 'ai.prop.kind.ma_move',
  ma_prem: 'ai.prop.kind.ma_prem',
  ma_abs: 'ai.prop.kind.ma_abs',
  ma_ok: 'ai.prop.kind.ma_ok',
  ma_out: 'ai.prop.kind.ma_out',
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
  ma_exp: 'coins',
  ma_pay: 'coins',
  ma_move: 'coins',
  ma_prem: 'user',
  ma_abs: 'calendar',
  ma_ok: 'file',
  ma_out: 'coins',
};
