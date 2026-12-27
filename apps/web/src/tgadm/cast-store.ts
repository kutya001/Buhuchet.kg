import type { AiProposal } from '@buhuchet/shared';

/*
 * «Отправить в Telegram» из меню новости (поток Т, задача Т6; прототип v103 admin/news.js `newsActs`,
 * `tgCastFromNews`): новость, из которой «Рассылка» заполнит поля при открытии. Просьба живёт до первого
 * чтения — как `requestOrgCard` Админки.
 */
let pending: string | null = null;

/** Попросить «Рассылку» заполнить поля из новости. */
export function requestCastFromNews(newsId: string): void {
  pending = newsId;
}

/** Забрать просьбу (один раз). */
export function takeCastRequest(): string | null {
  const id = pending;
  pending = null;
  return id;
}

/** Посмотреть просьбу, не забирая (начальное значение экрана: в StrictMode оно считается дважды). */
export function peekCastRequest(): string | null {
  return pending;
}

/** Рассылка, которую подготовил ИИ: «Добавить картинку в «Рассылке»» (версия 224, П6; прототип `TG_CAST.ai`). */
export interface AiCast extends NonNullable<AiProposal['cast']> {
  proposal: string;
}
let aiCast: AiCast | null = null;
let listener: ((cast: AiCast) => void) | null = null;

/** Попросить «Рассылку» заполнить поля; экран уже открыт — заполнит сразу. */
export function requestCastFromAi(cast: AiCast): void {
  if (listener) listener(cast);
  else aiCast = cast;
}

/** Пока «Рассылка» открыта, просьбы приходят ей; ждущая — сразу. */
export function onCastFromAi(fill: (cast: AiCast) => void): () => void {
  listener = fill;
  const waiting = aiCast;
  aiCast = null;
  if (waiting) fill(waiting);
  return () => {
    if (listener === fill) listener = null;
  };
}
