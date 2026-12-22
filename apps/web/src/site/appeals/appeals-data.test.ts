import type { SiteAppealCard } from '@buhuchet/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../api-client';
import { appealCardQuery, runAppealAct } from './appeals-data';

// Сайт П8 (доработки 20.12.2026): уход с заметки сохраняет её, а нажатие, которое это вызвало, идёт следом —
// с новой версией. Иначе «Закрыть» сразу после заметки отвечало «Запись изменена другим пользователем».

const ID = '00000000-0000-4000-8000-00000000a001';
const card = (version: number): SiteAppealCard => ({
  id: ID,
  kind: 'lead',
  name: 'Айбек',
  firm: null,
  phone: '+996555100200',
  phoneText: '+996 555 100 200',
  text: '',
  repeats: 0,
  status: 'work',
  result: null,
  responsible: null,
  createdAt: '2026-12-22T03:00:00.000Z',
  version,
  ownName: 'Айбек',
  tg: null,
  needs: [],
  note: '',
  responsibleId: null,
  contractor: null,
  created: null,
  more: [],
  messages: [],
  history: [],
  whatsApp: null,
  telegram: null,
  staff: [],
});
const ok = (version: number): ApiResult<unknown> => ({
  ok: true,
  status: 200,
  data: card(version),
});
const key = appealCardQuery(ID).queryKey;

describe('runAppealAct — действия над обращением по очереди', () => {
  it('второе действие ждёт первое и уходит с его новой версией — и из другого окна', async () => {
    const client = new QueryClient();
    client.setQueryData(key, card(1));
    let answer = (_: ApiResult<unknown>) => {};
    const first = runAppealAct(
      client,
      { id: ID, version: 1 },
      () => new Promise((resolve) => (answer = resolve)),
    );
    const versions: number[] = [];
    const second = runAppealAct(client, { id: ID, version: 1 }, async (v) => {
      versions.push(v);
      return ok(v + 1);
    });
    await Promise.resolve();
    expect(versions).toEqual([]);
    answer(ok(2));
    await Promise.all([first, second]);
    expect(versions).toEqual([2]);
    expect(client.getQueryData(key)?.version).toBe(3);
  });

  it('перечитывание, начатое до действия, новую версию не затирает', async () => {
    const client = new QueryClient();
    let stale = (_: SiteAppealCard) => {};
    const reading = client
      .fetchQuery({
        queryKey: key,
        queryFn: () => new Promise<SiteAppealCard>((resolve) => (stale = resolve)),
      })
      .catch(() => undefined);
    await runAppealAct(client, { id: ID, version: 1 }, async (v) => ok(v + 1));
    stale(card(1));
    await reading;
    expect(client.getQueryData(key)?.version).toBe(2);
  });

  it('отказ «запись изменена» — карточка перечитывается, очередь не встаёт', async () => {
    const client = new QueryClient();
    client.setQueryData(key, card(1));
    const refused = await runAppealAct(client, { id: ID, version: 1 }, async () => ({
      ok: false,
      status: 409,
      error: { code: 'record_changed', message: '' },
    }));
    expect(refused.ok).toBe(false);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    const next = await runAppealAct(client, { id: ID, version: 5 }, async (v) => ok(v + 1));
    expect(next.ok).toBe(true);
    expect(client.getQueryData(key)?.version).toBe(6);
  });
});
