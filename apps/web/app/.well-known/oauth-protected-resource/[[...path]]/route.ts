import { handleApiRequest } from '@buhuchet/api/web';

/*
 * RFC 9728: описание адреса подключения ИИ (доработки 25.12.2026, П4). Claude ищет его по этому адресу, сам
 * ответ собирает API — `GET /api/oauth/resource`.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: Request) =>
  handleApiRequest(
    new Request(new URL('/api/oauth/resource', request.url), { headers: request.headers }),
  );
