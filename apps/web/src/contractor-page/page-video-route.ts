import 'server-only';
import { isPageAddress } from '@buhuchet/domain';
import { VideoId } from '@buhuchet/shared';
import { NextResponse } from 'next/server';

/*
 * Видео «для контрагентов» на странице контрагента (решение заказчика 24.12.2026; прототип v220): обложка,
 * чем играть и счёт просмотра — адреса под адресом страницы, только сюда браузер отправляет cookie этой
 * ссылки. Можно ли отдать, решает API в том же процессе по этой cookie.
 */

export interface PageVideoContext {
  params: Promise<{ slug: string; inn: string; id: string }>;
}

/** Части адреса правильного вида или null: иначе они не уходят ни в API, ни в переход (№ 143). */
export async function pageVideoAddress(ctx: PageVideoContext) {
  const { slug, inn, id } = await ctx.params;
  return isPageAddress(slug, inn) && VideoId.safeParse(id).success ? { slug, inn, id } : null;
}

export const pageVideoMissing = () =>
  new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
