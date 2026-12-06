/**
 * Вид окна (ТЗ «Окна (формы и карточки) и развёртывание на весь экран», прототип ui/popups.js
 * openModal): `card` — карточка записи (просмотр), `form` — форма ввода, `message` — короткое
 * подтверждение или сообщение («Удалить?», «Пароль сброшен»): ему нечего разворачивать.
 */
export type WindowKind = 'card' | 'form' | 'message';

/** Развёрнутость на весь экран запоминается отдельно для карточек и для форм. */
export interface MaxPrefs {
  card: boolean;
  form: boolean;
}

/** Окно в стопке открытых окон. */
export interface OpenWindow {
  kind: WindowKind;
  /** В форме (или в форме внутри карточки, как «Смена пароля» в «Мой профиль») есть несохранённые изменения. */
  dirty?: boolean;
}

/** Можно ли окно развернуть на весь экран (у коротких подтверждений кнопки нет). */
export function canMaximize(kind: WindowKind): kind is keyof MaxPrefs {
  return kind !== 'message';
}

/**
 * Закрывается ли окно сразу: форма с несохранёнными изменениями на протяжку вниз и «Назад» сначала
 * спрашивает «Закрыть без сохранения?» (ТЗ «Управление свайпами»). Так же — карточка, внутри которой
 * форма с несохранёнными изменениями; короткому подтверждению терять нечего.
 */
export function closesAtOnce(window: OpenWindow): boolean {
  return !(window.kind !== 'message' && window.dirty);
}

/**
 * Несохранённое есть, когда экран сказал `dirty` и человек что-то делал в окне (прототип v131: `m.dirty`
 * ставится по событиям ввода): форма, которая открылась уже заполненной, закрывается без вопроса, пока
 * её не тронули. Форма, которая `dirty` не передаёт, — изменена после первого ввода в её поле (`typed`,
 * прототип: `input` и `change` в `.form`, `.fld`; аудит 06.12.2026, Н-27): иначе крестик и Esc молча
 * теряли введённое.
 */
export function unsavedNow(dirty: boolean | undefined, touched: boolean, typed = false): boolean {
  return dirty === undefined ? typed : dirty && touched;
}

/**
 * Кнопка нижней строки окна — «Отмена» формы (прототип v131 `[data-close]`): помечена
 * `data-window-cancel` или названа надписью «Отмена» из словаря. Её нажатие у формы с изменениями
 * сначала спрашивает «Закрыть без сохранения?».
 */
export function isCancelButton(
  button: { marked: boolean; text: string | null | undefined },
  cancelLabel: string,
): boolean {
  return button.marked || (button.text ?? '').trim() === cancelLabel;
}

/**
 * Открытые окна по порядку открытия (прототип `MODALS`): Esc закрывает и Tab обходит только верхнее
 * окно; выход из аккаунта при несохранённых изменениях в открытой форме спрашивает «Выйти без
 * сохранения?» (ТЗ «Панель модулей», решение заказчика 26.10.2026; прототип core/login.js logoutDlg
 * спрашивает при любой открытой форме — docs/deviations.md, п. 27).
 */
export class WindowStack {
  private readonly items: OpenWindow[] = [];

  /** Окно открылось; возвращает функцию «окно закрылось». */
  add(window: OpenWindow): () => void {
    this.items.push(window);
    return () => {
      const i = this.items.indexOf(window);
      if (i >= 0) this.items.splice(i, 1);
    };
  }

  isTop(window: OpenWindow): boolean {
    return this.items[this.items.length - 1] === window;
  }

  /** Есть ли открытая форма с несохранёнными изменениями. */
  hasUnsaved(): boolean {
    return this.items.some((w) => !closesAtOnce(w));
  }

  get size(): number {
    return this.items.length;
  }
}
