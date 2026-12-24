import {
  landingNumbers,
  landingPrices,
  landingVideoRecords,
  phoneCodeList,
  type Db,
  type LandingPrices,
  type PhoneCodeRecord,
  type VideoRecord,
} from '@buhuchet/db';
import type { LandingVideo } from '@buhuchet/shared';

/**
 * Справочники лендинга для гостя: числа полосы цифр, цены, коды стран поля «Телефон» формы заявки и видео
 * блока «Видео о Buhuchet.kg» (прототип v79 `vidLand`).
 */
export interface LandingDicts {
  numbers: { reportTypes: number; regimes: number };
  /** Цена за клиента, скидки за срок и первый месяц — «Цены и реквизиты» платформы (прототип v215 landPrice). */
  prices: LandingPrices;
  codes: PhoneCodeRecord[];
  videos: LandingVideo[];
}

/** Справочники лендинга сверяются с базой не чаще раза в минуту: наплыв гостей базу не нагружает. */
export const LANDING_DICTS_TTL_MS = 60_000;

/** Сколько главная страница ждёт ответа базы: дольше гость ждать не должен (docs/decisions.md п. О-109). */
export const LANDING_DICTS_WAIT_MS = 5_000;

/** Ответ базы или ошибка, если она молчит дольше `ms` (сам запрос не прерывается). */
function answerWithin<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`справочники лендинга: база не ответила за ${ms} мс`)),
      ms,
    );
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Справочники для лендинга (прототип modules/landing.js: `landNums` и поле «Телефон» формы): числа
 * полосы цифр — действующие виды отчётов и режимы налогообложения, коды стран — справочник «Коды стран
 * телефонов», тот же, по которому сервер проверяет номер заявки. Справочники платформы общие и без
 * организации: читаются без входа, как в `POST /api/leads`. Хранятся в памяти не дольше `ttlMs`
 * (ТЗ: лендинг без обращения к базе на каждое открытие, числа не устаревают). База ответила ошибкой или
 * молчит дольше `waitMs` — страница открывается с прежними справочниками, следующая попытка — через
 * `ttlMs`; прежних ещё нет — ошибка, и следующее открытие спросит базу снова.
 */
export function landingDictsLoader(
  load: () => Promise<LandingDicts>,
  { ttlMs = LANDING_DICTS_TTL_MS, waitMs = LANDING_DICTS_WAIT_MS } = {},
): (now?: number) => Promise<LandingDicts> {
  let cached: { at: number; value: Promise<LandingDicts> } | undefined;
  let last: LandingDicts | undefined;
  return (now = Date.now()) => {
    if (cached && now - cached.at < ttlMs) return cached.value;
    const value = answerWithin(load(), waitMs).then(
      (fresh) => (last = fresh),
      (err: unknown) => {
        if (last) return last;
        if (cached === entry) cached = undefined;
        throw err;
      },
    );
    const entry = { at: now, value };
    cached = entry;
    return value;
  };
}

/** Видео для лендинга: без ключей хранилища и статистики — только что показать гостю. */
export function landingVideoOf(v: VideoRecord): LandingVideo {
  return {
    id: v.id,
    title: v.title,
    kind: v.kind as LandingVideo['kind'],
    source: v.source as LandingVideo['source'],
    ytId: v.source === 'yt' ? v.ytId : null,
    duration: v.duration,
    description: v.description,
    module: v.module,
    cover: v.coverKey !== null,
  };
}

/** Чтение справочников лендинга из базы (роль приложения, без контекста организации). */
export async function readLandingDicts(db: Db): Promise<LandingDicts> {
  const [numbers, prices, codes, videos] = await Promise.all([
    landingNumbers(db),
    landingPrices(db),
    phoneCodeList(db),
    landingVideoRecords(db),
  ]);
  return { numbers, prices, codes, videos: videos.map(landingVideoOf) };
}
