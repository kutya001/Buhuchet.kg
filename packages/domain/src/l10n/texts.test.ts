import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_LANGUAGE, defaultUiTexts, formatText, UI_LANGUAGES, UI_TEXTS } from './texts';

describe('словарь текстов интерфейса', () => {
  it('язык один — русский, он же язык по умолчанию', () => {
    expect(UI_LANGUAGES).toEqual(['ru']);
    expect(DEFAULT_UI_LANGUAGE).toBe('ru');
  });

  it('тексты по умолчанию: ключ → русский текст, у каждого есть раздел', () => {
    const texts = defaultUiTexts();
    expect(Object.keys(texts)).toEqual(Object.keys(UI_TEXTS));
    expect(texts['health.title']).toBe('Проверка работы системы');
    // Отзыв на лендинге пуст, пока его не впишет администратор: блок скрыт (прототип v215).
    const empty = Object.entries(UI_TEXTS).filter(([, value]) => !value.ru.trim());
    expect(empty.map(([key]) => key).sort()).toEqual(['land.trust.quote', 'land.trust.who']);
    for (const [key, value] of Object.entries(UI_TEXTS)) {
      expect(value.section.trim(), key).not.toBe('');
      expect(key).toMatch(/^[a-z]+(\.[a-z0-9_]+)+$/);
    }
  });

  it('подставляет значения в {имя}, неизвестные подстановки оставляет', () => {
    expect(formatText('Показано {from} – {to} из {total}', { from: 1, to: 20, total: 135 })).toBe(
      'Показано 1 – 20 из 135',
    );
    expect(formatText('скидка, {первый месяц}, {первый}', { 'первый месяц': 'за полцены' })).toBe(
      'скидка, за полцены, {первый}',
    );
    expect(formatText('{name}: доступна', { name: 'База данных' })).toBe('База данных: доступна');
    expect(formatText('{name}: {state}', { name: 'Хранилище' })).toBe('Хранилище: {state}');
    expect(formatText('Без подстановок')).toBe('Без подстановок');
    // Имена подстановок кириллицей — как в текстах лендинга refDB.json.
    expect(formatText('© {год}', { год: 2026 })).toBe('© 2026');
    expect(formatText('по номеру {телефон}', { телефон: '+996 555 100 200' })).toBe(
      'по номеру +996 555 100 200',
    );
    // Только собственные значения: имя из прототипа объекта не подставляется.
    expect(formatText('{toString}', {})).toBe('{toString}');
  });
});
