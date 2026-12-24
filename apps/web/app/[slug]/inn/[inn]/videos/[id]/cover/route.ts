import { NextResponse, type NextRequest } from 'next/server';
import {
  pageVideoAddress,
  pageVideoMissing,
  type PageVideoContext,
} from '../../../../../../../src/contractor-page/page-video-route';
import { pageCookie } from '../../../../../../../src/files/sent-proxy';
import { localApi } from '../../../../../../../src/server-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Обложка видео в «Помощи» страницы контрагента — переход на подписанную ссылку хранилища. */
export async function GET(req: NextRequest, ctx: PageVideoContext) {
  const param = await pageVideoAddress(ctx);
  if (!param) return pageVideoMissing();
  const res = (await localApi.api.page[':slug'][':inn'].videos[':id'].cover.$get(
    { param },
    { headers: { cookie: pageCookie(req) } },
  )) as Response;
  const location = res.status === 302 ? res.headers.get('location') : null;
  if (!location) return pageVideoMissing();
  const out = NextResponse.redirect(location, 302);
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('Referrer-Policy', 'no-referrer');
  return out;
}
