import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFY_SETTINGS,
  NOTIFY_KINDS,
  notifyKindLocked,
  notifyKindsFor,
  notifyOn,
  OUTBOX_CHAT_GAP_MS,
  OUTBOX_GAP_MS,
  OUTBOX_KINDS,
  OUTBOX_TOO_MANY_SECONDS,
  outboxPacer,
  outboxRetryDelaySeconds,
  outboxTooMany,
  withNotifyKind,
  withNotifyMode,
  type NotifySettings,
} from './notify';
import { UI_TEXTS } from '../l10n/texts';

const on = (s: NotifySettings, boss: boolean) => NOTIFY_KINDS.filter((k) => notifyOn(s, boss, k));

describe('«Уведомления в Telegram» в профиле (прототип notifyBox)', () => {
  it('режим «Все» — всё; «Только просрочки и сводка» — просрочки, ручные задачи, сводка; «Только ручные задачи» — задачи', () => {
    expect(on(DEFAULT_NOTIFY_SETTINGS, true)).toEqual(NOTIFY_KINDS);
    // «Ответы на мои запросы» режим не выключает (прототип v169).
    expect(on(withNotifyMode('digest'), true)).toEqual(['over', 'tasks', 'week', 'req']);
    expect(on(withNotifyMode('manual'), true)).toEqual(['tasks', 'req']);
    expect(notifyKindLocked(withNotifyMode('manual'), true, 'req')).toBe(false);
  });

  it('у сотрудника без режима — только переключатели задач; по своим отчётам напоминания не отключаются', () => {
    expect(notifyKindsFor(false)).toEqual(['tasks', 'regtasks', 'req']);
    expect(notifyKindsFor(true)).toEqual(NOTIFY_KINDS);
    // Режим сотрудника не действует: «за N дней» и просрочки других ему не приходят никогда.
    expect(on(DEFAULT_NOTIFY_SETTINGS, false)).toEqual(['tasks', 'regtasks', 'req']);
    expect(on(withNotifyKind(DEFAULT_NOTIFY_SETTINGS, 'tasks', false), false)).toEqual([
      'regtasks',
      'req',
    ]);
    expect(on(withNotifyKind(DEFAULT_NOTIFY_SETTINGS, 'req', false), false)).toEqual([
      'tasks',
      'regtasks',
    ]);
  });

  it('отключённый переключатель — то, что не входит в режим; смена режима сбрасывает переключатели', () => {
    const digest = withNotifyMode('digest');
    expect(notifyKindLocked(digest, true, 'before')).toBe(true);
    expect(notifyKindLocked(digest, true, 'over')).toBe(false);
    expect(notifyKindLocked(digest, false, 'before')).toBe(false);
    const off = withNotifyKind(
      withNotifyKind(DEFAULT_NOTIFY_SETTINGS, 'week', false),
      'over',
      false,
    );
    // Порядок — как в каталоге, повторное выключение не дублирует.
    expect(withNotifyKind(off, 'week', false).off).toEqual(['over', 'week']);
    expect(withNotifyKind(off, 'over', true).off).toEqual(['week']);
    expect(withNotifyMode('all')).toEqual({ mode: 'all', off: [] });
  });
});

describe('очередь отправки', () => {
  it('повтор: пауза от Telegram (429) главнее, иначе 1, 2, 4, 8 минут', () => {
    expect([1, 2, 3, 4].map((n) => outboxRetryDelaySeconds(n))).toEqual([60, 120, 240, 480]);
    expect(outboxRetryDelaySeconds(3, 17)).toBe(17);
  });
});

describe('подписи типов сообщений журнала Админки → «Телеграм»', () => {
  it('у каждого типа есть подпись словаря, у оповещения о сбое — «Сбой в работе сайта»', () => {
    const texts: Record<string, { ru: string }> = UI_TEXTS;
    expect(OUTBOX_KINDS.filter((k) => !texts[`telegram.kind.${k}`])).toEqual([]);
    expect(texts['telegram.kind.alert']?.ru).toBe('Сбой в работе сайта');
  });
});

describe('пределы Telegram при отправке очереди (аудит 06.12.2026, Н-48)', () => {
  it('один чат — не чаще раза в секунду, всего — с шагом 40 мс; одновременные получают разные моменты', () => {
    const p = outboxPacer();
    expect(p.reserve(1, 1000)).toBe(1000);
    expect(p.reserve(2, 1000)).toBe(1000 + OUTBOX_GAP_MS);
    expect(p.reserve(1, 1000)).toBe(1000 + OUTBOX_CHAT_GAP_MS);
    expect(p.reserve(3, 1000)).toBe(1000 + OUTBOX_CHAT_GAP_MS + OUTBOX_GAP_MS);
    // Время ушло вперёд — ждать нечего.
    expect(p.reserve(4, 10_000)).toBe(10_000);
    expect(p.heldUntil).toBe(0);
  });

  it('просьба Telegram подождать держит все чаты до срока; более ранняя просьбу не укорачивает', () => {
    const p = outboxPacer({ gapMs: 0, chatGapMs: 0 });
    p.holdUntil(5000);
    p.holdUntil(3000);
    expect(p.heldUntil).toBe(5000);
    expect(p.reserve(1, 1000)).toBe(5000);
  });

  it('«слишком часто» — только 429: срок от Telegram, без срока — 5 секунд', () => {
    expect(outboxTooMany({ ok: false, errorCode: 429, retryAfterSeconds: 2.5 })).toBe(3);
    expect(outboxTooMany({ ok: false, errorCode: 429 })).toBe(OUTBOX_TOO_MANY_SECONDS);
    expect(outboxTooMany({ ok: false, errorCode: 502, retryAfterSeconds: 9 })).toBeNull();
    expect(outboxTooMany({ ok: true })).toBeNull();
  });
});
