import type { Translate } from '../l10n/translate';

/** Откуда сделано изменение, если не с экрана. */
export type ChangeVia = 'telegram' | 'ai' | 'ai_undo';

/** «через Telegram» и «через ИИ» рядом с именем в историях. */
export const viaText = (t: Translate, via: ChangeVia | null | undefined): string | null =>
  via ? t(via === 'ai' ? 'ai.via' : via === 'ai_undo' ? 'ai.via_undo' : 'telegram.via') : null;
