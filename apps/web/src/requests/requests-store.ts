'use client';

import type { MyRequestPlateCode, RequestDictForm, RequestKind } from '@buhuchet/domain';
import type { RequestWhereSchema } from '@buhuchet/shared';
import { useSyncExternalStore } from 'react';

/*
 * Окна запросов открывают из многих мест (кнопка «Написать администратору», «Справочники», окно
 * справочника, «Витрина данных», колокольчик, ссылка из Telegram; прототип `reqForm`, `reqDictPick`,
 * `reqMyDlg`, `reqCard`), а рисует их одна `RequestsHost` в оболочке. Каждое окно — свой слот: карточка
 * встаёт поверх «Моих запросов», форма — поверх окна выбора справочника.
 */

/** Что заполнить в форме заранее: справочник, «Как написано», «Что случилось», «Где». */
export interface RequestFormPre {
  formId?: RequestDictForm;
  /** У «Другое» — название справочника. */
  dict?: string;
  /** Значения полей формы справочника: день и «Как показано сейчас» у неточности в календаре. */
  values?: Readonly<Record<string, string>>;
  typo?: string;
  what?: string;
  /** Вопрос из ответа ИИ: первая строка — тема, весь вопрос — текст. */
  question?: string;
  where?: RequestWhereSchema | null;
}

export interface Slot<T> {
  data: T;
  open: boolean;
  n: number;
}

export interface RequestsState {
  form: Slot<{ kind: RequestKind; pre: RequestFormPre }> | null;
  pick: Slot<{ where: RequestWhereSchema | null }> | null;
  mine: Slot<{ plate: MyRequestPlateCode | null }> | null;
  card: Slot<{ id: string }> | null;
}

let now: RequestsState = { form: null, pick: null, mine: null, card: null };
let counter = 0;
const listeners = new Set<() => void>();
const set = (patch: Partial<RequestsState>) => {
  now = { ...now, ...patch };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const slot = <T>(data: T): Slot<T> => ({ data, open: true, n: ++counter });

/** Форма запроса: «Задать вопрос», «Сообщить об ошибке», «Опечатка», «Попросить добавить». */
export function openRequestForm(kind: RequestKind, pre: RequestFormPre = {}): void {
  set({ form: slot({ kind, pre }) });
}

/** «Попросить добавить в справочник»: сначала выбор справочника. */
export function openDictPick(where: RequestWhereSchema | null = null): void {
  set({ pick: slot({ where }) });
}

export function openMyRequests(plate: MyRequestPlateCode | null = null): void {
  set({ mine: slot({ plate }) });
}

/** Карточка запроса — организации или Админки (решает хозяин окон по тому, кто вошёл). */
export function openRequestCard(id: string): void {
  set({ card: slot({ id }) });
}

export function closeRequestWindow(which: keyof RequestsState): void {
  const cur = now[which];
  if (cur?.open) set({ [which]: { ...cur, open: false } });
}

export function useRequestsState(): RequestsState {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}
