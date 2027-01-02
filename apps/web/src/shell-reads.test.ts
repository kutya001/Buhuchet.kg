import { describe, expect, it, vi } from 'vitest';
import { createShellReads, shellReadKey } from './shell-reads';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const ORIGIN = 'https://site.test';

describe('чтения оболочки одним запросом (docs/decisions.md п. О-129)', () => {
  it('ключ — только у GET счётчика без параметров на своём сайте', () => {
    const key = (method: string, url: string) => shellReadKey(method, new URL(url), ORIGIN);
    expect(key('GET', `${ORIGIN}/api/bell/count`)).toBe('bell');
    expect(key('POST', `${ORIGIN}/api/bell/count`)).toBeNull();
    expect(key('GET', `${ORIGIN}/api/bell/count?x=1`)).toBeNull();
    expect(key('GET', `${ORIGIN}/api/contractors`)).toBeNull();
    expect(key('GET', 'https://other.test/api/bell/count')).toBeNull();
  });

  it('вместе — один запрос, каждому свой ответ, статус и срок технических работ', async () => {
    const send = vi.fn(async () =>
      json(
        {
          items: {
            bell: { status: 200, body: { unseen: 3 } },
            staff: { status: 403, body: { error: { code: 'forbidden', message: 'Нет права' } } },
          },
        },
        200,
        { 'x-maintenance': '2027-01-02T10:00:00.000Z' },
      ),
    );
    const alone = vi.fn(async () => json('сам'));
    const read = createShellReads(send);
    const [bell, staff, again] = await Promise.all([
      read('bell', alone),
      read('staff', alone),
      read('bell', alone),
    ]);
    expect(send.mock.calls).toEqual([['/api/reads?of=bell,staff']]);
    expect(alone).not.toHaveBeenCalled();
    expect(await bell.json()).toEqual({ unseen: 3 });
    expect(await again.json()).toEqual({ unseen: 3 });
    expect(staff.status).toBe(403);
    expect(bell.headers.get('x-maintenance')).toBe('2027-01-02T10:00:00.000Z');
  });

  it('один запрос уходит как обычно', async () => {
    const send = vi.fn(async () => json({}));
    const res = await createShellReads(send)('bell', async () => json({ unseen: 1 }));
    expect(send).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ unseen: 1 });
  });

  it('общий запрос отказал, пришёл не тот ответ или без ключа — каждый повторяется сам', async () => {
    for (const reply of [
      json({ error: { code: 'sub_closed_owner', message: '' } }, 403),
      json({ error: { code: 'internal_error', message: '' } }, 500),
      json({ error: { code: 'not_found', message: '' } }, 404),
      new Response('<html>', { status: 200 }),
      json({ items: {} }),
    ]) {
      const read = createShellReads(async () => reply);
      const got = await Promise.all([
        read('bell', async () => json('bell')),
        read('news', async () => json('news')),
      ]);
      expect(await Promise.all(got.map((r) => r.json()))).toEqual(['bell', 'news']);
    }
  });

  it('сеанс закрыт или входа нет — тот же отказ каждому, без повтора', async () => {
    for (const [code, status] of [
      ['sub_closed', 403],
      ['blocked', 403],
      ['unauthorized', 401],
    ] as const) {
      const alone = vi.fn(async () => json({}));
      const read = createShellReads(async () => json({ error: { code, message: 'x' } }, status));
      const got = await Promise.all([read('bell', alone), read('news', alone)]);
      expect(alone).not.toHaveBeenCalled();
      for (const res of got) {
        expect(res.status).toBe(status);
        expect(await res.json()).toEqual({ error: { code, message: 'x' } });
      }
    }
  });

  it('нет связи — ошибка у каждого, как у отдельных запросов', async () => {
    const read = createShellReads(async () => Promise.reject(new TypeError('offline')));
    const got = await Promise.allSettled([
      read('bell', async () => json('bell')),
      read('news', async () => json('news')),
    ]);
    expect(got.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });
});
