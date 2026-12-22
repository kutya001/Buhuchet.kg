'use client';

import { SiteSaved, SiteState, type SiteSnapshot } from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, callApi, type ApiResult } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { pushUndo, snapOf, type UndoState } from './model';

/*
 * Состояние вкладки «Сайт» (прототип v212 site-editor.js: `seChange`, `seUndo`, `dbSoon`, `SITE_LOCK_MS`):
 * вход занимает правку (POST /org/site/open), каждая правка сразу на экране, через 0,7 с — в черновик на
 * сервере (PUT /org/site/draft с версией строки). «Шаг назад» — до 40 снимков, серия одинаковых правок —
 * один шаг. Правку продлевает каждое сохранение, а без сохранений — вход раз в 4 минуты, если после прошлого
 * продления во вкладке были действия (нажатия, клавиши): без действий правка свободна через 10 минут после
 * последнего продления (прототип `SITE_LOCK_MS`). Уход из вкладки отпускает её.
 */

const SAVE_DELAY_MS = 700;
const LOCK_PING_MS = 4 * 60_000;

export type Change = (d: SiteSnapshot) => SiteSnapshot | void;

export interface SiteEditor {
  state: SiteState | null;
  draft: SiteSnapshot | null;
  /** Ошибка входа во вкладку (нет права, функция выключена, нет связи). */
  failed: string | null;
  /** Только просмотр: правит другой сотрудник. */
  ro: boolean;
  canUndo: boolean;
  change: (fn: Change, key: string) => void;
  undo: () => boolean;
  /** Сохранить черновик сейчас (перед публикацией, удалением фото): false — не сохранён. */
  flush: () => Promise<boolean>;
  /** Перечитать состояние сайта с сервера (после публикации, проверки, настроек). */
  reload: (opts?: { keepDraft?: boolean }) => Promise<void>;
  /** Версия строки сайта для методов с версией (публикация, настройки, проверка). */
  version: () => number;
  setVersion: (v: number) => void;
  patchState: (fn: (s: SiteState) => SiteState) => void;
}

export function useSiteEditor(): SiteEditor {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [state, setState] = useState<SiteState | null>(null);
  const [draft, setDraft] = useState<SiteSnapshot | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const draftRef = useRef<SiteSnapshot | null>(null);
  const stateRef = useRef<SiteState | null>(null);
  const versionRef = useRef(0);
  const dirty = useRef(false);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoRef = useRef<UndoState>({ stack: [], lastKey: '', lastAt: 0 });
  const lastSave = useRef(0);
  const lastActive = useRef(0);
  const firstSeen = useRef(false);
  const toastRef = useRef({ t, toast, errorText });
  useLayoutEffect(() => {
    toastRef.current = { t, toast, errorText };
  });

  const apply = useCallback((s: SiteState, keepDraft = false) => {
    stateRef.current = s;
    versionRef.current = s.version;
    setState(s);
    if (!keepDraft || !draftRef.current) {
      const d = snapOf(s.draft);
      draftRef.current = d;
      setDraft(d);
      undoRef.current = { stack: [], lastKey: '', lastAt: 0 };
      setCanUndo(false);
      dirty.current = false;
    }
  }, []);

  const reload = useCallback(
    async (opts: { keepDraft?: boolean } = {}) => {
      const res = await callApi(() => api.api.org.site.$get());
      if (!res.ok) {
        toastRef.current.toast(toastRef.current.errorText(res.error), { bad: true });
        return;
      }
      apply(SiteState.parse(res.data), opts.keepDraft);
    },
    [apply],
  );

  // Сохранение черновика: одно за раз; правки во время сохранения уходят следующим.
  const saveOnce = useCallback(async (): Promise<boolean> => {
    const snap = draftRef.current;
    if (!snap || !dirty.current || stateRef.current?.lockedBy) return true;
    dirty.current = false;
    const res: ApiResult<unknown> = await callApi(() =>
      api.api.org.site.draft.$put({ json: { version: versionRef.current, draft: snap } }),
    );
    if (res.ok) {
      const saved = SiteSaved.parse(res.data);
      versionRef.current = saved.version;
      lastSave.current = Date.now();
      setState((s) => {
        if (!s) return s;
        const next = {
          ...s,
          version: saved.version,
          ...(saved.covers ? { covers: saved.covers } : {}),
        };
        stateRef.current = next;
        return next;
      });
      return true;
    }
    const { t: tr, toast: show, errorText: errText } = toastRef.current;
    if (res.status === 409) {
      // Черновик изменили в другом окне или правку занял другой сотрудник: показываем свежее состояние.
      await reload();
      show(res.error.code === 'site_locked' ? errText(res.error) : tr('site.ed.reloaded'), {
        bad: true,
      });
      return false;
    }
    dirty.current = true;
    show(tr('site.ed.save_fail', { why: errText(res.error) }), { bad: true });
    return false;
  }, [reload]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    while (inFlight.current) await inFlight.current;
    if (!dirty.current) return true;
    const p = saveOnce();
    inFlight.current = p;
    try {
      return await p;
    } finally {
      inFlight.current = null;
    }
  }, [saveOnce]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void flush();
    }, SAVE_DELAY_MS);
  }, [flush]);

  const change = useCallback(
    (fn: Change, key: string) => {
      const cur = draftRef.current;
      if (!cur || stateRef.current?.lockedBy) return;
      const before = JSON.stringify(cur);
      const copy = JSON.parse(before) as SiteSnapshot;
      const next = fn(copy) ?? copy;
      if (JSON.stringify(next) === before) return;
      undoRef.current = pushUndo(undoRef.current, before, key, Date.now());
      setCanUndo(undoRef.current.stack.length > 0);
      draftRef.current = next;
      setDraft(next);
      dirty.current = true;
      schedule();
    },
    [schedule],
  );

  const undo = useCallback((): boolean => {
    const u = undoRef.current;
    const prev = u.stack.at(-1);
    if (!prev || stateRef.current?.lockedBy) return false;
    undoRef.current = { stack: u.stack.slice(0, -1), lastKey: '', lastAt: 0 };
    setCanUndo(undoRef.current.stack.length > 0);
    const d = JSON.parse(prev) as SiteSnapshot;
    draftRef.current = d;
    setDraft(d);
    dirty.current = true;
    schedule();
    return true;
  }, [schedule]);

  // Вход: занять правку (первый раз — черновик по шаблону). Раз в 4 минуты без сохранений правку продлевает
  // тот же вход — в очереди сохранений: он меняет версию строки, а черновик на сервере уже равен экранному.
  // Без действий после прошлого продления вход правку не продлевает: её может занять другой (`SITE_LOCK_MS`).
  useEffect(() => {
    let alive = true;
    lastActive.current = Date.now();
    const active = () => {
      lastActive.current = Date.now();
    };
    window.addEventListener('pointerdown', active, true);
    window.addEventListener('keydown', active, true);
    const open = async (first: boolean) => {
      const res = await callApi(() => api.api.org.site.open.$post());
      // «Первый вход» (черновик создал этот запрос) не теряется, даже если эффект уже перезапущен (React в
      // разработке запускает его дважды) и ответ второго входа пришёл раньше: окно «Выберите шаблон» откроется.
      if (res.ok && (res.data as { first?: boolean }).first && !firstSeen.current) {
        firstSeen.current = true;
        const cur = stateRef.current;
        if (cur && !cur.first) {
          stateRef.current = { ...cur, first: true };
          setState(stateRef.current);
        }
      }
      if (!alive) return;
      if (!res.ok) {
        if (first) setFailed(toastRef.current.errorText(res.error));
        return;
      }
      const s = SiteState.parse(res.data);
      if (first && firstSeen.current) s.first = true;
      const wasRo = !!stateRef.current?.lockedBy;
      lastSave.current = Date.now();
      apply(s, !first && !wasRo && !s.lockedBy);
    };
    void open(true);
    const ping = setInterval(() => {
      const now = Date.now();
      if (now - lastSave.current < LOCK_PING_MS || lastActive.current <= lastSave.current) return;
      void (async () => {
        while (inFlight.current) await inFlight.current;
        const p = (async () => {
          const ok = await saveOnce();
          if (ok && !dirty.current) await open(false);
          return ok;
        })();
        inFlight.current = p;
        try {
          await p;
        } finally {
          inFlight.current = null;
        }
      })();
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(ping);
      window.removeEventListener('pointerdown', active, true);
      window.removeEventListener('keydown', active, true);
    };
  }, [apply, saveOnce]);

  // Уход из вкладки или со страницы: несохранённое — в черновик, правку — отпустить.
  useEffect(() => {
    const leave = () => {
      if (!stateRef.current || stateRef.current.lockedBy) return;
      const snap = draftRef.current;
      if (dirty.current && snap) {
        dirty.current = false;
        void api.api.org.site.draft.$put(
          { json: { version: versionRef.current, draft: snap } },
          { init: { keepalive: true } },
        );
      }
      void api.api.org.site.lock.$delete(undefined, { init: { keepalive: true } });
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      if (timer.current) clearTimeout(timer.current);
      if (!stateRef.current || stateRef.current.lockedBy) return;
      void flush().finally(() => void api.api.org.site.lock.$delete());
    };
  }, [flush]);

  return {
    state,
    draft,
    failed,
    ro: !!state?.lockedBy,
    canUndo,
    change,
    undo,
    flush,
    reload,
    version: () => versionRef.current,
    setVersion: (v) => {
      versionRef.current = v;
      setState((s) => (s ? { ...s, version: v } : s));
    },
    patchState: (fn) =>
      setState((s) => {
        if (!s) return s;
        const next = fn(s);
        stateRef.current = next;
        return next;
      }),
  };
}
