import type { IsoDate } from '../common/dates';
import {
  CAL_GENERAL,
  CAL_PLACE_KINDS,
  type CalFilters,
  type CalKind,
  type CalPlace,
  type CalWho,
} from './events';

/*
 * Таблица среза «Отчетов для сдачи» и «Задач» (доработки 29.11.2026; прототип modules/calendar.js,
 * `calMount` → `#cal-grid`): в срезе — общий список модуля со строками тех же событий, что в клетках. Список
 * страницами считает сервер, поэтому период и «Фильтры» календаря уходят в запрос списка параметрами,
 * а сервер повторяет правила `calEvents` и `calOverdue` условием SQL.
 */

/** Параметры запроса списка: период и «Фильтры» календаря (пустые не передаются). */
export interface CalSliceQuery {
  from: IsoDate;
  to: IsoDate;
  /** Включённые виды событий через запятую. */
  ck: string;
  cwho?: CalWho;
  cemp?: string;
  ccp?: string;
  crt?: string;
  ccat?: string;
  cover?: '1';
}

/** Что прочитал сервер: виды — только виды своего места. */
export interface CalSliceList {
  from: IsoDate;
  to: IsoDate;
  kinds: ReadonlySet<CalKind>;
  who: CalWho;
  emp: string | null;
  /** Контрагент или `CAL_GENERAL` — «Общие задачи». */
  cp: string | null;
  rt: string | null;
  cat: string | null;
  over: boolean;
}

/** Параметры списка среза по состоянию календаря (интерфейс). */
export function calSliceQuery(
  place: CalPlace,
  f: CalFilters,
  from: IsoDate,
  to: IsoDate,
): CalSliceQuery {
  const kinds = CAL_PLACE_KINDS[place].filter((k) => f.kinds.includes(k));
  return {
    from,
    to,
    ck: kinds.join(','),
    ...(f.who !== 'all' ? { cwho: f.who } : {}),
    ...(f.emp ? { cemp: f.emp } : {}),
    ...(f.cp ? { ccp: f.cp } : {}),
    ...(f.rt ? { crt: f.rt } : {}),
    ...(f.cat ? { ccat: f.cat } : {}),
    ...(f.over ? { cover: '1' as const } : {}),
  };
}

/** Период и «Фильтры» из запроса списка (сервер): чужие виды и «Поставленные мной» у отчётов — отброшены. */
export function calSliceRead(place: CalPlace, q: CalSliceQuery): CalSliceList {
  const allowed = CAL_PLACE_KINDS[place];
  const kinds = new Set(
    q.ck
      .split(',')
      .map((x) => x.trim())
      .filter((x): x is CalKind => (allowed as readonly string[]).includes(x)),
  );
  const who: CalWho = q.cwho === 'mine' || (q.cwho === 'byme' && place === 'task') ? q.cwho : 'all';
  return {
    from: q.from,
    to: q.to,
    kinds,
    who,
    emp: q.cemp || null,
    cp: q.ccp === CAL_GENERAL && place !== 'task' ? null : q.ccp || null,
    rt: place === 'task' ? null : q.crt || null,
    cat: place === 'rep' ? null : q.ccat || null,
    over: q.cover === '1',
  };
}
