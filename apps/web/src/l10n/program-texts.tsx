'use client';

import { UiDictionary } from '@buhuchet/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { preload } from 'react-dom';
import { L10nProvider, useFailText, useT } from './provider';

type Texts = Readonly<Record<string, string>>;

/**
 * Словарь программы целиком (около 1 МБ) не уходит в каждую страницу (аудит 06.12.2026, Н-60): вкладка
 * читает его один раз методом `/api/l10n`, браузер хранит ответ у себя и при следующей загрузке
 * страницы перепроверяет по ETag — 304 без тела. Переходы внутри программы берут его из памяти вкладки.
 */
let loaded: Texts | null = null;
let pending: Promise<Texts> | null = null;

/** Адрес словаря: один и тот же у ссылки `preload` и у запроса — иначе браузер скачает его дважды. */
const TEXTS_URL = '/api/l10n';

async function fetchTexts(): Promise<Texts> {
  const res = await fetch(TEXTS_URL);
  if (!res.ok) throw new Error(`GET ${TEXTS_URL}: ${res.status}`);
  return UiDictionary.parse(await res.json()).texts;
}

/** Словарь программы: из памяти вкладки или одним запросом на все экраны сразу. */
function loadTexts(): Promise<Texts> {
  pending ??= fetchTexts().then(
    (texts) => {
      loaded = texts;
      pending = null;
      return texts;
    },
    (err: unknown) => {
      pending = null;
      throw err;
    },
  );
  return pending;
}

/**
 * Начать чтение словаря программы заранее (страница входа, пока человек вводит пароль): после входа
 * программа открывается без ожидания.
 */
export function ProgramTextsPrefetch() {
  useEffect(() => {
    const start = () => void loadTexts().catch(() => {});
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(start);
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(start, 200);
    return () => clearTimeout(id);
  }, []);
  return null;
}

const ReloadContext = createContext<() => Promise<void>>(async () => {});

/**
 * `const reload = useReloadTexts(); await reload()` — перечитать словарь программы (Админка →
 * «Локализация» после сохранения текста: новый текст сразу на экранах).
 */
export function useReloadTexts(): () => Promise<void> {
  return useContext(ReloadContext);
}

/**
 * Экраны программы — со словарём целиком. Пока словарь читается, вместо экрана — пустая страница
 * (поверх неё — заставка с логотипом); не прочитался — причина и «Повторить» (тексты отказа приходят
 * со страницей, `PAGE_TEXTS.program`).
 */
export function ProgramTexts({ children }: { children: ReactNode }) {
  // При загрузке страницы браузер начинает качать словарь вместе со скриптами, а не после них.
  preload(TEXTS_URL, { as: 'fetch', crossOrigin: 'anonymous' });
  const [texts, setTexts] = useState<Texts | null>(loaded);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (texts) return;
    let live = true;
    loadTexts().then(
      (next) => live && setTexts(next),
      (err: unknown) => live && setFailure(err ?? new Error('l10n')),
    );
    return () => {
      live = false;
    };
  }, [texts, attempt]);

  const reload = useCallback(async () => {
    loaded = null;
    setTexts(await loadTexts());
  }, []);

  if (!texts) {
    return failure ? (
      <TextsFailed
        error={failure}
        retry={() => {
          setFailure(null);
          setAttempt((n) => n + 1);
        }}
      />
    ) : (
      <div className="min-h-dvh" aria-busy="true" data-texts-loading />
    );
  }
  return (
    <ReloadContext.Provider value={reload}>
      <L10nProvider texts={texts}>{children}</L10nProvider>
    </ReloadContext.Provider>
  );
}

function TextsFailed({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT();
  const failText = useFailText();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <p role="alert">{failText(error)}</p>
      <button
        type="button"
        className="rounded-lg border border-line px-4 py-2 font-semibold"
        onClick={retry}
      >
        {t('grid.retry')}
      </button>
    </div>
  );
}
