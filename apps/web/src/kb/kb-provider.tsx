'use client';

import { KB_HIT_STEPS, kbScreenMatches, type Feature, type MenuModuleId } from '@buhuchet/domain';
import type { KbMarkResult, KbState, KbStep } from '@buhuchet/shared';
import { buttonClass, Icon, iconButtonClass, Modal, useToast, useWindow } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiFailure, SAVED_EVENT } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import { KbArticleDialog, type ArticleScreenInfo, type ArticleView } from './kb-article';
import {
  kbArticleQuery,
  kbArticlesQuery,
  kbHand,
  kbHit,
  kbLook,
  kbRead,
  KB_STATE_KEY,
  kbStateQuery,
  kbSync,
  kbUnhand,
} from './kb-data';
import { flashTarget, KB_GO } from './kb-go';
import type { TourEnv } from './tour/tour-dom';
import { useTour } from './tour/tour-runtime';

/*
 * Обучение по ходу работы (задача 2.30, ТЗ «База знаний» и «Обучение и подсказки», прототип
 * modules/kb-lessons.js — ckGo, ckLook, ckEval, ckDoneDlg, ckBar, kbCongrats): «Перейти» у шага,
 * полоса урока внизу экрана, таймер 3 секунды у «Посмотреть», окно «Шаг выполнен», уведомления о
 * засчитанных шагах и «Новый уровень». Засчитывает шаги сервер; здесь — только отклик.
 */

/** Сколько смотреть экран шага «Посмотреть» после «Перейти» (решение заказчика 25.10.2026). */
const LOOK_MS = 3000;
/** Таймер стартует, когда экран после перехода встал на место. */
const LOOK_START_MS = 450;
/** «Перейти» без прихода на экран шага за это время — таймер не начнётся. */
const LOOK_ARM_MS = 3000;
/** Сверка шагов после сохранения — через столько после последнего сохранения. */
const SYNC_DELAY_MS = 250;
/** Сколько видно «Новый уровень». */
const CONGRATS_MS = 4200;
/** Как часто окно «Готово» проверяет, закрыто ли окно, которое не закрывается нажатием мимо. */
const STICKY_POLL_MS = 400;

/**
 * Показать окно «Готово», когда закроют окно, которое не закрывается нажатием мимо (прототип ckEval,
 * `o.sticky`): токен витрины виден один раз, и окно урока не должно его заслонять. Возвращает отмену.
 */
function afterStickyWindows(show: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (document.querySelector('[data-window-sticky]')) timer = setTimeout(check, STICKY_POLL_MS);
    else show();
  };
  check();
  return () => clearTimeout(timer);
}

export interface KbControls {
  /** «Перейти» у шага; `replace` — из открытого окна (его запись истории заменяется). */
  go: (stepId: string, options?: { replace?: boolean }) => void;
  /** Первое использование функции (поиск, столбцы, группировка, «В Excel», свайп). */
  hit: (name: string) => void;
  /** Открыть статью; `stepId` — из строки шага, `help` — из «?». */
  openArticle: (view: ArticleView) => void;
  /** «?» в шапке: статья о модуле; false — статьи нет (окно с описанием модуля). */
  help: (module: MenuModuleId) => Promise<boolean>;
  /** Открыть урок в «Уроках»: подсвечен его первый невыполненный шаг. */
  openLesson: (lessonId: string) => void;
  /** «Показать как» шага (задача 2.31). */
  show: (stepId: string) => void;
  /** «Отметить выполненным» (`on`) и «Снять отметку» своего шага (прототип v74). */
  hand: (stepId: string, on: boolean) => void;
  /** «Показать экран»: `screen` — «модуль.вкладка», без него — открытый экран. */
  showScreen: (screen?: string | null) => void;
  /** «Показывать всё заново»: спросить и забыть знакомые элементы показов. */
  resetKnown: () => void;
  /** Экран «модуль.вкладка» доступен пользователю («Показать экран» есть только у таких). */
  screenOpen: (screen: string) => boolean;
}

export const KbContext = createContext<KbControls>({
  go: () => {},
  hit: () => {},
  openArticle: () => {},
  help: async () => false,
  openLesson: () => {},
  show: () => {},
  hand: () => {},
  showScreen: () => {},
  resetKnown: () => {},
  screenOpen: () => false,
});

export function useKb(): KbControls {
  return useContext(KbContext);
}

/**
 * «Пройти урок» в окне «Функция … включена» (прототип onboard.js, featOnDlg и featLesson): урок
 * функции есть в программе пользователя — открыть его и начать «Показать как» его первого
 * невыполненного шага; null — у функции нет урока или его шаги ещё скрыты (модуль не сделан).
 * Включено несколько функций (опросник) — урок первой, у которой он есть.
 */
export function useFeatureLesson(
  features: Feature | readonly Feature[] | null,
): (() => void) | null {
  const kb = useKb();
  const state = useQuery(kbStateQuery).data;
  const list = features === null ? [] : typeof features === 'string' ? [features] : features;
  const lesson = list.map((f) => state?.featureLessons[f]).find(Boolean);
  if (!lesson) return null;
  return () => {
    kb.openLesson(lesson);
    const steps = state?.lessons.find((l) => l.id === lesson)?.steps ?? [];
    const step = steps.find((s) => !s.done) ?? steps[0];
    if (step) setTimeout(() => kb.show(step.id), SHOW_AFTER_GO_MS);
  };
}

/** «Показать как» после перехода в «Уроки» — когда экран встал на место (прототип: 450 мс). */
export const SHOW_AFTER_GO_MS = 450;

/** Адрес «Уроков» с шагом, который нужно подсветить (`?step=`). */
export const lessonStepHref = (lessonsHref: string, stepId: string) =>
  `${lessonsHref}?step=${encodeURIComponent(stepId)}`;

/** Что «База знаний» берёт у оболочки. */
export interface KbShellInfo extends ArticleScreenInfo {
  /** Текущий экран «модуль.вкладка» (у модуля без вкладок — «модуль»). */
  screen: string | null;
  /** Адрес вкладки модуля; null — модуля нет в меню. */
  tabHrefOf: (module: MenuModuleId, tab?: string) => string | null;
  /** Выбрать способ «+ Добавить» модуля (`variant` — вариант формы). */
  onAdd: (module: MenuModuleId, actionId: string, variant?: string) => void;
  /** Открыть «Мой профиль». */
  onProfile: () => void;
  /** Открыть панель «Меню» на телефоне: в ней дата с календарём и тема. */
  onPhoneMenu: () => void;
  lessonsHref: string;
  /** Пользователь: «где остановились» в показе хранится у каждого своё. */
  userId: string;
  /** Открытый модуль для показа: название, описание, вкладки, способы «+ Добавить». */
  current: ReturnType<TourEnv['module']>;
}

/** Урок, начатый «Перейти»: полоса внизу (`bar`), закрыта крестиком (`off`). */
interface Lesson {
  id: string;
  bar: boolean;
  off: boolean;
}

/** Таймер «Смотрите экран…»: `end` null — «Перейти» нажат, экран шага ещё не открылся. */
interface Look {
  id: string;
  armedAt: number;
  end: number | null;
}

interface DoneDialog {
  id: string;
  title: string;
  look: boolean;
}

const stepsOf = (state: KbState | undefined): KbStep[] =>
  state ? state.lessons.flatMap((l) => l.steps) : [];

/** Следующий шаг после этого: не выполненный и не пропущенный, по кругу (прототип ckNext). */
export function nextStepAfter(state: KbState | undefined, id: string): KbStep | null {
  const all = stepsOf(state);
  const k = all.findIndex((s) => s.id === id);
  return [...all.slice(k + 1), ...all.slice(0, k + 1)].find((s) => !s.done && !s.skipped) ?? null;
}

/** Открыт ли экран шага «Посмотреть» (прототип ckOnScr). */
export const onStepScreen = (step: KbStep, screen: string | null): boolean =>
  !!screen && step.screens.some((a) => kbScreenMatches(a, screen));

/**
 * «База знаний» на рабочей странице: управление (`controls` — оболочка кладёт его в `KbContext` и сама
 * зовёт `hit` и `help`) и то, что рисуется поверх экрана (`overlays`: полоса урока, окна, «Новый
 * уровень»).
 */
export function useKbRuntime(shell: KbShellInfo): { controls: KbControls; overlays: ReactNode } {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const client = useQueryClient();
  const state = useQuery(kbStateQuery).data;
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const [done, setDone] = useState<DialogSlot<DoneDialog> | null>(null);
  const [article, setArticle] = useState<DialogSlot<ArticleView> | null>(null);
  const [congrats, setCongrats] = useState<{ name: string; n: number } | null>(null);
  /** «Перейти» к шагу, который открывает «+ Добавить»: способ выбирается, когда модуль открыт. */
  const [pendingAdd, setPendingAdd] = useState<{
    module: MenuModuleId;
    add: string;
    variant?: string;
  } | null>(null);
  const shown = useRef(new Set<string>());
  const hits = useRef(new Set<string>());
  /** Отмена ожидания окна «Готово» за окном токена (`afterStickyWindows`). */
  const doneWait = useRef<(() => void) | null>(null);
  useEffect(() => () => doneWait.current?.(), []);
  // Подсветка места шага от «Перейти»: новое «Перейти» отменяет прежнюю — иначе на медленной связи
  // два ожидания нажали бы кнопку шага дважды.
  const flashStop = useRef<(() => void) | null>(null);
  useEffect(() => () => flashStop.current?.(), []);
  // Отклик на ответ и «Перейти» читают урок и программу на момент события.
  const lessonRef = useRef(lesson);
  const stateRef = useRef(state);
  useEffect(() => {
    lessonRef.current = lesson;
    stateRef.current = state;
  }, [lesson, state]);

  /**
   * Ответ отметки: программа после неё — в кэш; «Сделать», засчитанный у шага урока (или первый из
   * засчитанных, если урок начат), — окно «Готово: шаг выполнен», остальные — уведомлением (прототип
   * ckEval). Сверка при входе — без отклика.
   */
  const apply = useCallback(
    (result: KbMarkResult, source: 'open' | 'saved' | 'hit' | 'look') => {
      client.setQueryData(KB_STATE_KEY, result.state);
      if (result.fresh.length) void client.invalidateQueries({ queryKey: ['kb', 'member'] });
      if (source === 'open') return;
      if (result.congrats) setCongrats((c) => ({ name: result.congrats!, n: (c?.n ?? 0) + 1 }));
      if (source === 'look') {
        const step = result.fresh[0];
        if (step && !shown.current.has(step.id)) {
          shown.current.add(step.id);
          setDone(openSlot<DoneDialog>({ id: step.id, title: step.title, look: true }));
        }
        return;
      }
      const active = lessonRef.current;
      const pick = active
        ? (result.fresh.find((f) => f.id === active.id && !f.learn) ??
          result.fresh.find((f) => !f.learn))
        : undefined;
      if (pick && !shown.current.has(pick.id)) {
        shown.current.add(pick.id);
        setLesson({ id: pick.id, bar: true, off: false });
        doneWait.current?.();
        doneWait.current = afterStickyWindows(() => {
          doneWait.current = null;
          setDone(openSlot<DoneDialog>({ id: pick.id, title: pick.title, look: false }));
        });
      }
      // Остальные шаги — коротким уведомлением и только во время урока (прототип v138 `ckEval`): вне
      // урока работа идёт без сообщений «Базы знаний».
      const rest = result.fresh.filter((f) => f !== pick);
      if (!active) return;
      if (rest.length === 1) {
        toast(t('kb.toast.step', { title: rest[0]!.title }), { icon: 'grad' });
      } else if (rest.length > 1) {
        toast(t('kb.toast.steps', { n: rest.length }), { icon: 'grad' });
      }
    },
    [client, t, toast],
  );
  // Отклик берётся из ref: `apply` меняется вместе со словарём (после `router.refresh()` сохранения
  // приходит новый), а сверки и таймер после сохранения от этого не должны перезапускаться или
  // сбрасываться — иначе шаг засчитала бы тихая сверка, без окна «Готово».
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  }, [apply]);

  // При входе — тихая сверка: что пользователь уже делал раньше, засчитывается без окон.
  useEffect(() => {
    let alive = true;
    kbSync('open')
      .then((r) => alive && applyRef.current(r, 'open'))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // После сохранения — сверка с историей: шаг «Сделать» засчитывается сразу с откликом.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saved = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        kbSync('saved')
          .then((r) => applyRef.current(r, 'saved'))
          .catch(() => {});
      }, SYNC_DELAY_MS);
    };
    window.addEventListener(SAVED_EVENT, saved);
    return () => {
      window.removeEventListener(SAVED_EVENT, saved);
      clearTimeout(timer);
    };
  }, []);

  const hit = useCallback(
    (name: string) => {
      // Первое использование отмечает шаг «Работы со списками» с тем же кодом: уже засчитанный или
      // шаг не своей программы — запрос не нужен; за открытие страницы — один раз. Отмеченный вручную
      // шаг меняет способ на «первым использованием» (прототип v74 ckMark). Функция под другим именем
      // («Показать» витрины — `dm.run`) ищет свой шаг по `KB_HIT_STEPS`.
      const current = stateRef.current;
      const own = Object.hasOwn(KB_HIT_STEPS, name) ? KB_HIT_STEPS[name]! : name;
      const step = stepsOf(current).find((s) => s.id === own);
      const counted = !!step?.done && step.done.how !== 'hand';
      if (hits.current.has(name) || (current && (!step || counted))) return;
      hits.current.add(name);
      kbHit(name)
        .then((r) => apply(r, 'hit'))
        .catch(() => hits.current.delete(name));
    },
    [apply],
  );

  // «Столбцы», «Группировка» и «В Excel» любого списка — первое использование.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('[data-grid-columns-button]')) hit('cols');
      else if (el?.closest('[data-grid-group-button]')) hit('grp');
      else if (el?.closest('[data-grid-export]')) hit('xls');
    };
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, [hit]);

  const { tabHrefOf, onAdd, onProfile, onPhoneMenu } = shell;
  const go = useCallback(
    (id: string, options?: { replace?: boolean }) => {
      const step = stepsOf(stateRef.current).find((s) => s.id === id);
      if (!step) return;
      setLesson({ id, bar: true, off: false });
      doneWait.current?.();
      doneWait.current = null;
      setDone(closeSlot);
      setArticle(closeSlot);
      if (step.learn && step.screens.length && !step.done) {
        setLook({ id, armedAt: Date.now(), end: null });
      } else {
        setLook(null);
      }
      const target = KB_GO[id];
      const module = target ? target.module : (step.module as MenuModuleId | null);
      const href = module ? tabHrefOf(module, target?.tab) : null;
      if (href && options?.replace) router.replace(href);
      else if (href) router.push(href);
      const phone = window.matchMedia('(max-width: 767px)').matches;
      const open = phone && target?.phoneOpen ? target.phoneOpen : target?.open;
      if (open === 'profile') onProfile();
      else if (open === 'menu') onPhoneMenu();
      else if (open && module) setPendingAdd({ module, add: open.add, variant: open.variant });
      flashStop.current?.();
      flashStop.current = null;
      if (!open || open === 'profile' || open === 'menu') {
        flashStop.current = flashTarget(
          phone && target?.phoneFlash ? target.phoneFlash : (target?.flash ?? 'main'),
          target?.press ? (el) => el.click() : undefined,
          href,
        );
      }
    },
    [router, tabHrefOf, onProfile, onPhoneMenu],
  );

  const shownModule = shell.screen?.split('.')[0] ?? null;
  useEffect(() => {
    if (!pendingAdd || shownModule !== pendingAdd.module) return;
    const timer = setTimeout(() => {
      setPendingAdd(null);
      onAdd(pendingAdd.module, pendingAdd.add, pendingAdd.variant);
    }, 220);
    return () => clearTimeout(timer);
  }, [pendingAdd, shownModule, onAdd]);

  // «Смотрите экран… 3»: после «Перейти» на экране шага — 3 секунды, ушёл раньше — не засчитан.
  const lookStep = look ? stepsOf(state).find((s) => s.id === look.id) : undefined;
  const onScreen = !!lookStep && onStepScreen(lookStep, shell.screen);
  useEffect(() => {
    if (!look) return;
    if (look.end === null) {
      if (!onScreen) {
        const left = LOOK_ARM_MS - (Date.now() - look.armedAt);
        const timer = setTimeout(() => setLook(null), Math.max(0, left));
        return () => clearTimeout(timer);
      }
      const timer = setTimeout(() => {
        setLook({ ...look, end: Date.now() + LOOK_MS });
        setLesson((l) => (l && l.id === look.id ? { ...l, bar: true, off: false } : l));
      }, LOOK_START_MS);
      return () => clearTimeout(timer);
    }
    if (!onScreen) {
      // Ушёл с экрана шага раньше 3 секунд — таймер сброшен, шаг не засчитан.
      const timer = setTimeout(() => setLook(null));
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(
      () => {
        setLook(null);
        kbLook(look.id)
          .then((r) => applyRef.current(r, 'look'))
          .catch(() => {});
      },
      Math.max(0, look.end - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [look, onScreen]);

  const openArticle = useCallback(
    (view: ArticleView) => {
      void client
        .fetchQuery(kbArticleQuery(view.id))
        .then(() => setArticle(openSlot(view)))
        .catch(() => {});
    },
    [client],
  );

  const help = useCallback(
    async (module: MenuModuleId) => {
      const list = await client.fetchQuery(kbArticlesQuery).catch(() => []);
      const found = list.find((a) => a.module === module);
      if (!found) return false;
      openArticle({ id: found.id, help: true });
      return true;
    },
    [client, openArticle],
  );

  /** Статья дочитана: засчитать её шаг «Посмотреть» (прототип kbArtRead). */
  const onRead = useCallback(
    (view: ArticleView) => {
      kbRead(view.id, view.stepId)
        .then((r) => {
          client.setQueryData(KB_STATE_KEY, r.state);
          void client.invalidateQueries({ queryKey: ['kb', 'articles'] });
          void client.invalidateQueries({ queryKey: ['kb', 'article', view.id] });
          if (r.congrats) setCongrats((c) => ({ name: r.congrats!, n: (c?.n ?? 0) + 1 }));
          if (r.fresh.length === 1) {
            toast(t('kb.toast.viewed', { title: r.fresh[0]!.title }), { icon: 'grad' });
          } else if (r.fresh.length > 1) {
            toast(t('kb.toast.viewed_n', { n: r.fresh.length }), { icon: 'grad' });
          } else if (r.first) {
            toast(t('kb.toast.read'), { icon: 'book' });
          }
        })
        .catch(() => {});
    },
    [client, t, toast],
  );

  const lessonsHref = shell.lessonsHref;
  const openLesson = useCallback(
    (lessonId: string) => {
      const steps = stateRef.current?.lessons.find((l) => l.id === lessonId)?.steps ?? [];
      const step = steps.find((s) => !s.done && !s.skipped) ?? steps[0];
      router.push(step ? lessonStepHref(lessonsHref, step.id) : lessonsHref);
    },
    [router, lessonsHref],
  );

  // «Показать как» и «Обзор экрана» (задача 2.31).
  const tour = useTour({
    userId: shell.userId,
    screen: shell.screen,
    module: () => shell.current,
    tabHrefOf: (module, tab) => tabHrefOf(module as MenuModuleId, tab),
    tabsOf: shell.tabsOf,
    navigate: (screen) => {
      const [module, tab] = screen.split('.') as [string, string?];
      const href = tabHrefOf(module as MenuModuleId, tab);
      if (href) router.push(href);
    },
    steps: () => stepsOf(stateRef.current),
    go,
    onLesson: (id, bar) => setLesson({ id, bar, off: false }),
    onStepShown: (result, id) => {
      // Полоса урока — только при новой отметке, не при «Показать ещё раз» (прототип tourEnd → ckMark).
      if (result.fresh.some((s) => s.id === id)) setLesson({ id, bar: true, off: false });
      applyRef.current(result, 'look');
    },
    onScreenShown: (result) => {
      client.setQueryData(KB_STATE_KEY, result.state);
      if (result.fresh.length) void client.invalidateQueries({ queryKey: ['kb', 'member'] });
      if (result.congrats) setCongrats((c) => ({ name: result.congrats!, n: (c?.n ?? 0) + 1 }));
      if (result.fresh.length === 1) {
        toast(t('kb.show.screen_done', { title: result.fresh[0]!.title }), { icon: 'grad' });
      } else if (result.fresh.length > 1) {
        toast(t('kb.show.screen_done_n', { n: result.fresh.length }), { icon: 'grad' });
      }
    },
  });

  // «Отметить выполненным» и «Снять отметку» (решение заказчика 06.11.2026, прототип v74 ckHandMark,
  // ckHandOff): без окна «Готово» — уведомление, у отметки — «Отменить»; новый уровень — как обычно,
  // снятая отметка уровень не понижает (сервер).
  const hand = useCallback(
    (stepId: string, on: boolean) => {
      const fail = (e: unknown) => {
        if (e instanceof ApiFailure) toast(errorText(e.error), { bad: true });
      };
      const unmark = (skipped: boolean, message?: string) =>
        kbUnhand(stepId, skipped)
          .then((next) => {
            client.setQueryData(KB_STATE_KEY, next);
            void client.invalidateQueries({ queryKey: ['kb', 'member'] });
            if (message) toast(message, { icon: 'grad' });
          })
          .catch(fail);
      if (!on) return void unmark(false, t('kb.hand.off_done'));
      // «Отменить» сразу после отметки пропущенного шага возвращает его в пропущенные.
      const skipped = !!stepsOf(stateRef.current).find((s) => s.id === stepId)?.skipped;
      kbHand(stepId)
        .then((result) => {
          client.setQueryData(KB_STATE_KEY, result.state);
          if (!result.fresh.some((f) => f.id === stepId)) return;
          void client.invalidateQueries({ queryKey: ['kb', 'member'] });
          if (result.congrats) setCongrats((c) => ({ name: result.congrats!, n: (c?.n ?? 0) + 1 }));
          toast(t('kb.hand.done'), {
            icon: 'grad',
            action: { label: t('kb.hand.undo'), run: () => void unmark(skipped) },
          });
        })
        .catch(fail);
    },
    [client, errorText, t, toast],
  );

  const screenOpen = useCallback(
    (screen: string) => {
      const [module, tab] = screen.split('.') as [string, string?];
      return !!tabHrefOf(module as MenuModuleId, tab);
    },
    [tabHrefOf],
  );

  const controls = useMemo(
    () => ({ go, hit, openArticle, help, openLesson, hand, screenOpen, ...tour.controls }),
    [go, hit, openArticle, help, openLesson, hand, screenOpen, tour.controls],
  );

  const barStep = lesson ? stepsOf(state).find((s) => s.id === lesson.id) : undefined;
  const showBar = !!lesson && !!barStep && lesson.bar && !lesson.off && shownModule !== 'kb';

  const overlays = (
    <>
      {showBar ? (
        <LessonBar
          step={barStep}
          look={look?.end && onScreen && look.id === barStep.id ? look.end : null}
          onBack={() => {
            setLesson((l) => l && { ...l, bar: false });
            router.push(shell.lessonsHref);
          }}
          onClose={() => setLesson((l) => l && { ...l, off: true })}
        />
      ) : null}
      {done ? (
        <StepDoneDialog
          key={`kb-done-${done.n}`}
          dialog={done.data}
          open={done.open}
          state={state}
          onStay={() => {
            setDone(closeSlot);
            setLesson((l) => l && { ...l, bar: true, off: false });
          }}
          onNext={(id) => go(id, { replace: true })}
          onBack={() => {
            setDone(closeSlot);
            setLesson(null);
            router.replace(shell.lessonsHref);
          }}
        />
      ) : null}
      {article ? (
        <KbArticleDialog
          key={`kb-art-${article.n}`}
          view={article.data}
          open={article.open}
          onClose={() => setArticle(closeSlot)}
          onRead={onRead}
          info={shell}
        />
      ) : null}
      {congrats ? <Congrats key={congrats.n} name={congrats.name} /> : null}
      {tour.overlay}
    </>
  );
  return { controls, overlays };
}

/**
 * Полоса урока внизу экрана (прототип ckBar): «Урок: …», «выполнено», «К Базе знаний» и крестик; пока
 * идёт таймер шага «Посмотреть» — «Смотрите экран… 3» с полосой-таймером.
 */
function LessonBar({
  step,
  look,
  onBack,
  onClose,
}: {
  step: KbStep;
  look: number | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!look) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [look]);
  const left = look ? Math.max(0, look - now) : 0;
  return (
    <div
      role="status"
      data-kb-bar={look ? 'look' : 'lesson'}
      className={`fixed right-[22px] bottom-[calc(18px+env(safe-area-inset-bottom,0px))] z-[45] flex max-w-[min(680px,calc(100vw-24px))] animate-rise items-center gap-2.5 border border-line-strong bg-raised py-1.5 pr-1.5 pl-3.5 text-[13px] shadow-pop max-md:right-3 max-md:bottom-[calc(84px+env(safe-area-inset-bottom,0px))] max-md:left-3 max-md:max-w-none ${look ? 'flex-wrap gap-y-1.5 rounded-2xl' : 'rounded-full max-md:rounded-2xl'}`}
    >
      <Icon name={look ? 'eye' : step.done ? 'ok' : 'grad'} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        {look ? (
          <>
            {t('kb.bar.look')} <b data-kb-countdown="">{Math.max(1, Math.ceil(left / 1000))}</b>{' '}
            <span className="text-faint">· {step.title}</span>
          </>
        ) : (
          <>
            {t('kb.bar.lesson')} <b>{step.title}</b>
            {step.done ? (
              <>
                {' '}
                <span className="font-semibold text-ok">{t('kb.bar.done')}</span>
              </>
            ) : null}
          </>
        )}
      </span>
      {look ? null : (
        <button type="button" className={buttonClass('cta', 'sm')} onClick={onBack}>
          {t('kb.bar.back')}
        </button>
      )}
      <button
        type="button"
        className={iconButtonClass('sm')}
        aria-label={t('kb.bar.close')}
        title={t('kb.bar.close')}
        onClick={onClose}
      >
        <Icon name="x" size="sm" />
      </button>
      {look ? (
        <span
          aria-hidden="true"
          className="order-9 mr-1.5 mb-0.5 h-1 flex-[1_0_100%] overflow-hidden rounded-sm bg-btn"
        >
          <i
            data-ck-timer=""
            className="block h-full origin-left bg-accent"
            style={{ animation: `bu-ck-timer ${left}ms linear forwards` }}
          />
        </span>
      ) : null}
    </div>
  );
}

/**
 * «Готово: шаг выполнен» (прототип ckDoneDlg): уровень и процент, следующий шаг; «Остаться здесь»,
 * «Следующий шаг: …» и «Вернуться к Базе знаний».
 */
function StepDoneDialog({
  dialog,
  open,
  state,
  onStay,
  onNext,
  onBack,
}: {
  dialog: DoneDialog;
  open: boolean;
  state: KbState | undefined;
  onStay: () => void;
  onNext: (id: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const next = nextStepAfter(state, dialog.id);
  const p = state?.progress;
  return (
    <Modal
      open={open}
      onClose={onStay}
      kind="message"
      size="mid"
      title={t(dialog.look ? 'kb.done.look_title' : 'kb.done.title', { title: dialog.title })}
      sub={p ? t('kb.done.sub', { name: p.levels[p.level]?.name ?? '', pct: p.pct }) : undefined}
      footer={<DoneFooter next={next} onNext={onNext} onBack={onBack} />}
    >
      <p data-kb-done={dialog.id} className="m-0 leading-[1.55] text-muted">
        {next ? t('kb.done.next', { title: next.title }) : t('kb.done.all')} {t('kb.done.text')}
      </p>
    </Modal>
  );
}

const short = (s: string) => (s.length > 34 ? `${s.slice(0, 32)}…` : s);

function DoneFooter({
  next,
  onNext,
  onBack,
}: {
  next: KbStep | null;
  onNext: (id: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const { close, leave } = useWindow();
  // ОТКЛОНЕНИЕ: docs/deviations.md#Г-2 — «Остаться здесь» и после «Посмотреть», как в прототипе.
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={close}>
        {t('kb.done.stay')}
      </button>
      {next ? (
        <button
          type="button"
          className={buttonClass()}
          title={next.title}
          onClick={() => {
            leave();
            onNext(next.id);
          }}
        >
          {t('kb.done.next_btn', { title: short(next.title) })}
        </button>
      ) : null}
      <button
        type="button"
        className={buttonClass('cta')}
        onClick={() => {
          leave();
          onBack();
        }}
      >
        {t('kb.done.back')}
      </button>
    </>
  );
}

/** «Новый уровень: …» справа внизу, на телефоне — сверху (прототип kbCongrats). */
function Congrats({ name }: { name: string }) {
  const t = useT();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const show = requestAnimationFrame(() => setOn(true));
    const hide = setTimeout(() => setOn(false), CONGRATS_MS);
    return () => {
      cancelAnimationFrame(show);
      clearTimeout(hide);
    };
  }, []);
  return (
    <div
      role="status"
      data-kb-congrats=""
      className={`pointer-events-none fixed right-[22px] bottom-[calc(22px+env(safe-area-inset-bottom,0px))] z-[95] flex items-center gap-3 rounded-2xl border border-line bg-raised px-4 py-3 text-[13.5px] shadow-pop transition-[opacity,transform] duration-250 max-md:top-[calc(12px+env(safe-area-inset-top,0px))] max-md:right-3 max-md:bottom-auto max-md:left-3 ${on ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0 max-md:-translate-y-3'}`}
    >
      <Icon name="grad" className="h-[26px] w-[26px] text-violet" />
      <span>
        <b>{t('kb.congrats', { name })}</b>
        <br />
        <span className="text-muted">{t('kb.title')}</span>
      </span>
    </div>
  );
}
