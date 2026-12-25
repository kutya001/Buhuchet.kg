import { handleApiRequest } from '@buhuchet/api/web';

/*
 * RFC 8414: описание входа для ИИ (доработки 25.12.2026, П4). Claude ищет его по этому адресу, сам
 * ответ собирает API — `GET /api/oauth/server`.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: Request) =>
  handleApiRequest(
    new Request(new URL('/api/oauth/server', request.url), { headers: request.headers }),
  );
