import { describe, expect, it } from 'vitest';
import { dueGuard } from './manual-due-model';

describe('срок разового отчёта с сервера (аудит 06.12, Н-15)', () => {
  it('подставляется ответ только на последний запрос', () => {
    const g = dueGuard();
    const first = g.start();
    const second = g.start();
    expect(g.accept(first)).toBe(false);
    expect(g.accept(second)).toBe(true);
  });

  it('после ручного срока ответ на уже отправленный запрос не подставляется', () => {
    const g = dueGuard();
    const pending = g.start();
    g.touch();
    expect(g.accept(pending)).toBe(false);
    expect(g.accept(g.start())).toBe(false);
  });

  it('смена вида снова разрешает срок с сервера', () => {
    const g = dueGuard();
    g.touch();
    g.reset();
    expect(g.accept(g.start())).toBe(true);
  });
});
