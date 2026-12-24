import { sql } from 'drizzle-orm';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './client';
import { createTestDatabase, databaseAvailable, type TestDatabase } from './testing';

describe('createDb: проверка сертификата сервера', () => {
  const url = 'postgres://u:p@db.example.org:6543/postgres?sslmode=require';
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';

  it('без сертификата — как в адресе (require: шифрование без проверки)', async () => {
    const handle = createDb(url);
    expect(handle.sql.options.ssl).toBe('require');
    await handle.close();
  });

  it('с сертификатом — проверка сертификата и имени сервера главнее sslmode в адресе', async () => {
    const handle = createDb(url, { caCert: pem });
    expect(handle.sql.options.ssl).toEqual({ ca: pem, rejectUnauthorized: true });
    await handle.close();
  });
});

/**
 * Посредник между сайтом и базой: считает, сколько запросов соединения ждут ответа одновременно. Запрос —
 * `Query` или `Parse` от сайта, ответ — `ReadyForQuery` базы. Адрес базы — без TLS: поток читается как есть.
 */
async function countingProxy(target: URL) {
  const seen = { waiting: 0 };
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    let waiting = 0;
    let started = false;
    const parse = (onMessage: (type: string) => void) => {
      let rest = Buffer.alloc(0);
      return (chunk: Buffer) => {
        rest = Buffer.concat([rest, chunk]);
        while (rest.length >= 5 && rest.length > rest.readUInt32BE(1)) {
          onMessage(String.fromCharCode(rest[0]!));
          rest = rest.subarray(rest.readUInt32BE(1) + 1);
        }
      };
    };
    const fromSite = parse((type) => {
      if (type !== 'Q' && type !== 'P') return;
      waiting += 1;
      seen.waiting = Math.max(seen.waiting, waiting);
    });
    const fromBase = parse((type) => {
      if (type === 'Z') waiting = Math.max(0, waiting - 1);
    });
    client.on('data', (chunk: Buffer) => {
      // Первое сообщение соединения — без буквы типа.
      if (started) fromSite(chunk);
      started = true;
      upstream.write(chunk);
    });
    upstream.on('data', (chunk: Buffer) => {
      fromBase(chunk);
      client.write(chunk);
    });
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      from.on('close', () => to.destroy());
      from.on('error', () => to.destroy());
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as net.AddressInfo).port);
  return { seen, url: url.toString(), close: () => server.close() };
}

describe.skipIf(!databaseAvailable())(
  'createDb: на соединении не больше одного запроса без ответа (пул Supabase, п. О-109)',
  () => {
    let base: TestDatabase;
    let proxy: Awaited<ReturnType<typeof countingProxy>>;
    beforeAll(async () => {
      base = await createTestDatabase();
      proxy = await countingProxy(new URL(base.appUrl));
    });
    afterAll(async () => {
      proxy?.close();
      await base?.drop();
    });

    it('запросов вне транзакции больше, чем соединений, — следующий уходит после ответа на прежний', async () => {
      const handle = createDb(proxy.url, { max: 2 });
      try {
        // Запрос без параметров — тот, за которым postgres.js дописывал следующий.
        const round = () =>
          Promise.all(
            Array.from({ length: 8 }, (_, i) =>
              handle.db.execute(i % 2 ? sql`select ${i}::int as n` : sql`select 0 as n`),
            ),
          );
        await round();
        const rows = await round();
        expect(rows.map((r) => r[0]!.n)).toEqual([0, 1, 0, 3, 0, 5, 0, 7]);
        // Транзакция рядом с обычными запросами открывается на свободном соединении.
        const [inside] = await Promise.all([
          handle.db.transaction((tx) => tx.execute(sql`select 5 as n`)),
          round(),
        ]);
        expect(inside[0]!.n).toBe(5);
        expect(proxy.seen.waiting).toBe(1);
      } finally {
        await handle.close();
      }
    });

    it('параметр undefined — ошибка до отправки: соединение им не занимается', async () => {
      const handle = createDb(proxy.url, { max: 1 });
      try {
        await expect(
          handle.db.execute(sql`select ${undefined as unknown as string}::text as n`),
        ).rejects.toThrow();
        expect((await handle.db.execute(sql`select 1 as n`))[0]!.n).toBe(1);
      } finally {
        await handle.close();
      }
    });
  },
);
