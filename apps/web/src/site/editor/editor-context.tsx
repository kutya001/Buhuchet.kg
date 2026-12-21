'use client';

import type { SiteBlockKind, SiteDropZone, Translate } from '@buhuchet/domain';
import type { SiteBlock, SiteSnapshot, SiteState } from '@buhuchet/shared';
import { createContext, useContext } from 'react';
import type { SiteRenderOrg } from '../render';
import type { Change } from './use-site-editor';

/** Окна конструктора: открываются поверх друг друга (из «Настроек» — полка фото, с полки — обрезка). */
export type EditorDialog =
  | { k: 'tpl'; first: boolean }
  | { k: 'theme' }
  | { k: 'settings' }
  | { k: 'history' }
  | { k: 'publish' }
  | { k: 'ready'; first: boolean }
  | { k: 'icon'; cur: string; done: (v: string) => void }
  | { k: 'team'; block: string }
  | { k: 'map'; block: string }
  | { k: 'shelf'; pick?: (id: string) => void }
  | { k: 'crop'; file: File; done?: (id: string) => void }
  | { k: 'del'; block: string }
  | { k: 'revert' };

export interface EditorApi {
  t: Translate;
  state: SiteState;
  snap: SiteSnapshot;
  ro: boolean;
  mobile: boolean;
  /** Данные «Основного» для страницы: название, логотип, телефон, почта, адрес. */
  org: SiteRenderOrg;
  change: (fn: Change, key: string) => void;
  /** Поменять поле блока по пути (`stSet`). */
  setField: (blockId: string, path: string, v: unknown, key?: string) => void;
  sel: string | null;
  /** Выбрать блок: со списка — прокрутить к нему страницу, на телефоне — открыть «Настройки». */
  pick: (id: string | null, scroll?: boolean) => void;
  open: (d: EditorDialog) => void;
  close: () => void;
  /** Фото полки для редактора: адрес и форма; нет — null. */
  photo: (
    id: string | null | undefined,
  ) => { url: string; shape: SiteState['photos'][number]['shape'] } | null;
  addBlock: (k: SiteBlockKind, place?: { at?: number; tid?: string; zone?: SiteDropZone }) => void;
  blockAct: (id: string, action: 'up' | 'down' | 'hide' | 'show' | 'copy' | 'del') => void;
  /** Блоки «Добавить блок»: палитра раскрыта. */
  palette: boolean;
  setPalette: (v: boolean) => void;
  /** Загрузить фото с устройства (проверки → окно обрезки → полка); `done` — номер нового фото. */
  upload: (done?: (id: string) => void) => void;
  /** Меню действий блока у элемента или в точке (правая кнопка, долгое нажатие). */
  menu: (id: string, place: { x: number; y: number } | { anchor: HTMLElement }) => void;
  block: (id: string | null) => SiteBlock | null;
  toast: (message: string, bad?: boolean) => void;
  /** Сохранить черновик сейчас (перед удалением фото, публикацией): false — не сохранён. */
  flush: () => Promise<boolean>;
  /** Новое фото на полке (после загрузки) и фото, убранное с полки. */
  addPhoto: (p: SiteState['photos'][number]) => void;
  dropPhoto: (id: string) => void;
  /** Версия строки сайта для методов с версией (публикация, настройки, проверка). */
  version: () => number;
  /** Перечитать состояние сайта (после публикации): `keepDraft` — экранный черновик не трогать. */
  reload: (opts?: { keepDraft?: boolean }) => Promise<void>;
  /** Сервер сохранил настройки: новая версия строки и поля состояния. */
  saved: (version: number, patch: Partial<SiteState>) => void;
}

export const EditorContext = createContext<EditorApi | null>(null);

export function useEditor(): EditorApi {
  const v = useContext(EditorContext);
  if (!v) throw new Error('useEditor: no SiteEditor above');
  return v;
}
