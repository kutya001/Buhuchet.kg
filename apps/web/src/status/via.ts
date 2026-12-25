import type { Translate } from '../l10n/translate';

/** Откуда сделано изменение, если не с экрана. */
export type ChangeVia = 'telegram' | 'ai';

/** «через Telegram» и «через ИИ» рядом с именем в историях. */
export const viaText = (t: Translate, via: ChangeVia | null | undefined): string | null =>
  via ? t(via === 'ai' ? 'ai.via' : 'telegram.via') : null;
