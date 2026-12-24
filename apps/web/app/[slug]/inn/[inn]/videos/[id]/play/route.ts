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

/** Чем играть видео в «Помощи» страницы контрагента, его разделы и субтитры — ответ API как есть. */
export async function GET(req: NextRequest, ctx: PageVideoContext) {
  const param = await pageVideoAddress(ctx);
  if (!param) return pageVideoMissing();
  const res = (await localApi.api.page[':slug'][':inn'].videos[':id'].play.$get(
    { param },
    { headers: { cookie: pageCookie(req) } },
  )) as Response;
  return new NextResponse(await res.text(), {
    status: res.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
