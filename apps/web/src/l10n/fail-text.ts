import { ApiFailure } from '../api-client';
import { makeErrorText, makeTranslate, type ApiErrorLike } from './translate';

/** Ошибка `fetch` без ответа сервера: Chrome — «Failed to fetch», Firefox — «NetworkError…», Safari — «Load failed». */
const NETWORK_MESSAGE = /fetch|network|load failed/i;

function isApiErrorLike(error: unknown): error is ApiErrorLike {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

/**
 * Причина отказа словами для уведомления или строки окна (аудит 06.12.2026, Н-28): ошибка ответа API
 * (`ApiFailure` запросов данных или `error` из `callApi`) — текст словаря по её коду, как
 * `useErrorText`; обрыв связи — «Нет связи с сервером…»; иначе — «Не получилось. Попробуйте ещё раз.».
 * Так человек видит «Нет права», «Запись удалена» или «Нет связи», а не одно и то же «Не получилось».
 */
export function makeFailText(texts: Readonly<Record<string, string>>): (error: unknown) => string {
  const t = makeTranslate(texts);
  const errorText = makeErrorText(texts);
  return (error) => {
    const api = error instanceof ApiFailure ? error.error : isApiErrorLike(error) ? error : null;
    if (api) return errorText(api) || t('err.unknown');
    if (error instanceof TypeError && NETWORK_MESSAGE.test(error.message)) return t('err.network');
    return t('err.unknown');
  };
}

/**
 * Результат обещания или его ошибка — для окон, которые перечитывают запись перед действием:
 * `const [fresh, failure] = await settled(load()); if (!fresh) return toast(failText(failure))`.
 */
export async function settled<T>(promise: Promise<T>): Promise<[T, null] | [null, unknown]> {
  try {
    return [await promise, null];
  } catch (error) {
    return [null, error];
  }
}
