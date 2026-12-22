import {
  initials,
  SITE_FIXED_BLOCKS,
  SITE_HEIGHT_MAX,
  SITE_HEIGHT_MIN,
  SITE_LIMITS,
  siteAnimationOf,
  siteBlockWidth,
  siteButtonHref,
  siteButtonShown,
  siteGisUrl,
  siteMapAddress,
  siteMenu,
  siteModeOf,
  sitePointOf,
  siteRouteUrl,
  siteRows,
  siteStatNumber,
  siteYoutubeEmbed,
  siteYoutubeId,
  type SiteBlockKind,
  type SiteButtonKind,
  type SiteOrgFacts,
  type SitePhotoShape,
  type SitePoint,
  type SiteSnapLike,
  type Translate,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteBlock, SiteButton, SiteSnapshot } from '@buhuchet/shared';
import { ICONS, type IconName } from '@buhuchet/ui';
import type { ComponentType, CSSProperties, JSX, ReactNode } from 'react';

/*
 * Сборка страницы сайта организации из снимка (доработки 20.12.2026, сайт П2–П6; прототип v212–v214
 * modules/site.js: stBlock, stSec, stRows, stHtml, stBtn). Одна разметка для посетителя (`pub`), редактора
 * (`edit`: тексты правятся прямо на странице) и просмотра шаблона (`prev`). Всё, что ввела организация,
 * выводится как текст (React экранирует); своего кода и вставок нет. Адрес кнопки связи собирает платформа
 * (`siteButtonHref`): неверная ссылка на страницу не попадает. Ролик — обложка, проигрыватель youtube-nocookie
 * только после нажатия; карта — своя, на плитках OpenStreetMap (`Map`).
 * Без хуков: состояние (какой ролик запущен, выбранный блок) приходит снаружи.
 */

export type SiteMode = 'pub' | 'edit' | 'prev';

/** Данные «Основного» для страницы: название, логотип (адрес картинки) и то, что берут кнопки и карта. */
export interface SiteRenderOrg extends SiteOrgFacts {
  name: string;
  logo: string | null;
}

type TextTag = 'h1' | 'h2' | 'p' | 'b' | 'span' | 'blockquote' | 'figcaption';

/** Части редактора, которые встают в разметку страницы (поле текста, значок, «Добавить», ручки блока). */
export interface SiteEditParts {
  Text: ComponentType<{
    block: string;
    path: string;
    tag: TextTag;
    className: string;
    placeholder: string;
    value: string;
  }>;
  IconPick: ComponentType<{ block: string; index: number; name: string }>;
  Add: ComponentType<{ block: string; label: string }>;
  Controls: ComponentType<{ block: SiteBlock; width: number }>;
}

export interface SiteViewProps {
  snap: SiteSnapshot;
  org: SiteRenderOrg;
  t: Translate;
  mode: SiteMode;
  /** Фото полки или опубликованной копии: адрес и форма; нет — null. */
  photo: (id: string | null | undefined) => { url: string; shape: SitePhotoShape } | null;
  /** Фото профиля сотрудника для карточки «Команды» без своего фото (v214 П6); нет — null. */
  memberPhoto: (blockId: string, index: number, item: TeamItem) => string | null;
  /** Обложка ролика (своя копия); нет — заставка. */
  cover: (videoId: string) => string | null;
  /** «Написать нам» и «Кабинет клиента» скрыты (неоплата, выключено администратором, этап 1 без обращений). */
  formsOff?: boolean;
  /** «Написать нам» выключил администратор платформы — пояснение в редакторе. */
  writesOffByAdmin?: boolean;
  /** Запущенные ролики: «<блок>|<ролик>». */
  play?: ReadonlySet<string>;
  selected?: string | null;
  /** Узкая колонка «Телефон» в редакторе. */
  mobile?: boolean;
  /** Анимации в редакторе («Анимация»). */
  anim?: boolean;
  edit?: SiteEditParts;
  Map?: ComponentType<{ pt: SitePoint; mode: SiteMode; label: string }>;
}

export type TeamItem = Extract<SiteBlock, { k: 'team' }>['items'][number] & { empPh?: boolean };

/** Значок программы (набор `ICONS`, как `ic()` прототипа); неизвестное имя — пустой значок. */
export function SiteIcon({ name, sm }: { name: string; sm?: boolean }) {
  const body = Object.hasOwn(ICONS, name) ? ICONS[name as IconName] : '';
  return (
    <svg
      className={sm ? 'ic sm' : 'ic'}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      // Содержимое — постоянная строка из набора значков программы, не данные организации.
      dangerouslySetInnerHTML={{ __html: body }}
    />
  );
}

/** Подпись кнопки связи: своя или по виду. */
export const siteButtonCaption = (b: Pick<SiteButton, 'k' | 'cap'>, t: Translate): string =>
  b.cap || t(`site.btn.${b.k}` as UiTextKey);

const BUTTON_ICONS: Record<SiteButtonKind, IconName> = {
  call: 'phone',
  wa: 'chat',
  tg: 'tg',
  mail: 'mail',
  gis: 'pin',
  ig: 'image',
  fb: 'users',
  tt: 'film',
  yt: 'play',
  web: 'globe',
};
export const siteButtonIcon = (k: SiteButtonKind): IconName => BUTTON_ICONS[k];

const isFixed = (k: SiteBlockKind) => (SITE_FIXED_BLOCKS as readonly string[]).includes(k);
const SEC_CLASS: Partial<Record<SiteBlockKind, string>> = {
  head: 'st-head',
  hero: 'st-hero',
  foot: 'st-foot',
};
const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
const ORG_FORM = /^(ОсОО|ИП|ОАО|ЗАО)\s+/;

interface Ctx extends SiteViewProps {
  noPhoto: boolean;
  shown: SiteButton[];
  snapLike: SiteSnapLike;
}

/** Поле текста блока: у посетителя — текст (пусто — ничего), в редакторе — правка прямо на странице. */
function Txt({
  c,
  b,
  path,
  tag,
  className,
  ph,
}: {
  c: Ctx;
  b: SiteBlock;
  path: string;
  tag: TextTag;
  className: string;
  ph: UiTextKey;
}) {
  const v = path
    .split('.')
    .reduce<unknown>((a, k) => (a == null ? a : (a as Record<string, unknown>)[k]), b);
  const value = v == null ? '' : String(v);
  if (c.mode === 'edit' && c.edit) {
    const E = c.edit.Text;
    return (
      <E
        block={b.id}
        path={path}
        tag={tag}
        className={className}
        placeholder={c.t(ph)}
        value={value}
      />
    );
  }
  if (!value) return null;
  const Tag = tag as keyof JSX.IntrinsicElements;
  return <Tag className={className || undefined}>{value}</Tag>;
}

function Photo({
  c,
  id,
  shape,
  className = '',
  alt = '',
}: {
  c: Ctx;
  id: string | null | undefined;
  shape?: SitePhotoShape;
  className?: string;
  alt?: string;
}) {
  const p = c.photo(id);
  if (!p) return null;
  return (
    <div className={cx('st-img', `st-${shape ?? p.shape}`, className)}>
      <img src={p.url} alt={alt} loading="lazy" decoding="async" />
    </div>
  );
}

/** Кнопка связи (`stBtn`): «Позвонить» у посетителя — окно с номером на ПК, набор на телефоне. */
function Btn({ c, b, cls = '' }: { c: Ctx; b: SiteButton; cls?: string }) {
  const href = siteButtonHref(b, c.snapLike, c.org);
  if (!href || b.off) return null;
  const only = cls.includes('st-ico');
  const cap = siteButtonCaption(b, c.t);
  const body = (
    <>
      <SiteIcon name={siteButtonIcon(b.k)} />
      {only ? null : <span>{cap}</span>}
    </>
  );
  if (b.k === 'call' && c.mode === 'pub') {
    return (
      <button
        type="button"
        className={cx('st-cb', cls)}
        data-st-call={b.id}
        data-tel={href}
        title={cap}
        aria-label={only ? cap : undefined}
      >
        {body}
      </button>
    );
  }
  const pub = c.mode === 'pub';
  const ext = /^https:/.test(href);
  return (
    <a
      className={cx('st-cb', cls)}
      href={pub ? href : '#'}
      {...(pub && ext ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      data-st-a=""
      title={cap}
      aria-label={only ? cap : undefined}
    >
      {body}
    </a>
  );
}

function Items<T>({
  c,
  b,
  items,
  render,
  add,
}: {
  c: Ctx;
  b: SiteBlock;
  items: readonly T[];
  render: (x: T, i: number) => ReactNode;
  add?: UiTextKey | null;
}) {
  const A = c.mode === 'edit' && c.edit && add ? c.edit.Add : null;
  return (
    <>
      {items.map((x, i) => render(x, i))}
      {A && add ? <A block={b.id} label={c.t(add)} /> : null}
    </>
  );
}

/** Значок пункта (`stIc`): в редакторе — кнопка выбора значка прямо на странице. */
function ItemIcon({
  c,
  b,
  i,
  name,
  def = '',
}: {
  c: Ctx;
  b: SiteBlock;
  i: number;
  name: string;
  def?: string;
}) {
  const n = name || def;
  if (c.mode === 'edit' && c.edit) {
    const P = c.edit.IconPick;
    return <P block={b.id} index={i} name={n} />;
  }
  return n ? (
    <span className="st-icw">
      <SiteIcon name={n} />
    </span>
  ) : null;
}

const iStyle = (i: number) => ({ '--i': i }) as CSSProperties;

function BlockTitle({ c, b }: { c: Ctx; b: SiteBlock }) {
  return (
    <div className="st-ht">
      {b.ic ? (
        <span className="st-hic">
          <SiteIcon name={b.ic} />
        </span>
      ) : null}
      <Txt c={c} b={b} path="title" tag="h2" className="st-h2" ph="site.b.ph.block_title" />
    </div>
  );
}

function MapView({ c, pt, label }: { c: Ctx; pt: SitePoint; label: string }) {
  const M = c.Map;
  return M ? <M pt={pt} mode={c.mode} label={label} /> : null;
}

/** Содержимое блока своего вида (`stBlock`); пусто у посетителя — блок не выводится. */
function BlockBody({ c, b }: { c: Ctx; b: SiteBlock }): ReactNode {
  const { t, mode } = c;
  const T = (path: string, tag: TextTag, className: string, ph: UiTextKey) => (
    <Txt c={c} b={b} path={path} tag={tag} className={className} ph={ph} />
  );
  const pub = mode === 'pub';
  const writeVisible = c.snap.blocks.some((x) => x.k === 'write' && !x.hide);
  const writeOn = writeVisible && !(pub && (c.formsOff || c.writesOffByAdmin));
  switch (b.k) {
    case 'head': {
      const name = c.org.name;
      const logo = c.org.logo ? (
        <img src={c.org.logo} alt="" className="st-logo" />
      ) : (
        <span className="st-logo">
          {initials(name.replace(ORG_FORM, '').replace(/[«»"]/g, ''))}
        </span>
      );
      // В меню посетителя нет блоков, которых он не увидит («Написать нам» без форм).
      const menu =
        b.menu !== false
          ? siteMenu(c.snapLike).filter((x) => !pub || hasContent(c, x as unknown as SiteBlock))
          : [];
      const head = c.shown.filter((x) => x.head).slice(0, SITE_LIMITS.headButtons);
      return (
        <>
          {b.logo !== false || b.name !== false ? (
            <div className="st-brand">
              {b.logo !== false ? logo : null}
              {b.name !== false ? <b>{name}</b> : null}
            </div>
          ) : null}
          {menu.length ? (
            <nav className="st-menu">
              {menu.map((x) => (
                <a key={x.id} href={`#sb-${x.id}`} data-st-go={x.id}>
                  {x.title}
                </a>
              ))}
            </nav>
          ) : null}
          <span className="st-grow" />
          {menu.length ? (
            <button
              type="button"
              className="st-cb st-ico st-burger"
              data-st-burger=""
              aria-label={t('site.b.menu')}
              aria-expanded="false"
            >
              <SiteIcon name="menu" />
            </button>
          ) : null}
          <div className="st-hb">
            {head.map((x) => (
              <Btn key={x.id} c={c} b={x} cls={b.btnView === 'txt' ? '' : 'st-ico'} />
            ))}
            {b.cta && writeOn ? (
              <a href="#" className="st-cb st-cta st-hcta" data-st-write="">
                {b.ctaText || t('site.b.lead')}
              </a>
            ) : null}
          </div>
        </>
      );
    }
    case 'hero': {
      const call = c.shown.find((x) => x.k === 'call' || x.k === 'wa');
      const btn =
        b.btn === 'none' ? null : b.btn === 'call' ? (
          call ? (
            <Btn c={c} b={call} cls="st-cta" />
          ) : null
        ) : writeOn ? (
          <a href="#" className="st-cb st-cta" data-st-write="">
            {b.btnText || t('site.b.lead')}
          </a>
        ) : null;
      return (
        <div className="st-hero-in">
          <div className="st-hero-t">
            {b.ic ? (
              <span className="st-hic">
                <SiteIcon name={b.ic} />
              </span>
            ) : null}
            {T('title', 'h1', 'st-h1', 'site.b.ph.title')}
            {T('text', 'p', 'st-lead', 'site.b.ph.lead')}
            {btn ? <div className="st-row">{btn}</div> : null}
          </div>
          {c.noPhoto ? null : <Photo c={c} id={b.photo} shape="wide" className="st-hero-img" />}
        </div>
      );
    }
    case 'about':
      return (
        <div className={cx('st-two', !(b.photo && !c.noPhoto) && 'st-one')}>
          <div>
            <BlockTitle c={c} b={b} />
            {T('text', 'p', 'st-p', 'site.b.ph.about')}
          </div>
          {c.noPhoto ? null : <Photo c={c} id={b.photo} />}
        </div>
      );
    case 'adv':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-grid3">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.adv"
              render={(x, i) => (
                <div key={i} className="st-card" style={iStyle(i)}>
                  <ItemIcon c={c} b={b} i={i} name={x.ic} def="check" />
                  {T(`items.${i}.t`, 'b', 'st-ct', 'site.b.ph.adv')}
                  {T(`items.${i}.d`, 'p', 'st-p', 'site.b.ph.note')}
                </div>
              )}
            />
          </div>
        </>
      );
    case 'stats':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-stats">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.stats"
              render={(x, i) => {
                const nm = siteStatNumber(x.n);
                return (
                  <div key={i} className="st-stat" style={iStyle(i)}>
                    <ItemIcon c={c} b={b} i={i} name={x.ic} />
                    {pub && nm ? (
                      <b
                        className="st-num"
                        data-st-cnt={nm.n}
                        data-pre={nm.pre}
                        data-post={nm.post}
                      >
                        {x.n}
                      </b>
                    ) : (
                      T(`items.${i}.n`, 'b', 'st-num', 'site.b.ph.num')
                    )}
                    {T(`items.${i}.t`, 'span', 'st-muted', 'site.b.ph.num_cap')}
                  </div>
                );
              }}
            />
          </div>
        </>
      );
    case 'reviews':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-grid3">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.reviews"
              render={(_, i) => (
                <figure key={i} className="st-card st-rev" style={iStyle(i)}>
                  <span className="st-qm" aria-hidden="true">
                    “
                  </span>
                  {T(`items.${i}.text`, 'blockquote', 'st-p', 'site.b.ph.review')}
                  {T(`items.${i}.name`, 'figcaption', 'st-muted', 'site.b.ph.review_name')}
                </figure>
              )}
            />
          </div>
        </>
      );
    case 'faq':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-faq">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.faq"
              render={(x, i) =>
                mode === 'edit' ? (
                  <div key={i} className="st-q">
                    {T(`items.${i}.q`, 'b', 'st-ct', 'site.b.ph.q')}
                    {T(`items.${i}.a`, 'p', 'st-p', 'site.b.ph.a')}
                  </div>
                ) : (
                  <details key={i} className="st-q">
                    <summary>{x.q}</summary>
                    <p className="st-p">{x.a}</p>
                  </details>
                )
              }
            />
          </div>
        </>
      );
    case 'services':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-grid3">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.services"
              render={(x, i) => (
                <div key={i} className="st-card" style={iStyle(i)}>
                  <ItemIcon c={c} b={b} i={i} name={x.ic} />
                  {T(`items.${i}.name`, 'b', 'st-ct', 'site.b.ph.service')}
                  {T(`items.${i}.desc`, 'p', 'st-p', 'site.b.ph.desc')}
                  {x.price || mode === 'edit'
                    ? T(`items.${i}.price`, 'span', 'st-price', 'site.b.ph.price_opt')
                    : null}
                </div>
              )}
            />
          </div>
        </>
      );
    case 'prices':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-prices">
            <Items
              c={c}
              b={b}
              items={b.items}
              add="site.b.add.prices"
              render={(_, i) => (
                <div key={i} className="st-pr">
                  {T(`items.${i}.name`, 'span', '', 'site.b.ph.service')}
                  <i />
                  {T(`items.${i}.price`, 'b', '', 'site.b.ph.price')}
                </div>
              )}
            />
          </div>
          {T('note', 'p', 'st-muted', 'site.b.ph.prices_note')}
        </>
      );
    case 'team':
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className="st-grid3 st-team">
            <Items
              c={c}
              b={b}
              items={b.items as TeamItem[]}
              add="site.b.add.team"
              render={(x, i) => {
                const own = x.photo ? c.photo(x.photo) : null;
                const prof = own ? null : c.memberPhoto(b.id, i, x);
                return (
                  <div key={i} className="st-card st-mem" style={iStyle(i)}>
                    {c.noPhoto ? null : own ? (
                      <Photo c={c} id={x.photo} shape="square" className="st-ava" alt={x.name} />
                    ) : prof ? (
                      <div className="st-img st-square st-ava">
                        <img src={prof} alt={x.name} loading="lazy" decoding="async" />
                      </div>
                    ) : (
                      <span className="st-ava st-ava0">{initials(x.name || '?')}</span>
                    )}
                    {T(`items.${i}.name`, 'b', 'st-ct', 'site.b.ph.member')}
                    {T(`items.${i}.role`, 'span', 'st-muted', 'site.b.ph.role')}
                  </div>
                );
              }}
            />
          </div>
        </>
      );
    case 'clients': {
      const list = b.items.slice(0, SITE_LIMITS.clients);
      return (
        <>
          <BlockTitle c={c} b={b} />
          {b.sub || mode === 'edit' ? T('sub', 'p', 'st-muted st-sub', 'site.b.ph.sub') : null}
          <div className="st-grid3 st-clients">
            <Items
              c={c}
              b={b}
              items={list}
              add={b.items.length < SITE_LIMITS.clients ? 'site.b.add.clients' : null}
              render={(x, i) => (
                <div key={i} className="st-card st-cli" style={iStyle(i)}>
                  {c.noPhoto ? null : x.logo && c.photo(x.logo) ? (
                    <Photo c={c} id={x.logo} shape="square" className="st-cli-logo" alt={x.name} />
                  ) : (
                    <span className="st-cli-logo st-cli0">{initials(x.name || '?')}</span>
                  )}
                  <div className="st-cli-t">
                    {T(`items.${i}.name`, 'b', 'st-ct', 'site.b.ph.client')}
                    {T(`items.${i}.d`, 'p', 'st-p', 'site.b.ph.client_d')}
                  </div>
                </div>
              )}
            />
          </div>
        </>
      );
    }
    case 'gallery': {
      const ps = b.photos.filter((id) => c.photo(id));
      return (
        <>
          <BlockTitle c={c} b={b} />
          {ps.length ? (
            <div className="st-gal">
              {ps.map((id) => (
                <Photo key={id} c={c} id={id} shape="square" />
              ))}
            </div>
          ) : mode === 'edit' ? (
            <p className="st-muted">{t('site.b.need_gallery')}</p>
          ) : null}
        </>
      );
    }
    case 'video': {
      const vs = b.items.map((x) => ({ ...x, id: siteYoutubeId(x.url) })).filter((x) => x.id);
      return (
        <>
          <BlockTitle c={c} b={b} />
          {vs.length ? (
            <div className={cx('st-vids', vs.length === 1 && 'one')}>
              {vs.map((x) => {
                const key = `${b.id}|${x.id}`;
                const playing = pub && c.play?.has(key);
                const cap = x.cap || t('site.b.video');
                const cover = c.cover(x.id);
                return (
                  <figure key={key} className="st-vid">
                    {playing ? (
                      <div className="st-vf">
                        <iframe
                          src={siteYoutubeEmbed(x.id)}
                          title={cap}
                          allow="autoplay; encrypted-media; picture-in-picture"
                          allowFullScreen
                          referrerPolicy="strict-origin-when-cross-origin"
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="st-vf st-vcov"
                        data-st-play={key}
                        aria-label={t('site.b.video_watch', {
                          cap: x.cap || t('site.b.video_word'),
                        })}
                        style={cover ? { backgroundImage: `url("${cover}")` } : undefined}
                      >
                        <span className="st-vplay">▶</span>
                        <span className="st-vcap">{cap}</span>
                      </button>
                    )}
                    {x.cap && playing ? (
                      <figcaption className="st-muted">{x.cap}</figcaption>
                    ) : null}
                  </figure>
                );
              })}
            </div>
          ) : mode === 'edit' ? (
            <p className="st-muted">{t('site.b.need_video')}</p>
          ) : null}
        </>
      );
    }
    case 'map': {
      const a = siteMapAddress(b, c.org);
      const gis = siteGisUrl(b, c.org);
      const tgt = pub ? { target: '_blank', rel: 'noopener noreferrer' } : {};
      const href = (u: string) => (pub ? u : '#');
      return (
        <>
          <BlockTitle c={c} b={b} />
          <p className="st-addr">
            <SiteIcon name="pin" />
            <span>{a || t('site.b.no_addr')}</span>
          </p>
          <div className="st-row">
            {gis ? (
              <a className="st-cb" href={href(gis)} {...tgt} data-st-a="">
                <SiteIcon name="pin" />
                <span>{t('site.b.gis')}</span>
              </a>
            ) : null}
            {b.pt || b.gis ? (
              <a className="st-cb" href={href(siteRouteUrl(b, c.org))} {...tgt} data-st-a="">
                <SiteIcon name="right" />
                <span>{t('site.b.route')}</span>
              </a>
            ) : null}
            {a ? (
              <button type="button" className="st-cb" data-st-copy={a}>
                <SiteIcon name="copy" />
                <span>{t('site.b.copy_addr')}</span>
              </button>
            ) : null}
          </div>
          {b.pt ? (
            <MapView c={c} pt={b.pt} label={a} />
          ) : mode === 'edit' ? (
            <p className="st-muted">{t('site.b.need_pt')}</p>
          ) : null}
        </>
      );
    }
    case 'contacts': {
      const mapBlock = c.snap.blocks.find((x) => x.k === 'map');
      const a = mapBlock ? siteMapAddress(mapBlock, c.org) : (c.org.address ?? '');
      const visibleMap = c.snap.blocks.find((x) => x.k === 'map' && !x.hide);
      const gis = a
        ? siteGisUrl(visibleMap ?? { id: '', k: 'map', hide: false, own: false, pt: b.pt }, c.org)
        : '';
      const pt = sitePointOf(c.snapLike, b);
      const map =
        b.map !== false ? (
          pt ? (
            <MapView c={c} pt={pt} label={a} />
          ) : mode === 'edit' ? (
            <p className="st-muted">
              <SiteIcon name="pin" sm /> {t('site.b.need_pt_cont')}
            </p>
          ) : null
        ) : null;
      const btns = c.shown.map((x) => (
        <Btn key={x.id} c={c} b={x} cls={b.iconsOnly ? 'st-ico' : ''} />
      ));
      return (
        <>
          <BlockTitle c={c} b={b} />
          <div className={cx('st-cont', map && pt && 'st-cont-m')}>
            <div className="st-cont-t">
              {a ? (
                <a
                  className="st-addr st-addr-a"
                  href={pub && gis ? gis : '#'}
                  {...(pub ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  data-st-a=""
                >
                  <SiteIcon name="pin" />
                  <span>{a}</span>
                </a>
              ) : null}
              <div className="st-addr st-hours">
                <SiteIcon name="clock" />
                {T('hours', 'span', '', 'site.b.ph.hours')}
              </div>
              <div className={cx('st-row st-btns', b.iconsOnly && 'st-only')}>
                {btns.length ? (
                  btns
                ) : mode === 'edit' ? (
                  <span className="st-muted">{t('site.b.need_btns')}</span>
                ) : null}
              </div>
            </div>
            {map}
          </div>
        </>
      );
    }
    case 'write': {
      const off = c.formsOff || c.writesOffByAdmin;
      if (off && pub) return null;
      return (
        <>
          <BlockTitle c={c} b={b} />
          {T('text', 'p', 'st-p', 'site.b.ph.note')}
          <div className="st-row">
            {b.lead !== false ? (
              <button type="button" className="st-cb st-cta" data-st-form="lead">
                <SiteIcon name="send" />
                <span>{t('site.b.lead')}</span>
              </button>
            ) : null}
            {b.q !== false ? (
              <button type="button" className="st-cb" data-st-form="q">
                <SiteIcon name="help" />
                <span>{t('site.b.ask')}</span>
              </button>
            ) : null}
          </div>
          {c.org.cppage ? <p className="st-muted st-hint">{t('site.b.cab_hint')}</p> : null}
          {off ? (
            <p className="st-muted">
              <SiteIcon name="lock" sm />{' '}
              {t(c.writesOffByAdmin ? 'site.b.write_off_admin' : 'site.b.write_off_sub')}
            </p>
          ) : null}
        </>
      );
    }
    case 'cab': {
      if (!c.org.cppage) {
        return mode === 'edit' ? (
          <>
            <BlockTitle c={c} b={b} />
            <p className="st-muted">
              <SiteIcon name="lock" sm /> {t('site.b.cab_off')}
            </p>
          </>
        ) : null;
      }
      if (c.formsOff && pub) return null;
      return (
        <>
          <BlockTitle c={c} b={b} />
          {T('text', 'p', 'st-p', 'site.b.ph.note')}
          <form className="st-cab" data-st-cab="" autoComplete="off">
            <input
              className="st-inp mono"
              name="inn"
              inputMode="numeric"
              maxLength={14}
              placeholder={t('site.b.inn_ph')}
              aria-label={t('site.b.inn')}
            />
            <button type="submit" className="st-cb st-cta">
              <SiteIcon name="key" />
              <span>{t('site.b.open')}</span>
            </button>
          </form>
          <p className="st-err" data-st-cab-err="" hidden>
            {t('site.b.inn_err')}
          </p>
        </>
      );
    }
    case 'foot': {
      const icons =
        b.icons !== false
          ? c.shown.map((x) => <Btn key={x.id} c={c} b={x} cls="st-ico st-sm" />)
          : [];
      return (
        <div className="st-foot-in">
          {icons.length ? <div className="st-row">{icons}</div> : null}
          {T('text', 'p', 'st-muted', 'site.b.ph.foot')}
        </div>
      );
    }
  }
}

/** Блок страницы (`stSec`): фон, анимация, высота, ширина в ряду; в редакторе — ручки и пометки. */
function Section({
  c,
  b,
  cell,
  rowBg,
  dup,
}: {
  c: Ctx;
  b: SiteBlock;
  cell: boolean;
  rowBg: string;
  dup: boolean;
}) {
  const inner = <BlockBody c={c} b={b} />;
  const edit = c.mode === 'edit';
  // Пустой у посетителя блок не выводится (у «Написать нам» без форм, у «Кабинета» без страницы контрагента).
  if (!edit && !hasContent(c, b)) return null;
  const bg = b.bg || (cell ? '' : rowBg);
  const zone = ['accent', 'grad', 'dark'].includes(bg);
  const an = c.mode === 'pub' || c.anim ? siteAnimationOf(c.snap.theme, b) : 'none';
  const w = siteBlockWidth(b);
  const h = b.h ? Math.min(SITE_HEIGHT_MAX, Math.max(SITE_HEIGHT_MIN, b.h)) : 0;
  const style = {
    ...(cell ? { gridColumn: `span ${w}` } : {}),
    ...(h ? { '--mh': `${h}px` } : {}),
  } as CSSProperties;
  const C = edit && c.edit && !isFixed(b.k) ? c.edit.Controls : null;
  return (
    <section
      className={cx(
        'st-b',
        SEC_CLASS[b.k] ?? 'st-sec',
        // «adv» в имени класса прячут блокировщики рекламы (`ad-block-names.test.ts`): у блока «Преимущества» — «pros».
        `st-k-${b.k === 'adv' ? 'pros' : b.k}`,
        cell && 'st-cell',
        bg && `st-bg-${bg}`,
        zone && 'st-z',
        h > 0 && 'st-hh',
        an !== 'none' && !isFixed(b.k) && `st-av st-a-${an}`,
        b.hide && 'st-hid',
        c.selected === b.id && 'st-on',
        b.k === 'head' && b.sticky === false && 'st-nostick',
        dup && 'st-dup',
      )}
      data-sb={b.id}
      id={`sb-${b.id}`}
      style={Object.keys(style).length ? style : undefined}
    >
      {b.k === 'hero' ? (
        <span className="st-deco" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      ) : null}
      {edit && b.hide ? (
        <span className="st-hidl">
          <SiteIcon name="eyeoff" sm />
          {c.t('site.b.hidden')}
        </span>
      ) : null}
      {dup ? (
        <span className="st-dupl">
          <SiteIcon name="alert" sm />
          {c.t('site.b.dup')}
        </span>
      ) : null}
      {C ? <C block={b} width={w} /> : null}
      {cell ? inner : <div className="st-in">{inner}</div>}
    </section>
  );
}

/** Есть ли у блока что показать посетителю (как пустая строка `stBlock` прототипа). */
function hasContent(c: Ctx, b: SiteBlock): boolean {
  if (b.k === 'write') return !(c.formsOff || c.writesOffByAdmin);
  if (b.k === 'cab') return c.org.cppage && !c.formsOff;
  return true;
}

const ONE_BLOCKS = new Set<SiteBlockKind>(['hero', 'contacts', 'write', 'cab', 'clients']);

/** Страница целиком (`stHtml`): ряды сетки, чередование фона, подвал платформы с «Пожаловаться». */
export function SiteView(props: SiteViewProps) {
  const { snap, org, t, mode } = props;
  const th = snap.theme;
  const style = th.style ?? 'std';
  const snapLike = snap as unknown as SiteSnapLike;
  const c: Ctx = {
    ...props,
    noPhoto: style === 'strict',
    snapLike,
    shown: snap.btns.filter((x) => siteButtonShown(x, snapLike, org)),
  };
  const blocks = snap.blocks.filter((b) => (mode === 'edit' ? true : !b.hide));
  const seen = new Set<SiteBlockKind>();
  const dupOf = new Map<string, boolean>();
  for (const b of snap.blocks) {
    dupOf.set(b.id, mode === 'edit' && ONE_BLOCKS.has(b.k) && seen.has(b.k));
    seen.add(b.k);
  }
  let alt = 0;
  const rows = siteRows(blocks).map((r, ri) => {
    const b0 = r.blocks[0]!;
    const fixed = isFixed(b0.k) || b0.k === 'hero';
    const rowBg = fixed ? '' : alt++ % 2 ? 'soft' : '';
    if (r.full) {
      return (
        <Section key={b0.id} c={c} b={b0} cell={false} rowBg={rowBg} dup={!!dupOf.get(b0.id)} />
      );
    }
    return (
      <div key={`r${ri}-${b0.id}`} className={cx('st-gr', rowBg && `st-bg-${rowBg}`)}>
        <div className="st-in st-g12">
          {r.blocks.map((b) => (
            <Section key={b.id} c={c} b={b} cell rowBg={rowBg} dup={!!dupOf.get(b.id)} />
          ))}
        </div>
      </div>
    );
  });
  const anim = mode === 'pub' || props.anim;
  const accent = /^#[0-9a-f]{6}$/i.test(th.accent) ? th.accent : '#2563eb';
  return (
    <div className={cx('st-wrap', props.mobile && 'st-mob')}>
      <div
        className={cx(
          'st',
          `st-s-${style}`,
          `st-m-${siteModeOf(th)}`,
          `st-f-${th.font || 'inter'}`,
          `st-r-${th.radius || 'm'}`,
          mode === 'edit' && 'st-edit',
          mode === 'prev' && 'st-prev',
          anim && 'st-anim',
        )}
        style={{ '--sa': accent } as CSSProperties}
      >
        {rows}
        <footer className="st-plat">
          <span>{t('site.b.plat', { name: org.name })}</span>
          <button type="button" className="st-lnk" data-st-report="">
            {t('site.b.report')}
          </button>
        </footer>
      </div>
    </div>
  );
}
