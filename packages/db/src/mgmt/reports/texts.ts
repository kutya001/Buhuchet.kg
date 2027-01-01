import type { Translate } from '@buhuchet/domain';
import type { ListTexts } from '../../list';

/** Тексты для общих функций денег и списков: они берут текст по ключу, подстановки делают сами. */
export const listTexts =
  (t: Translate): ListTexts =>
  (key) =>
    t(key as Parameters<Translate>[0]);
