import { addDays } from '@buhuchet/domain';
import data from './landing-data.json';
import pics from './landing-pics.json';

/*
 * Окно «Как это выглядит» лендинга из spec/ (scripts/landing-data.mjs → landing-data.json): отчёты
 * demoDB.json, как `landDemo` прототипа, и номер версии платформы для подвала. Контрагенты и суммы
 * выдуманные (демо-организация), реальных данных на лендинге нет (ТЗ «Лендинг» → «Общий вид»). Числа
 * полосы цифр, цены и коды стран формы — из действующих справочников (`landingDicts`, `@buhuchet/api/web`).
 */

/**
 * Отчёт демо-организации: номер, контрагент, вид, срок, статус, дата сдачи, состояние (`open` — ещё не
 * сдан, `done` — сдан) и может ли остаться просрочкой на картинке (null — архивный контрагент).
 */
type DemoReportRow = [
  number,
  number,
  string,
  string,
  string,
  string | null,
  'open' | 'done' | '',
  boolean | null,
];

interface LandingData {
  /** Номер версии прототипа, с которым сверена копия spec/ («91»). */
  version: string;
  demo: {
    contractors: Record<string, string>;
    types: Record<string, string>;
    reports: DemoReportRow[];
  };
}

const DATA = data as unknown as LandingData;

/**
 * Версия платформы для подвала лендинга (прототип v91: «Версия N» без даты): номер версии прототипа, с
 * которым сверена копия spec/ (docs/deviations.md п. И-2).
 */
export const LANDING_VERSION = DATA.version;

/** Строка окна: `late` — просрочен, `soon` — срок впереди, `done` — сдан; этап — сколько точек горит. */
export interface DemoRow {
  kind: 'late' | 'soon' | 'done';
  contractor: string;
  type: string;
  due: string;
  status: string;
  stage: 1 | 2 | 3;
}

export interface DemoScreen {
  rows: DemoRow[];
  overdue: number;
  week: number;
  done: number;
}

interface DemoReport {
  cp: number;
  type: string;
  due: string;
  status: string;
  submitted: string | null;
  state: 'open' | 'done' | '';
}

/** Сколько просрочек остаётся на картинке и за сколько дней назад их срок (прототип landDemo, demoCalm). */
const LATE = 2;
const LATE_DAYS = 14;

/**
 * Демо-отчёты на сегодня (прототип demoCalm, доработки 22.12.2026, П2): данные выгружены осенью, без
 * правки они открываются сотнями просрочек. Отчёты с прошедшим сроком — сданы за 1–4 дня до срока,
 * остаются две свежие просрочки разных клиентов. Числа не случайные: в один день вид один и тот же.
 */
function calmReports(today: string): DemoReport[] {
  const past = DATA.demo.reports
    .filter((r) => r[7] !== null && r[6] === 'open' && r[3] < today)
    .sort((a, b) => (a[3] < b[3] ? 1 : a[3] > b[3] ? -1 : a[0] - b[0]));
  const from = addDays(today, -LATE_DAYS);
  const left = new Set<number>();
  const firms = new Set<number>();
  for (const r of past) {
    if (left.size >= LATE) break;
    if (!r[7] || r[3] < from || firms.has(r[1])) continue;
    left.add(r[0]);
    firms.add(r[1]);
  }
  const closed = new Set(past.filter((r) => !left.has(r[0])).map((r) => r[0]));
  return DATA.demo.reports.map(([id, cp, type, due, status, submitted, state]) =>
    closed.has(id)
      ? {
          cp,
          type,
          due,
          status: pics.status.done,
          submitted: addDays(due, -1 - (id % 4)),
          state: 'done' as const,
        }
      : { cp, type, due, status, submitted, state },
  );
}

/**
 * Окно «Отчёты» (прототип landDemo и landLook): плашки «Просрочено» (за последние 30 дней), «На этой
 * неделе», «Сдано за 30 дней» и строки разных клиентов — просроченная, две ближайшие и сданная.
 */
export function demoScreen(today: string): DemoScreen {
  const all = calmReports(today);
  const monthAgo = addDays(today, -30);
  const week = addDays(today, 7);
  const byDue = (a: DemoReport, b: DemoReport) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
  const open = all.filter((r) => r.state === 'open').sort(byDue);
  const late = open.filter((r) => r.due < today && r.due >= monthAgo);
  const next = open.filter((r) => r.due >= today);
  const sent = all.filter(
    (r) => r.state === 'done' && (r.submitted ?? '') >= monthAgo && (r.submitted ?? '') <= today,
  );
  const lists: [DemoRow['kind'], DemoReport[], number][] = [
    ['late', late.slice(-1), 1],
    ['soon', next, 2],
    // У одинаковых сроков — последний из списка: так их ставит сортировка прототипа.
    [
      'done',
      sent
        .filter((r) => r.due <= today)
        .reverse()
        .sort((a, b) => byDue(b, a)),
      1,
    ],
  ];
  const firms = new Set<number>();
  const rows: DemoRow[] = [];
  for (const [kind, list, count] of lists) {
    for (let i = 0; i < count; i += 1) {
      const r = list.find((x) => !firms.has(x.cp)) ?? list[i];
      if (!r) break;
      firms.add(r.cp);
      rows.push({
        kind,
        contractor: DATA.demo.contractors[String(r.cp)] ?? '',
        type: DATA.demo.types[r.type] ?? r.type,
        due: r.due,
        status: r.status,
        stage: kind === 'done' ? 3 : r.status === pics.status.work ? 2 : 1,
      });
    }
  }
  return {
    rows,
    overdue: late.length,
    week: next.filter((r) => r.due <= week).length,
    done: sent.length,
  };
}
