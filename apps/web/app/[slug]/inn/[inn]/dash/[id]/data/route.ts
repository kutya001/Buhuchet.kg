import { Uuid } from '@buhuchet/shared';
import { NextResponse, type NextRequest } from 'next/server';
import { proxySent } from '../../../../../../../src/files/sent-proxy';
import { localApi } from '../../../../../../../src/server-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Журнал открытий ссылки пишет устройство, браузер, страну и город посетителя (прототип `dlLog`). */
const VISITOR_HEADERS = ['user-agent', 'x-vercel-ip-country', 'x-vercel-ip-city'] as const;

/**
 * Дашборд блока «Дашборды» на странице контрагента (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 7, «Идея 7»; прототип v207 `dlCpMount`). Адрес — под адресом страницы: только
 * сюда браузер отправляет cookie этой ссылки (путь /<адрес организации>/inn/<ИНН>), как у «Подключить
 * Telegram» и «Отправить файл» (`src/files/sent-proxy.ts`: Origin обязателен и свой, тело не больше
 * 64 КБ). Открыт ли дашборд, решает API в том же процессе по этой cookie; его ответ уходит браузеру как
 * есть. Номер ссылки проверяется до запроса к API: клиент hono не кодирует части пути (№ 143).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; inn: string; id: string }> },
) {
  const { slug, inn, id } = await params;
  if (!Uuid.safeParse(id).success) {
    return NextResponse.json(
      { error: { code: 'page_unavailable', message: '' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return proxySent(
    req,
    Promise.resolve({ slug, inn }),
    async ({ body, headers }) =>
      (await localApi.api.page[':slug'][':inn'].dash[':id'].data.$post(
        { param: { slug, inn, id }, json: body as never },
        { headers },
      )) as Response,
    VISITOR_HEADERS,
  );
}
