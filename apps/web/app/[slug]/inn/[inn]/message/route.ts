import type { NextRequest } from 'next/server';
import { proxySent } from '../../../../../src/files/sent-proxy';
import { localApi } from '../../../../../src/server-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * «Написать бухгалтеру» на странице контрагента (доработки 20.12.2026, сайт П9): тот же путь под адресом страницы,
 * что «Отправить файл» (`src/files/sent-proxy.ts`), — только сюда браузер отправляет cookie этой ссылки.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; inn: string }> },
) {
  return proxySent(
    req,
    params,
    async ({ slug, inn, body, headers }) =>
      (await localApi.api.page[':slug'][':inn'].message.$post(
        { param: { slug, inn }, json: body as never },
        { headers },
      )) as Response,
  );
}
