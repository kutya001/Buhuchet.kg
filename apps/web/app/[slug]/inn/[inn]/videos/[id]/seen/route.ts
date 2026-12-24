import type { NextRequest } from 'next/server';
import {
  pageVideoAddress,
  pageVideoMissing,
  type PageVideoContext,
} from '../../../../../../../src/contractor-page/page-video-route';
import { proxySent } from '../../../../../../../src/files/sent-proxy';
import { localApi } from '../../../../../../../src/server-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Контрагент запустил видео или закрыл окно — в общий счёт без имён (проверка сайта — в `proxySent`). */
export async function POST(req: NextRequest, ctx: PageVideoContext) {
  const param = await pageVideoAddress(ctx);
  if (!param) return pageVideoMissing();
  return proxySent(
    req,
    ctx.params,
    async ({ body, headers }) =>
      (await localApi.api.page[':slug'][':inn'].videos[':id'].seen.$post(
        { param, json: body as never },
        { headers },
      )) as Response,
  );
}
