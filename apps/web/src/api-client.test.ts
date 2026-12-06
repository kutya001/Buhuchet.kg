import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callApi,
  leaveIfClosed,
  maintenanceNow,
  MEM_FULL_EVENT,
  noteMaintenance,
  subscribeMaintenance,
} from './api-client';

const forbidden = (code: string) =>
  new Response(JSON.stringify({ error: { code, message: 'Доступ закрыт' } }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  });

// Доступ организации закрыт по подписке (доработки 20.11.2026, блок 4, пункт 4): сервер закрыл сеанс
// сотрудника (403 `sub_closed`) — сайт сразу уводит на страницу входа, а не при следующем переходе.
describe('leaveIfClosed: ответ 403 «Доступ закрыт»', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('сотрудник закрытой организации — на страницу входа', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    await leaveIfClosed(forbidden('sub_closed'), '/api/contractors');
    expect(assign).toHaveBeenCalledWith('/login');
  });

  it('ответ входа, владелец закрытой организации и другие отказы — остаёмся', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    // Форма входа сама показывает «Доступ закрыт…» после верного пароля.
    await leaveIfClosed(forbidden('sub_closed'), '/api/auth/login');
    // Владельцу открыт экран «Подписка» — его сеанс не закрыт.
    await leaveIfClosed(forbidden('sub_closed_owner'), '/api/contractors');
    await leaveIfClosed(forbidden('forbidden'), '/api/contractors');
    await leaveIfClosed(new Response('нет', { status: 403 }), '/api/contractors');
    expect(assign).not.toHaveBeenCalled();
  });
});

// Окно «Память организации заполнена» (доработки 20.11.2026, блок 2, пункт 5): отказ загрузки 409
// `mem_full` из любого места сайта доходит до оболочки событием окна.

const reply = (status: number, body: unknown) => async () => ({
  ok: status < 400,
  status,
  json: async () => body,
});

describe('callApi и «Память организации заполнена»', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('отказ mem_full — событие с ошибкой ответа, прочие отказы — без события', async () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const got: unknown[] = [];
    win.addEventListener(MEM_FULL_EVENT, (e) => got.push((e as CustomEvent).detail));
    const error = {
      code: 'mem_full',
      message: 'Память организации заполнена: занято 14 из 14 ГБ.',
      details: { used: '14', limit: '14' },
    };
    const res = await callApi(reply(409, { error }));
    expect(res).toEqual({ ok: false, status: 409, error });
    expect(got).toEqual([error]);

    await callApi(reply(409, { error: { code: 'record_changed', message: '' } }));
    await callApi(reply(200, { ok: true }));
    expect(got).toHaveLength(1);
  });
});

// Технические работы (ТЗ «Доработки 06.12.2026», П19; аудит Н-69): заголовок `x-maintenance` ответа API
// показывает полосу, ответ без него — убирает.
describe('noteMaintenance: полоса «Идут технические работы»', () => {
  const answer = (until?: string) =>
    new Response('{}', { headers: until ? { 'x-maintenance': until } : {} });

  it('заголовок появился — режим включён и подписчик узнал; пропал — выключен', () => {
    const seen = vi.fn();
    const off = subscribeMaintenance(seen);
    try {
      const until = '2026-12-07T10:20:00.000Z';
      noteMaintenance(answer(until), '/api/reports');
      expect(maintenanceNow()).toBe(until);
      // Тот же срок — подписчика не будят второй раз.
      noteMaintenance(answer(until), '/api/staff');
      expect(seen).toHaveBeenCalledTimes(1);
      // Ответ не API (страница, картинка) режим не меняет.
      noteMaintenance(answer(), '/app/home/today');
      expect(maintenanceNow()).toBe(until);
      noteMaintenance(answer(), '/api/reports');
      expect(maintenanceNow()).toBeNull();
      expect(seen).toHaveBeenCalledTimes(2);
    } finally {
      off();
    }
  });
});
