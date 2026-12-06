import { describe, expect, it, vi } from 'vitest';
import { pendingStore } from './pending-store';

describe('Н-14: отчёты, по которым запрос ещё идёт', () => {
  it('второй запрос по тому же отчёту не начинается, подписчики узнают о начале и конце', () => {
    const store = pendingStore();
    const seen = vi.fn();
    const off = store.subscribe(seen);
    expect(store.start('r1')).toBe(true);
    // Сразу, до перерисовки: второе нажатие не шлёт второй запрос.
    expect(store.start('r1')).toBe(false);
    expect(store.has('r1')).toBe(true);
    expect(store.has('r2')).toBe(false);
    expect(store.start('r2')).toBe(true);
    store.finish('r1');
    expect(store.has('r1')).toBe(false);
    expect(seen).toHaveBeenCalledTimes(3);
    store.finish('r1');
    expect(seen).toHaveBeenCalledTimes(3);
    off();
    store.finish('r2');
    expect(seen).toHaveBeenCalledTimes(3);
  });
});
