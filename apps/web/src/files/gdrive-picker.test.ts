import { describe, expect, it } from 'vitest';
import {
  PICKER_MAX,
  PICKER_MIN,
  PICKER_TABS,
  pickerSize,
  pickerView,
  pickerWhat,
  pickerWhatOf,
  type PickerDocsView,
  type PickerViewApi,
} from './gdrive-picker';

/** Поддельный `google.picker`: записывает вызовы каждой вкладки. */
function fakeApi() {
  const views: Array<Array<[string, unknown]>> = [];
  class DocsView {
    calls: Array<[string, unknown]> = [];
    constructor(id: string) {
      this.calls.push(['new', id]);
      views.push(this.calls);
    }
  }
  for (const m of [
    'setMode',
    'setIncludeFolders',
    'setSelectFolderEnabled',
    'setParent',
    'setOwnedByMe',
    'setStarred',
    'setEnableDrives',
  ]) {
    (DocsView.prototype as unknown as Record<string, unknown>)[m] = function (
      this: DocsView,
      v: unknown,
    ) {
      this.calls.push([m, v]);
      return this;
    };
  }
  const api = {
    ViewId: { DOCS: 'all' },
    DocsViewMode: { LIST: 'list' },
    DocsView: DocsView as unknown as new (id: string) => PickerDocsView,
  } satisfies PickerViewApi;
  return { api, views };
}

describe('окно выбора Google (доработки 11.12.2026)', () => {
  it('размер: на ПК — наибольший, что влезает, в пределах Google; на телефоне — не задаём', () => {
    expect(pickerSize(1920, 1080)).toEqual(PICKER_MAX);
    expect(pickerSize(1000, 600)).toEqual({ w: 936, h: 536 });
    expect(pickerSize(800, 400)).toEqual({ w: 736, h: PICKER_MIN.h });
    expect(pickerSize(768, 300)).toEqual({ w: 704, h: PICKER_MIN.h });
    expect(pickerSize(768, 1024)).toEqual({ w: 704, h: PICKER_MAX.h });
    expect(pickerSize(767, 1024)).toBeNull();
    expect(pickerSize(390, 844)).toBeNull();
  });

  it('вкладки по порядку заказчика: все файлы, «Мой диск», «Доступные мне», «Помеченные», общие диски', () => {
    expect(PICKER_TABS).toEqual(['all', 'mine', 'shared', 'starred', 'drives']);
  });

  it('каждая вкладка — список, папку выбрать нельзя; папки и переход по ним — кроме «всех файлов»', () => {
    const { api, views } = fakeApi();
    for (const tab of PICKER_TABS) pickerView(api, tab);
    expect(views).toHaveLength(5);
    for (const calls of views) {
      expect(calls[0]).toEqual(['new', 'all']);
      expect(calls).toContainEqual(['setMode', 'list']);
      expect(calls).toContainEqual(['setSelectFolderEnabled', false]);
    }
    const [all, mine, shared, starred, drives] = views;
    expect(all).toContainEqual(['setIncludeFolders', false]);
    for (const v of [mine, shared, starred, drives]) {
      expect(v).toContainEqual(['setIncludeFolders', true]);
    }
    expect(mine).toContainEqual(['setParent', 'root']);
    expect(shared).toContainEqual(['setOwnedByMe', false]);
    expect(starred).toContainEqual(['setStarred', true]);
    expect(drives).toContainEqual(['setEnableDrives', true]);
    // С общими дисками Google не сочетает «только мои» и папку-начало: ничего не покажет.
    expect(drives!.some(([m]) => m === 'setOwnedByMe' || m === 'setParent')).toBe(false);
  });

  it('«для чего» в заголовке: пробелы сжаты, пустое — нет, длинное — обрезано с многоточием', () => {
    expect(pickerWhat('  ОсОО «Ромашка»\n · ЕН  ноябрь ')).toBe('ОсОО «Ромашка» · ЕН ноябрь');
    expect(pickerWhat('   ')).toBeNull();
    expect(pickerWhat(null)).toBeNull();
    const long = pickerWhat('а'.repeat(200))!;
    expect(long).toHaveLength(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('«для чего» — по окну платформы: строка под заголовком; без неё и вне окна — нет', () => {
    const inDialog = (sub: string | null) =>
      ({
        closest: (sel: string) =>
          sel === '[role="dialog"]'
            ? {
                querySelector: (q: string) =>
                  q === '[data-window-sub]' && sub !== null ? { textContent: sub } : null,
              }
            : null,
      }) as unknown as Element;
    expect(pickerWhatOf(inDialog('ОсОО «Ромашка» · ЕН ноябрь'))).toBe('ОсОО «Ромашка» · ЕН ноябрь');
    expect(pickerWhatOf(inDialog(null))).toBeNull();
    expect(pickerWhatOf(inDialog(' '))).toBeNull();
    expect(pickerWhatOf({ closest: () => null } as unknown as Element)).toBeNull();
    expect(pickerWhatOf(null)).toBeNull();
  });
});
