import { PAGE_COOKIE } from '@buhuchet/domain';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Маршруты сайта под адресом страницы контрагента («Отправить файл», «Я оплатил», данные блока
 * «Дашборды»): что пропускается в API и что нет (security-reviewer, дашборды этап 1, № 143, № 144).
 */

vi.mock('server-only', () => ({}));
vi.mock('@buhuchet/api/web', () => ({
  siteInfo: () => ({ env: 'test', baseUrl: 'https://test.buhuchet.kg' }),
}));
const dashPost = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
vi.mock('../server-api', () => ({
  localApi: {
    api: { page: { ':slug': { ':inn': { dash: { ':id': { data: { $post: dashPost } } } } } } },
  },
}));

const { proxySent } = await import('./sent-proxy');
const dashRoute = await import('../../app/[slug]/inn/[inn]/dash/[id]/data/route');

const SLUG = 'my-firm';
const INN = '01234567890123';
const LINK = '0b9a4c1e-5f6d-4e7a-8b9c-0d1e2f3a4b5c';
const SITE = 'https://test.buhuchet.kg';

function request(
  headers: Record<string, string>,
  body = JSON.stringify({ part: 0 }),
  path = `/${SLUG}/inn/${INN}/dash/${LINK}/data`,
): NextRequest {
  return new NextRequest(`${SITE}${path}`, { method: 'POST', headers, body });
}

const goodHeaders = {
  origin: SITE,
  host: 'test.buhuchet.kg',
  cookie: `${PAGE_COOKIE}=page-token; bh_session=staff-session`,
  'content-type': 'application/json',
  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
  'x-forwarded-for': '198.51.100.7',
  'x-vercel-ip-country': 'KG',
  'x-vercel-ip-city': 'Bishkek',
  'x-secret-header': 'nope',
};

describe('proxySent: запрос со страницы контрагента в API', () => {
  const send = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
  beforeEach(() => send.mockClear());

  it('без Origin и с чужим Origin — 403, в API ничего не уходит', async () => {
    const { origin: _o, ...noOrigin } = goodHeaders;
    for (const headers of [noOrigin, { ...goodHeaders, origin: 'https://evil.example' }]) {
      const res = await proxySent(
        request(headers),
        Promise.resolve({ slug: SLUG, inn: INN }),
        send,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: { code: 'page_unavailable', message: '' } });
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('адрес страницы неверного вида — 404 до запроса в API', async () => {
    for (const p of [
      { slug: '..%2Fdm', inn: INN },
      { slug: SLUG, inn: '123' },
    ]) {
      const res = await proxySent(request(goodHeaders), Promise.resolve(p), send);
      expect(res.status).toBe(404);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('тело больше 64 КБ или не JSON — 400 без запроса в API', async () => {
    const big = JSON.stringify({ x: 'a'.repeat(70 * 1024) });
    for (const body of [big, 'не json']) {
      const res = await proxySent(
        request(goodHeaders, body),
        Promise.resolve({ slug: SLUG, inn: INN }),
        send,
      );
      expect(res.status).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('без списка `forward` в API уходят только cookie страницы, Origin и адрес клиента («Отправить файл», «Я оплатил»)', async () => {
    const res = await proxySent(
      request(goodHeaders),
      Promise.resolve({ slug: SLUG, inn: INN }),
      send,
    );
    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledWith({
      slug: SLUG,
      inn: INN,
      body: { part: 0 },
      headers: {
        cookie: `${PAGE_COOKIE}=page-token`,
        origin: SITE,
        'x-forwarded-for': '198.51.100.7',
      },
    });
  });
});

describe('маршрут /<адрес>/inn/<ИНН>/dash/<номер>/data (блок «Дашборды»)', () => {
  beforeEach(() => dashPost.mockClear());

  const ctx = (id: string) => ({ params: Promise.resolve({ slug: SLUG, inn: INN, id }) });

  it('номер ссылки не вида UUID — 404 без запроса в API (№ 143)', async () => {
    for (const id of ['../../dm/links/form', 'abc', `${LINK}/x`]) {
      const res = await dashRoute.POST(request(goodHeaders), ctx(id));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { code: 'page_unavailable', message: '' } });
    }
    expect(dashPost).not.toHaveBeenCalled();
  });

  it('чужой Origin — 403 без запроса в API', async () => {
    const res = await dashRoute.POST(
      request({ ...goodHeaders, origin: 'https://evil.example' }),
      ctx(LINK),
    );
    expect(res.status).toBe(403);
    expect(dashPost).not.toHaveBeenCalled();
  });

  it('в API уходят cookie страницы, Origin, адрес, браузер, страна и город — и только они', async () => {
    const res = await dashRoute.POST(request(goodHeaders), ctx(LINK));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(dashPost).toHaveBeenCalledWith(
      { param: { slug: SLUG, inn: INN, id: LINK }, json: { part: 0 } },
      {
        headers: {
          cookie: `${PAGE_COOKIE}=page-token`,
          origin: SITE,
          'x-forwarded-for': '198.51.100.7',
          'user-agent': goodHeaders['user-agent'],
          'x-vercel-ip-country': 'KG',
          'x-vercel-ip-city': 'Bishkek',
        },
      },
    );
  });
});
