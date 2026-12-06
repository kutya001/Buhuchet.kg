/**
 * Отчёты, по которым запрос ещё идёт (аудит 06.12, Н-14): быстрая кнопка строки недоступна и со
 * значком ожидания, второе нажатие не шлёт второй запрос. Хранилище вне состояния React: столбцы
 * списка держат один и тот же объект быстрых кнопок и подписываются на него сами
 * (`useSyncExternalStore`), а проверка «уже идёт» срабатывает сразу, до перерисовки.
 */
export interface PendingStore {
  has: (key: string) => boolean;
  /** Отметить начало; false — по этому ключу запрос уже идёт. */
  start: (key: string) => boolean;
  finish: (key: string) => void;
  subscribe: (listener: () => void) => () => void;
}

export function pendingStore(): PendingStore {
  const keys = new Set<string>();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  return {
    has: (key) => keys.has(key),
    start: (key) => {
      if (keys.has(key)) return false;
      keys.add(key);
      emit();
      return true;
    },
    finish: (key) => {
      if (keys.delete(key)) emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
