/**
 * Настройки окна выбора Google (Google Picker) — доработки 11.12.2026 «окно выбора Google»
 * (просьба заказчика 11.12.2026): язык, размер, вид списка, вкладки, папки, выбор, заголовок.
 * Что умеет окно — по справочнику Google Picker (PickerBuilder, DocsView); вид доступа не меняется:
 * drive.file, приложение получает только выбранные файлы.
 *
 * Чего окно Google не умеет (сказано заказчику): на весь экран — нет, наибольший размер 1051×650;
 * свои названия вкладок — нет (`setLabel` устарел), названия даёт Google на русском; вкладки
 * «Недавние» Google Диска среди видов окна нет — первой идёт плоский список всех файлов, новые сверху;
 * столбцы списка выбирает Google.
 */

/** Наименьший и наибольший размер окна по справочнику `PickerBuilder.setSize`. */
export const PICKER_MIN = { w: 566, h: 350 } as const;
export const PICKER_MAX = { w: 1051, h: 650 } as const;
/** Граница ПК и телефона платформы. */
const PHONE_MAX = 768;
/** Поля вокруг окна на ПК, чтобы оно не прилипало к краям. */
const GAP = 32;

/**
 * Размер окна: на ПК — наибольший, какой влезает в окно браузера (не меньше наименьшего Google);
 * на телефоне — `null`: размер не задаём, окно Google подстраивается под экран само.
 */
export function pickerSize(vw: number, vh: number): { w: number; h: number } | null {
  if (vw < PHONE_MAX) return null;
  const fit = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(v)));
  return {
    w: fit(vw - GAP * 2, PICKER_MIN.w, PICKER_MAX.w),
    h: fit(vh - GAP * 2, PICKER_MIN.h, PICKER_MAX.h),
  };
}

/** Вкладки окна по порядку заказчика: все файлы (новые сверху), «Мой диск», «Доступные мне», «Помеченные», общие диски. */
export const PICKER_TABS = ['all', 'mine', 'shared', 'starred', 'drives'] as const;
export type PickerTab = (typeof PICKER_TABS)[number];

/** Вид вкладки окна Google: только те методы `DocsView`, которыми пользуемся. */
export interface PickerDocsView {
  setMode(mode: string): PickerDocsView;
  setIncludeFolders(on: boolean): PickerDocsView;
  setSelectFolderEnabled(on: boolean): PickerDocsView;
  setParent(id: string): PickerDocsView;
  setOwnedByMe(me: boolean): PickerDocsView;
  setStarred(on: boolean): PickerDocsView;
  setEnableDrives(on: boolean): PickerDocsView;
}

export interface PickerViewApi {
  ViewId: { DOCS: string };
  DocsViewMode: { LIST: string };
  DocsView: new (viewId: string) => PickerDocsView;
}

/**
 * Вкладка окна: везде список (имя, владелец, дата — столбцы Google), папку выбрать нельзя — только
 * войти в неё. «Все файлы» — без папок: плоский список, новые сверху (ближе всего к «Недавним»).
 */
export function pickerView(google: PickerViewApi, tab: PickerTab): PickerDocsView {
  const view = new google.DocsView(google.ViewId.DOCS)
    .setMode(google.DocsViewMode.LIST)
    .setSelectFolderEnabled(false);
  switch (tab) {
    case 'all':
      return view.setIncludeFolders(false);
    case 'mine':
      // «Мой диск» с папками: открывается корень диска, по папкам можно ходить.
      return view.setIncludeFolders(true).setParent('root');
    case 'shared':
      return view.setIncludeFolders(true).setOwnedByMe(false);
    case 'starred':
      return view.setIncludeFolders(true).setStarred(true);
    case 'drives':
      // Общие диски: с `setOwnedByMe(true)` Google ничего не покажет — не задаём.
      return view.setIncludeFolders(true).setEnableDrives(true);
  }
}

/** Самое большее символов «для чего» в заголовке окна Google. */
const WHAT_MAX = 80;

/** Обрезать «для чего» заголовка до `WHAT_MAX` знаков с многоточием. */
export function pickerWhat(text: string | null | undefined): string | null {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > WHAT_MAX ? `${s.slice(0, WHAT_MAX - 1).trimEnd()}…` : s;
}

/**
 * «Для чего» выбирают файл — по окну платформы, где нажата кнопка: строка под заголовком окна
 * (запись: контрагент, отчёт, период). Её нет или кнопка не в окне — `null`: заголовок окна
 * («Загрузить файл», «Отметить оплату») в «Выберите файл для: …» не годится, будет «Выберите файл».
 */
export function pickerWhatOf(el: Element | null): string | null {
  const dialog = el?.closest('[role="dialog"]');
  return pickerWhat(dialog?.querySelector('[data-window-sub]')?.textContent);
}
