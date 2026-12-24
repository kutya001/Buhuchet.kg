import { videoStepRecords, videoVisibilityOf, type Tx } from '@buhuchet/db';
import {
  compareVideos,
  videoForStep,
  videoVisible,
  type KbAccess,
  type KbProgramStep,
  type VideoAudience,
  type VideoForStep,
} from '@buhuchet/domain';

/*
 * Видео шагов уроков (решение заказчика 24.12.2026, прототип v220 `ckVid`): у шага выбрано видео вручную
 * или шаг отмечен у раздела видео — тогда оно открывается с начала этого раздела.
 */

/**
 * Какое видео у шага для этого пользователя: видные ему видео читаются один раз, дальше — ответ по
 * каждому шагу. Кнопка «Видео» и зачёт шага просмотром берут его отсюда — одно правило.
 */
export async function stepVideos(
  tx: Tx,
  access: Pick<KbAccess, 'admin' | 'modules'>,
): Promise<(step: KbProgramStep) => VideoForStep | null> {
  const menu = [...access.modules];
  const visible = (await videoStepRecords(tx))
    .filter((v) => videoVisible(videoVisibilityOf(v), access))
    .sort((a, b) => compareVideos(a, b, menu))
    .map((v) => ({ ...v, audience: v.audience as VideoAudience }));
  return (step) => videoForStep(step.def, visible);
}
