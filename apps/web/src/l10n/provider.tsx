'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { makeFailText } from './fail-text';
import { makeErrorText, makeTranslate, type ApiErrorLike, type Translate } from './translate';

const TextsContext = createContext<Readonly<Record<string, string>>>({});

/**
 * Словарь текстов для экранов. Тексты приходят с сервера в первом же ответе страницы (корневой
 * макет), поэтому экран сразу показывается с готовыми текстами, без мигания ключей.
 */
export function L10nProvider({
  texts,
  children,
}: {
  texts: Readonly<Record<string, string>>;
  children: ReactNode;
}) {
  return <TextsContext.Provider value={texts}>{children}</TextsContext.Provider>;
}

/** `const t = useT(); t('health.title')` — текст интерфейса из словаря. */
export function useT(): Translate {
  const texts = useContext(TextsContext);
  return useMemo(() => makeTranslate(texts), [texts]);
}

/** `const errorText = useErrorText(); errorText(error)` — ошибка ответа API словами из словаря. */
export function useErrorText(): (error: ApiErrorLike) => string {
  const texts = useContext(TextsContext);
  return useMemo(() => makeErrorText(texts), [texts]);
}

/**
 * `const failText = useFailText(); toast(failText(e), { bad: true })` — причина отказа запроса словами:
 * ошибка ответа API по коду, обрыв связи, иначе «Не получилось» (`makeFailText`; аудит 06.12.2026, Н-28).
 */
export function useFailText(): (error: unknown) => string {
  const texts = useContext(TextsContext);
  return useMemo(() => makeFailText(texts), [texts]);
}
