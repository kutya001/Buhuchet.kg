import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickDock } from './dock';

// Место для «+ Добавить» (доработки 29.11.2026, v177; прототип `pgDock`): наибольший `prio`, из
// равных — первое по разметке; места, которых уже нет на странице, не считаются.

const PRECEDING = 2;

/** Место-заглушка: `order` — порядок в разметке. */
function slot(order: number, connected = true) {
  return {
    order,
    isConnected: connected,
    compareDocumentPosition(other: { order: number }) {
      return other.order < order ? PRECEDING : 4;
    },
  } as unknown as HTMLElement & { order: number };
}

describe('pickDock', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('мест нет — кнопки остаются строкой под панелью', () => {
    expect(pickDock([])).toBeNull();
    expect(pickDock([{ el: slot(1, false), prio: 0 }])).toBeNull();
  });

  it('из равных — первое по разметке, а не первое объявленное', () => {
    vi.stubGlobal('Node', { DOCUMENT_POSITION_PRECEDING: PRECEDING });
    const first = slot(1);
    const second = slot(2);
    expect(
      pickDock([
        { el: second, prio: 0 },
        { el: first, prio: 0 },
      ]),
    ).toBe(first);
    expect(
      pickDock([
        { el: first, prio: 0 },
        { el: second, prio: 0 },
      ]),
    ).toBe(first);
  });

  it('своя строка экрана (prio 1) важнее панели списка выше неё', () => {
    vi.stubGlobal('Node', { DOCUMENT_POSITION_PRECEDING: PRECEDING });
    const list = slot(1);
    const bar = slot(2);
    expect(
      pickDock([
        { el: list, prio: 0 },
        { el: bar, prio: 1 },
      ]),
    ).toBe(bar);
  });

  it('место ушло со страницы — выбирается следующее', () => {
    vi.stubGlobal('Node', { DOCUMENT_POSITION_PRECEDING: PRECEDING });
    const gone = slot(1, false);
    const list = slot(2);
    expect(
      pickDock([
        { el: gone, prio: 1 },
        { el: list, prio: 0 },
      ]),
    ).toBe(list);
  });
});
