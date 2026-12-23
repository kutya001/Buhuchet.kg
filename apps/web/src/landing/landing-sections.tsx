import type { LandingDicts } from '@buhuchet/api/web';
import { formatDateRu, videoTime } from '@buhuchet/domain';
import type { LandingVideo } from '@buhuchet/shared';
import { BRAND_LOGO, Icon } from '@buhuchet/ui';
import {
  Fragment,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { UiTextKey } from '@buhuchet/domain';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { Art, Emblem, FeatureIcon, vars } from './landing-art';
import type { DemoRow, DemoScreen } from './landing-data';
import { reducedMotion } from './landing-fx';
import {
  clientsText,
  landingCalc,
  landingPriceView,
  monthsText,
  wholeSom,
  type LandingPrices,
} from './landing-price';

/*
 * Блоки лендинга (итоговый макет заказчика, 23.12.2026; прототип v215 modules/landing.js): пять плакатов,
 * «Было и стало», спираль отчётов, числа, кому подходит, возможности, как это выглядит, цена, как начать,
 * безопасность, герб, отзыв, вопросы, заявка и регистрация. Рисунки — landing-art.tsx, движение —
 * landing-blocks-fx.ts, стили — landing-page.css. Скрипт движения меняет блоки сам, поэтому `LandingMain`
 * рисуется один раз: своё состояние — только у цены и у «Зарегистрироваться».
 */

/** Адрес демо-версии (ТЗ «Демо-организация»: buhuchet.kg/demo). */
export const DEMO_HREF = '/demo';

/** Подложки рисунков (прототип `LX_SB`). */
const TINTS = [
  'hsl(202 45% 80%)',
  'hsl(10 62% 82%)',
  'hsl(42 78% 78%)',
  'hsl(152 30% 78%)',
] as const;
const tint = (i: number) => vars({ '--sb': TINTS[i % 4]! });

/**
 * Порядок функций (прототип `LAND_FTOP`, `LAND_FREST`): шесть главных (решение заказчика 18.11.2026),
 * остальные — в «Все функции».
 */
const FEATURES_TOP = [1, 2, 13, 4, 6, 8] as const;
const FEATURES_REST = [15, 16, 3, 5, 7, 10, 18, 14, 19, 9, 17, 11, 12] as const;
const FAQ = [1, 8, 9, 2, 3, 4, 5, 6, 7] as const;

/** Кнопка «Зарегистрироваться»: форма на странице и второй шаг в окне одновременно не открыты. */
export interface RegisterHandle {
  close(): void;
}

export interface LandingMainProps {
  screen: DemoScreen;
  dicts: Pick<LandingDicts, 'numbers' | 'prices'>;
  videos: readonly LandingVideo[];
  contacts: ReactNode;
  registerRef: Ref<RegisterHandle>;
  onLead: () => void;
  onVideo: (id: string) => void;
  /** Полная форма «Зарегистрироваться» — рисуется, когда её открыли. */
  registerForm: () => ReactNode;
}

export const LandingMain = memo(function LandingMain(props: LandingMainProps) {
  const t = useT();
  const price = useMemo(() => landingPriceView(props.dicts.prices, t), [props.dicts.prices, t]);
  const buttons = <LeadButtons t={t} onLead={props.onLead} />;
  return (
    <main className="lx">
      <Posters t={t} price={price} buttons={buttons} />
      <Change t={t} />
      <ReportSpiral t={t} />
      <Stats t={t} numbers={props.dicts.numbers} />
      <Section id="who" title={t('land.who.title')}>
        <div className="lx-g3 lx-whg">
          {([1, 2, 3] as const).map((n, i) => (
            <div key={n} className={`lx-card lx-wh lx-w${i}`}>
              <div className="lx-tile">
                <Art name="who" n={i} />
              </div>
              <b>{t(`land.who.${n}.t`)}</b>
              <p>{t(`land.who.${n}.d`)}</p>
            </div>
          ))}
        </div>
      </Section>
      <Band id="features" title={t('land.feat.title')}>
        <Features t={t} list={FEATURES_TOP} from={0} id="lx-f6" />
        <details className="lx-more">
          <summary>{t('land.feat.all', { число: FEATURES_REST.length })}</summary>
          <Features t={t} list={FEATURES_REST} from={FEATURES_TOP.length} />
        </details>
      </Band>
      <Look t={t} screen={props.screen} videos={props.videos} onVideo={props.onVideo} />
      <Price prices={props.dicts.prices} />
      <Band id="start" title={t('land.start.title')}>
        <Art name="way" />
        <ol className="lx-steps lx-s7">
          {([1, 2, 3, 4] as const).map((n, i) => (
            <li key={n} className="lx-card" style={vars({ '--k': i })}>
              <div className="lx-tile">
                <Art name="st" n={i} />
              </div>
              <b>{t(`land.start.${n}.t`)}</b>
              <span>{t(`land.start.${n}.d`)}</span>
            </li>
          ))}
        </ol>
      </Band>
      <Security t={t} />
      <section className="lx-wrap lx-sec" id="lp-emb">
        <div className="lx-emb lx-e9" id="lx-e9">
          <div>
            <Emblem t={t} />
          </div>
          <div>
            <h2>{t('land.emb.title')}</h2>
            <ul>
              {([1, 2, 3] as const).map((n, i) => (
                <li key={n}>
                  <button type="button" aria-pressed="false">
                    <Art name="sym" n={i} />
                    <span>
                      <b>{t(`land.emb.${n}.t`)}</b>
                      <span>{t(`land.emb.${n}.d`)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <Trust t={t} />
      <section className="lx-wrap lx-sec" id="lp-faq">
        <div className="lx-fq8">
          <div className="lx-fqa">
            <h2>{t('land.faq.title')}</h2>
            <div className="lx-tile" id="lx-fqt" style={tint(1)}>
              <Art name="faq" />
            </div>
          </div>
          <div className="lx-fql">
            {FAQ.map((n, i) => (
              <details key={n} className="lx-ac" open={i === 0}>
                <summary>
                  <i className="lx-q" aria-hidden="true">
                    <b>?</b>
                    <b>!</b>
                  </i>
                  {t(`land.faq.${n}.q`)}
                </summary>
                <p>{t(`land.faq.${n}.a`, price.vars)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
      {/* Короткая заявка — окном поверх страницы; «Зарегистрироваться» раскрывает полную форму на месте. */}
      <section className="lx-last lx-l8" id="lp-lead">
        <div className="lx-wrap">
          <div className="lx-ban" style={tint(2)}>
            <div>
              <h2>{t('land.lead.title')}</h2>
              <p className="lx-sub">{t('land.lead.sub')}</p>
              {buttons}
            </div>
            <Art name="lead" />
          </div>
          {props.contacts ? (
            <div className="lx-cts" aria-label={t('land.c.title')} role="group">
              {props.contacts}
            </div>
          ) : null}
          <Register ref={props.registerRef} form={props.registerForm} />
        </div>
      </section>
    </main>
  );
});

function LeadButtons({ t, onLead }: { t: Translate; onLead: () => void }) {
  return (
    <div className="lx-btns">
      <button type="button" className="lx-btn" onClick={onLead}>
        {t('land.btn.lead')}
      </button>
      <a href={DEMO_HREF} className="lx-btn lx-alt">
        {t('land.btn.demo')}
      </a>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="lx-wrap lx-sec" id={`lp-${id}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Band({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="lx-band" id={`lp-${id}`}>
      <div className="lx-wrap">
        <h2>{title}</h2>
        {children}
      </div>
    </section>
  );
}

/** Заголовок плаката: слова встают по одному, программа экранного чтения читает его целиком. */
function Words({ as: Tag, text }: { as: 'h1' | 'h2'; text: string }) {
  return (
    <Tag aria-label={text}>
      {text.split(' ').map((w, i) => (
        <Fragment key={i}>
          {i ? ' ' : ''}
          <span className="lx-w" aria-hidden="true" style={vars({ '--i': i })}>
            {w}
          </span>
        </Fragment>
      ))}
    </Tag>
  );
}

function Posters({
  t,
  price,
  buttons,
}: {
  t: Translate;
  price: ReturnType<typeof landingPriceView>;
  buttons: ReactNode;
}) {
  const coin = { цена: price.price, первая: price.firstPrice, первый: String(price.first) };
  return (
    <div className={`lx-ps${price.first ? '' : ' lx-nofirst'}`}>
      {([1, 2, 3, 4, 5] as const).map((n, i) => (
        <section key={n} className={`lx-${'abcde'[i]}`} id={i ? undefined : 'lp-hero'}>
          <div className="lx-wrap lx-pw">
            <div>
              <Words as={i ? 'h2' : 'h1'} text={t(`land.p${n}.t`, price.vars)} />
              <p>
                {t(`land.p${n}.d`, price.vars)}
                {n === 5 && price.first ? ` ${t('land.p5.first', price.vars)}` : ''}
              </p>
              {n === 1 || n === 5 ? buttons : null}
            </div>
            {n === 5 ? (
              <Art name="p" n={i} label={t('land.p5.aria', price.vars)} fill={coin} />
            ) : (
              <Art name="p" n={i} />
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

/*
 * «Было и стало»: стол с бумажками и готовый список под ползунком. Фирмы и записи выдуманные — это часть
 * картинки, как надписи внутри рисунков, поэтому не в словаре.
 */
const NOW_LIST = [
  ['НДС, «Ала-Тоо Трейд»', 'g', 'Сдан'],
  ['Соцфонд, «Альфа»', 'g', 'Сдан'],
  ['НДС, «Нур Логистик»', 'y', 'Через 3 дня'],
  ['НсП, «Стройсервис»', 'r', 'Просрочен'],
] as const;
/** Таблица на столе: `!` в начале — обведено красным. */
const WAS_TABLE = [
  ['Клиент', 'НДС', 'СФ', 'НсП'],
  ['Ала-Тоо', 'ок', '?', '!нет'],
  ['Нур Лог.', '!???', 'ок', 'ок'],
  ['Стройс.', 'ок', '!когда', '?'],
  ['Альфа', '?', 'ок', 'ок'],
] as const;
const WAS_NOTES = [
  ['y', 4, 9, 132, -8, 'НДС до 25!!!'],
  ['k', 6, 50, 140, 6, 'Позвонить Нурлану, сдал?'],
  ['g', 28, 62, 138, -5, 'Чек от «Альфа» где-то в телефоне'],
  ['y', 58, 50, 132, 9, 'Соцфонд спросить у Айгуль'],
  ['k', 64, 12, 126, 4, 'Кто платил налог?'],
] as const;

function Change({ t }: { t: Translate }) {
  return (
    <section className="lx-ba" id="lp-change">
      <div className="lx-wrap">
        <h2>{t('land.change.title')}</h2>
      </div>
      <div className="lx-st" id="lx-st">
        <div className="lx-side lx-now" aria-hidden="true">
          <div className="lx-box">
            <div className="lx-msg lx-card">
              <b>Через 3 дня срок</b>НДС, «Нур Логистик»
            </div>
            <ul className="lx-list lx-card">
              {NOW_LIST.map(([text, tone, status]) => (
                <li key={text}>
                  {text}
                  <span className={`lx-pill lx-${tone}`}>{status}</span>
                </li>
              ))}
            </ul>
          </div>
          <b className="lx-tag">{t('land.change.now')}</b>
        </div>
        <div className="lx-side lx-was" aria-hidden="true">
          <div className="lx-box">
            <div
              className="lx-p lx-sheet"
              style={{ left: '17%', top: '14%', transform: 'rotate(-4deg)' }}
            >
              <table>
                <tbody>
                  {WAS_TABLE.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, i) => (
                        <td key={i} className={cell.startsWith('!') ? 'lx-r' : undefined}>
                          {cell.replace(/^!/, '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {WAS_NOTES.map(([tone, left, top, width, turn, text]) => (
              <div
                key={text}
                className={`lx-p lx-${tone}`}
                style={{
                  left: `${left}%`,
                  top: `${top}%`,
                  width,
                  transform: `rotate(${turn}deg)`,
                }}
              >
                {text}
              </div>
            ))}
            <div className="lx-cup" style={{ left: '82%', top: '40%' }} />
          </div>
          <b className="lx-tag">{t('land.change.was')}</b>
        </div>
        <div className="lx-line">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="32" fill="var(--b-blue)" />
            <path
              d="M24 22L14 32l10 10M40 22l10 10-10 10"
              stroke="#fff"
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <input
          type="range"
          id="lx-rg0"
          min="0"
          max="100"
          defaultValue="50"
          aria-label={t('land.change.aria')}
        />
      </div>
      <div className="lx-wrap">
        <div className="lx-ch4">
          {([1, 2, 3, 4] as const).map((n, i) => (
            <div
              key={n}
              className="lx-card lx-cg"
              style={vars({ '--dl': `${-0.9 * i}s`, '--sb': TINTS[i]! })}
            >
              <div className="lx-tile">
                <Art name="chg" n={i} />
                <span className="lx-tg lx-tg1" aria-hidden="true">
                  {t('land.change.was')}
                </span>
                <span className="lx-tg lx-tg2" aria-hidden="true">
                  {t('land.change.now')}
                </span>
              </div>
              <p className="lx-cw">
                <span className="lx-vh">{t('land.change.was')}: </span>
                {t(`land.change.${n}.a`)}
              </p>
              <p className="lx-cn2">
                <span className="lx-vh">{t('land.change.now')}: </span>
                {t(`land.change.${n}.b`)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Спираль отчётов: точки и подпись ставит скрипт (`spiral` в landing-blocks-fx). */
function ReportSpiral({ t }: { t: Translate }) {
  const legend = t('land.sp.legend').split('|');
  return (
    <section className="lx-wrap lx-spi" id="lp-reports">
      <div>
        <h2>{t('land.sp.title')}</h2>
        <p className="lx-sub">{t('land.sp.sub')}</p>
        <div className="lx-lg">
          {['g', 'r', 'y', ''].map((c, i) => (
            <span key={i} className={`lx-pill${c ? ` lx-${c}` : ''}`}>
              {(legend[i] ?? '').trim()}
            </span>
          ))}
        </div>
      </div>
      <div className="lx-pic">
        <svg
          id="lx-sp"
          viewBox="68 78 464 464"
          tabIndex={0}
          role="slider"
          aria-label={t('land.sp.aria')}
          aria-valuemin={1}
          aria-valuemax={74}
          aria-valuenow={1}
        />
        <p className="lx-cap lx-card" id="lx-cap" />
      </div>
    </section>
  );
}

/** Число барабанами, как в счётчике: каждая цифра прокручивается до своей (прототип lxReel). */
function Reel({ n }: { n: number }) {
  return (
    <b className="lx-reel" role="img" aria-label={String(n)}>
      {[...String(n)].map((d, c) => (
        <span key={c} aria-hidden="true">
          <i style={vars({ '--n': 9 + 3 * c, '--c': c })}>
            {Array.from({ length: 10 + 3 * c }, (_, j) => (
              <em key={j}>{(Number(d) + j) % 10}</em>
            ))}
          </i>
        </span>
      ))}
    </b>
  );
}

function Stats({ t, numbers }: { t: Translate; numbers: LandingDicts['numbers'] }) {
  const items: [ReactNode, UiTextKey][] = [
    [<Reel key="types" n={numbers.reportTypes} />, 'land.stats.types'],
    [<Reel key="regimes" n={numbers.regimes} />, 'land.stats.regimes'],
    [<b key="remind">{t('land.stats.remind.n')}</b>, 'land.stats.remind'],
    [<b key="cal">{t('land.stats.cal.n')}</b>, 'land.stats.cal'],
  ];
  return (
    <section className="lx-n8" aria-label={t('land.stats.aria')}>
      <div className="lx-wrap lx-n8g">
        {items.map(([number, key], i) => (
          <div key={key} className="lx-nm lx-card">
            <div className="lx-tile" style={tint(i)}>
              <Art name="num" n={i} />
            </div>
            <div>
              {number}
              <p>{t(key)}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Список функций слева, сцена выбранной функции справа; на телефоне сцена — внутри раскрытой строки. */
function Features({
  t,
  list,
  from,
  id,
}: {
  t: Translate;
  list: typeof FEATURES_TOP | typeof FEATURES_REST;
  /** Номер первой сцены в файле рисунков: они идут в порядке показа. */
  from: number;
  id?: string;
}) {
  return (
    <div className="lx-fx2">
      <div className="lx-f6" id={id}>
        {list.map((n, i) => (
          <details
            key={n}
            className="lx-ac"
            data-feature={n}
            open={i === 0}
            style={id ? undefined : tint(i)}
          >
            <summary>
              <span className="lx-fi">
                <FeatureIcon n={n} />
              </span>
              {t(`land.feat.${n}.t`)}
            </summary>
            <p>{t(`land.feat.${n}.d`)}</p>
            <div className="lx-mst" aria-hidden="true">
              <Art name="fe" n={from + i} />
            </div>
          </details>
        ))}
      </div>
      <div className="lx-stg" aria-hidden="true">
        {list.map((n, i) => (
          <Art key={n} name="fe" n={from + i} className="lx-scn" />
        ))}
      </div>
    </div>
  );
}

const ROW_TONE: Record<DemoRow['kind'], 'r' | 'y' | 'g'> = { late: 'r', soon: 'y', done: 'g' };

/** Окно «Отчёты»: просроченный, два ближайших и сданный отчёт демо-организации; под ним — видео. */
function Look({
  t,
  screen,
  videos,
  onVideo,
}: {
  t: Translate;
  screen: DemoScreen;
  videos: readonly LandingVideo[];
  onVideo: (id: string) => void;
}) {
  const chips: [DemoRow['kind'], UiTextKey, number][] = [
    ['late', 'land.shot.pl.overdue', screen.overdue],
    ['soon', 'land.shot.pl.week', screen.week],
    ['done', 'land.shot.pl.done', screen.done],
  ];
  return (
    <Section id="look" title={t('land.shots.title')}>
      <div className="lx-desk" id="lx-desk">
        <i className="lx-fo lx-f1" />
        <i className="lx-fo lx-f2" />
        <i className="lx-fo lx-f3" />
        <div className="lx-win lx-app lx-card" id="lx-app">
          <div className="lx-wt">
            <svg className="logo" viewBox={BRAND_LOGO.viewBox} aria-hidden="true" focusable="false">
              <path className="lg-sp" d={BRAND_LOGO.spiral} />
              <path className="lg-l" transform={BRAND_LOGO.b.transform} d={BRAND_LOGO.b.d} />
              <path className="lg-l" transform={BRAND_LOGO.u.transform} d={BRAND_LOGO.u.d} />
            </svg>
            {t('land.shot.title')}
          </div>
          <div className="lx-wb">
            <div className="lx-pl">
              {chips.map(([kind, key, n]) => (
                <button
                  key={kind}
                  type="button"
                  className={`lx-${ROW_TONE[kind]}`}
                  data-f={kind}
                  aria-pressed="false"
                >
                  {t(key)}
                  <b>{n}</b>
                </button>
              ))}
            </div>
            <div className="lx-tb">
              <div className="lx-row lx-h">
                <span>{t('land.shot.col.cp')}</span>
                <span>{t('land.shot.col.report')}</span>
                <span>{t('land.shot.col.due')}</span>
                <span>{t('land.shot.col.status')}</span>
              </div>
              {screen.rows.map((r, i) => (
                <div
                  key={i}
                  className={`lx-row${r.kind === 'late' ? ' lx-r' : ''}`}
                  data-k={r.kind}
                  style={vars({ '--d': i })}
                >
                  <b>{r.contractor}</b>
                  <span className="lx-t">{r.type}</span>
                  <span className="lx-d">{formatDateRu(r.due)}</span>
                  {/* Этап отчёта точками: 1 — к сдаче, 2 — в работе, 3 — сдан (прототип lxStage). */}
                  <span className={`lx-s lx-${['k', 'b', 'g'][r.stage - 1]}`}>
                    {[1, 2, 3].map((k) => (
                      <i key={k} className={k <= r.stage ? 'lx-on' : undefined} />
                    ))}
                    {r.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="lx-tst" id="lx-tst" aria-hidden="true">
          <Icon name="tg" className="ic" />
          <span />
        </div>
        <Art name="cur" />
      </div>
      {videos.length ? (
        <div className="lx-vids">
          {videos.map((v) => (
            <button
              key={v.id}
              type="button"
              className="lx-card lx-vid"
              data-lp-vid={v.id}
              onClick={() => onVideo(v.id)}
            >
              <i>
                <svg viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M3 1l13 8-13 8z" />
                </svg>
              </i>
              <span>
                {v.title}
                <small>{videoTime(v.duration)}</small>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </Section>
  );
}

/** Верх `j`-й монеты столбика. */
const coinY = (j: number) => 150 - 6 * j;

/**
 * Цена (прототип landPriceSec, landFxPrice): столбики монет по срокам оплаты (20 монет — полная цена) и
 * подсчёт на свою фирму. Сумма «докручивается» за полсекунды.
 */
function Price({ prices }: { prices: LandingPrices }) {
  const t = useT();
  const view = useMemo(() => landingPriceView(prices, t), [prices, t]);
  const [plan, setPlan] = useState(0);
  const [clients, setClients] = useState(view.example);
  const calc = landingCalc(prices, plan, clients);
  const seat = view.plans[plan]?.seat ?? prices.seat;
  const shown = useCountUp(calc?.monthly ?? 0);
  const big = useCountUp(seat);
  const term = calc ? monthsText(calc.months, t) : '';
  const hop = (button: HTMLElement, i: number) => {
    setPlan(i);
    button.classList.remove('lx-hop');
    void button.getBoundingClientRect();
    button.classList.add('lx-hop');
  };
  return (
    <Section id="price" title={t('land.price.title')}>
      <div className="lx-prc">
        <div className="lx-card">
          <p className="lx-big">
            <span id="lx-bigp">
              {big === seat ? (view.plans[plan]?.price ?? view.price) : wholeSom(big)}
            </span>{' '}
            <small>сом</small>
          </p>
          <p className="lx-k">{t('land.price.unit')}</p>
          <ul className="lx-ck2">
            {(['first', 'all', 'pack'] as const)
              .filter((k) => k !== 'first' || view.first)
              .map((k) => (
                <li key={k}>
                  <Icon name="check" className="ic" />
                  <span>{t(`land.price.${k}`, view.vars)}</span>
                </li>
              ))}
          </ul>
        </div>
        {calc ? (
          <>
            <div className="lx-card lx-trs">
              <h3>{t('land.price.terms')}</h3>
              <div
                className="lx-cts2"
                role="group"
                aria-label={t('land.price.aria')}
                style={vars({ '--q': view.plans.length })}
              >
                {view.plans.map((k, n) => (
                  <button
                    key={n}
                    type="button"
                    className="lx-ct"
                    aria-pressed={n === plan}
                    onClick={(e) => hop(e.currentTarget, n)}
                  >
                    <b>
                      {k.price} <small>сом</small>
                    </b>
                    <svg viewBox="0 0 80 164" aria-hidden="true">
                      {k.coins < 20 ? (
                        <path
                          className="lx-gh"
                          d={`M8 ${coinY(k.coins - 1)}V${coinY(19)}a32 9 0 0 1 64 0V${coinY(k.coins - 1)}M8 ${coinY(19)}a32 9 0 0 0 64 0`}
                        />
                      ) : null}
                      {Array.from({ length: k.coins }, (_, j) => (
                        <ellipse
                          key={j}
                          className="lx-c"
                          style={vars({ '--i': j, '--n': n })}
                          cx="40"
                          cy={coinY(j)}
                          rx="32"
                          ry="9"
                          fill={j % 2 ? 'var(--b-yellow)' : 'hsl(38 75% 42%)'}
                        />
                      ))}
                    </svg>
                    <span>{k.name}</span>
                    <em>{k.discount ? `−${k.discount} %` : '\u00a0'}</em>
                  </button>
                ))}
              </div>
            </div>
            <div className="lx-card lx-calc">
              <label htmlFor="lx-cln">
                {t('land.calc.q')} <b id="lx-cl">{clients}</b>
              </label>
              <input
                type="range"
                id="lx-cln"
                min="1"
                max="150"
                value={clients}
                aria-valuetext={clientsText(clients, t)}
                onChange={(e) => setClients(Number(e.target.value))}
              />
              <div className="lx-sum">
                <p>
                  <b id="lx-s1">{t('land.calc.sum', { сумма: wholeSom(shown) })}</b>
                  <span id="lx-s2">
                    {t(calc.months > 1 ? 'land.calc.packs' : 'land.calc.pack', {
                      пакет: calc.pack,
                      сумма: wholeSom(calc.total),
                      срок: term,
                    })}
                    {view.first ? ` ${t('land.calc.note')}` : ''}
                  </span>
                </p>
                <p className="lx-g" id="lx-sv">
                  {calc.saved
                    ? t('land.calc.save', { сумма: wholeSom(calc.saved), срок: term })
                    : ''}
                </p>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </Section>
  );
}

/** Число плавно доходит до нового значения за 450 мс; с «уменьшить движение» — сразу. */
function useCountUp(to: number): number {
  const [shown, setShown] = useState(to);
  const now = useRef(to);
  useEffect(() => {
    const from = now.current;
    if (from === to) return;
    const instant = reducedMotion();
    const t0 = performance.now();
    let raf = requestAnimationFrame(function step(time) {
      const q = instant ? 1 : Math.min(1, Math.max(0, (time - t0) / 450));
      now.current = q === 1 ? to : from + (to - from) * (1 - (1 - q) ** 3);
      setShown(now.current);
      if (q < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return shown;
}

/** Цвета пяти слоёв щита: цвет и светлая ли на нём цифра. */
const LAYERS = [
  ['var(--b-blue)', true],
  ['var(--b-yellow)', false],
  ['var(--b-red)', false],
  ['var(--b-green)', true],
  ['hsl(21 75% 62%)', false],
] as const;

/** Безопасность: пять уровней — пять слоёв щита. */
function Security({ t }: { t: Translate }) {
  return (
    <section className="lx-wrap lx-sec" id="lp-security">
      <div className="lx-sq8">
        <div>
          <h2>{t('land.sec.title')}</h2>
          <p className="lx-sub">{t('land.sec.short')}</p>
          <ol className="lx-lvl" id="lx-lvl">
            {LAYERS.map(([color, light], i) => (
              <li key={i}>
                <button type="button" aria-pressed={i === 0}>
                  <i
                    style={vars({
                      '--c': color,
                      '--ct': light ? 'hsl(36 38% 98%)' : 'hsl(31 45% 20%)',
                    })}
                  >
                    {i + 1}
                  </i>
                  <span>{t(`land.sec.${(i + 1) as 1 | 2 | 3 | 4 | 5}`)}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="lx-tile" id="lx-shl" style={tint(0)}>
          <Art name="shield" />
        </div>
      </div>
    </section>
  );
}

/** Отзыв фирмы (доработки 22.12.2026, П12): пока текст в «Локализации» пустой, блока на странице нет. */
function Trust({ t }: { t: Translate }) {
  const quote = t('land.trust.quote').trim();
  const who = t('land.trust.who').trim();
  if (!quote) return null;
  return (
    <Section id="trust" title={t('land.trust.title')}>
      <figure className="lx-card lx-quote">
        <blockquote>{quote}</blockquote>
        {who ? <figcaption>{who}</figcaption> : null}
      </figure>
    </Section>
  );
}

/** «Зарегистрироваться» — полная заявка сразу, раскрывается на месте (прототип landRegToggle). */
function Register({ ref, form }: { ref: Ref<RegisterHandle>; form: () => ReactNode }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Свёрнутая кнопкой форма остаётся с введённым; второй шаг в окне её убирает.
  const [mounted, setMounted] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      close() {
        setOpen(false);
        setMounted(false);
      },
    }),
    [],
  );
  useEffect(() => {
    if (!open) return;
    const instant = reducedMotion();
    const timer = window.setTimeout(
      () => box.current?.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'start' }),
      instant ? 0 : 320,
    );
    return () => window.clearTimeout(timer);
  }, [open]);
  return (
    <>
      <div className="lx-ban lx-b2" id="lp-register" style={tint(0)}>
        <div>
          <h2>{t('land.reg.title')}</h2>
          <p className="lx-sub">{t('land.reg.sub')}</p>
          <button
            type="button"
            className="lx-btn"
            data-lp-reg=""
            aria-expanded={open}
            aria-controls="lx-rgw"
            onClick={() => {
              setMounted(true);
              setOpen((o) => !o);
            }}
          >
            {t(open ? 'land.btn.reg.x' : 'land.btn.reg')}
          </button>
        </div>
        <Art name="reg" />
      </div>
      <div ref={box} className={`lx-rgw${open ? ' lx-op' : ''}`} id="lx-rgw">
        <div inert={!open}>
          <div id="lx-rgb">{mounted ? form() : null}</div>
        </div>
      </div>
    </>
  );
}
