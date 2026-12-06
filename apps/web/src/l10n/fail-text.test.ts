import { UI_TEXTS } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { ApiFailure } from '../api-client';
import { makeFailText, settled } from './fail-text';

const texts = Object.fromEntries(Object.entries(UI_TEXTS).map(([k, v]) => [k, v.ru]));
const failText = makeFailText(texts);

// Аудит 06.12.2026, Н-28: причина отказа словами, а не одно и то же «Не получилось».
describe('failText: причина отказа запроса', () => {
  it('ошибка ответа API — текст словаря по коду, как useErrorText', () => {
    expect(failText(new ApiFailure(503, { code: 'query_timeout', message: '…' }))).toBe(
      texts['err.query_timeout'],
    );
    // Ошибка из callApi (не исключение) — так же.
    expect(failText({ code: 'query_timeout', message: '…' })).toBe(texts['err.query_timeout']);
    // Ключа нет — текст сервера; нет и его — «Не получилось».
    expect(failText(new ApiFailure(403, { code: 'no_such_code', message: 'Нет права' }))).toBe(
      'Нет права',
    );
    expect(failText(new ApiFailure(500, { code: 'no_such_code', message: '' }))).toBe(
      texts['err.unknown'],
    );
  });

  it('обрыв связи — «Нет связи с сервером» в Chrome, Firefox и Safari', () => {
    for (const message of [
      'Failed to fetch',
      'NetworkError when attempting to fetch resource.',
      'Load failed',
    ]) {
      expect(failText(new TypeError(message))).toBe(texts['err.network']);
    }
    expect(failText({ code: 'network', message: '' })).toBe(texts['err.network']);
  });

  it('прочее — «Не получилось. Попробуйте ещё раз.»', () => {
    expect(failText(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(
      texts['err.unknown'],
    );
    expect(failText(new Error('x'))).toBe(texts['err.unknown']);
    expect(failText(null)).toBe(texts['err.unknown']);
    expect(failText('x')).toBe(texts['err.unknown']);
  });

  it('settled: результат или ошибка без исключения', async () => {
    expect(await settled(Promise.resolve(5))).toEqual([5, null]);
    const error = new Error('x');
    expect(await settled(Promise.reject(error))).toEqual([null, error]);
  });
});
