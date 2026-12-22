import { describe, expect, it } from 'vitest';
import { siteSnapNew } from './draft';
import {
  siteAnimationOf,
  siteApplyTemplate,
  siteButtonHref,
  siteButtonProblem,
  siteButtonShown,
  siteDescription,
  siteGisUrl,
  siteHeadButtons,
  siteMapAddress,
  siteMapBlock,
  siteMenu,
  siteModeOf,
  sitePhoneOk,
  sitePhotoRefs,
  sitePointOf,
  siteProblems,
  siteRouteUrl,
  siteSame,
  siteStatNumber,
  type SiteBlockLike,
  type SiteButtonLike,
  type SiteOrgFacts,
  type SiteSnapLike,
} from './page';

const org: SiteOrgFacts = {
  name: 'ОсОО «Ахты»',
  head: 'Иванов И. И.',
  phone: '+996 555 123 456',
  email: 'info@ahti.kg',
  address: 'г. Бишкек, ул. Киевская, 95',
  cppage: true,
};

let n = 0;
const newId = () => `b${++n}`;
const tpl = {
  id: 'std',
  theme: { accent: '#2563eb', mode: 'light', font: 'inter', radius: 'm', anim: 'up', style: 'std' },
  blocks: ['head', 'hero', 'about', 'services', 'contacts', 'foot'],
};
const snapOf = (): SiteSnapLike => siteSnapNew(tpl, org, newId) as unknown as SiteSnapLike;
const btn = (b: Partial<SiteButtonLike> & Pick<SiteButtonLike, 'k'>): SiteButtonLike => ({
  id: newId(),
  v: null,
  cap: '',
  head: false,
  ...b,
});

describe('кнопки связи сайта (прототип siteBtnHref, siteBtnErr)', () => {
  it('номер: у Кыргызстана 9 цифр после 996, у других стран — 10–15 цифр', () => {
    expect(sitePhoneOk('+996 555 123 456')).toBe(true);
    expect(sitePhoneOk('99655512345')).toBe(false);
    expect(sitePhoneOk('+7 701 123 45 67')).toBe(true);
    expect(sitePhoneOk('123')).toBe(false);
  });

  it('адрес перехода собирает платформа: tel:, wa.me с началом, t.me, mailto:, https своего сайта', () => {
    const snap = snapOf();
    expect(siteButtonHref(btn({ k: 'call', org: true }), snap, org)).toBe('tel:+996555123456');
    expect(siteButtonHref(btn({ k: 'wa', v: '996700111222' }), snap, org)).toBe(
      `https://wa.me/996700111222?text=${encodeURIComponent('Здравствуйте! Пишу с вашего сайта.')}`,
    );
    expect(siteButtonHref(btn({ k: 'tg', v: '@ahti_buh' }), snap, org)).toBe(
      'https://t.me/ahti_buh',
    );
    expect(siteButtonHref(btn({ k: 'mail', org: true }), snap, org)).toBe('mailto:info@ahti.kg');
    expect(siteButtonHref(btn({ k: 'ig', v: 'https://instagram.com/ahti' }), snap, org)).toBe(
      'https://instagram.com/ahti',
    );
  });

  it('чужой сайт, не https, «javascript:» и код в ссылке на страницу не попадают', () => {
    const snap = snapOf();
    for (const v of [
      'https://evil.example/ahti',
      'http://instagram.com/ahti',
      'javascript:alert(1)',
      'https://user:pass@instagram.com/x',
      '<script>alert(1)</script>',
    ]) {
      const b = btn({ k: 'ig', v });
      expect(siteButtonHref(b, snap, org)).toBe('');
      expect(siteButtonShown(b, snap, org)).toBe(false);
      expect(siteButtonProblem(b, org)).not.toBeNull();
    }
    expect(siteButtonProblem(btn({ k: 'ig', v: 'https://evil.example/x' }), org)).toBe(
      'wrong_site',
    );
    expect(siteButtonProblem(btn({ k: 'tg', v: 'не имя' }), org)).toBe('tg');
    expect(siteButtonProblem(btn({ k: 'mail', v: 'нет' }), org)).toBe('mail');
    expect(siteButtonProblem(btn({ k: 'wa', v: '123' }), org)).toBe('phone');
  });

  it('кнопка из «Основного» без значения — не ошибка, но не показывается; скрытая не показывается', () => {
    const empty = { ...org, phone: null, email: null };
    const snap = snapOf();
    const call = btn({ k: 'call', org: true });
    expect(siteButtonProblem(call, empty)).toBeNull();
    expect(siteButtonShown(call, snap, empty)).toBe(false);
    expect(siteButtonShown(btn({ k: 'call', org: true, off: true }), snap, org)).toBe(false);
  });

  it('«2ГИС» без ссылки берёт место блока «Карта»; в шапке — до трёх видимых с отметкой', () => {
    const snap = snapOf();
    const map: SiteBlockLike = {
      id: 'm1',
      k: 'map',
      hide: false,
      title: 'Как нас найти',
      own: false,
      addr: '',
      pt: { lat: 42.87, lng: 74.6 },
      gis: '',
    };
    snap.blocks.splice(2, 0, map);
    expect(siteButtonHref(btn({ k: 'gis', v: '' }), snap, org)).toBe(
      'https://2gis.kg/bishkek/geo/74.600000,42.870000',
    );
    snap.btns = [
      btn({ k: 'call', org: true, head: true }),
      btn({ k: 'mail', org: true, head: true }),
      btn({ k: 'tg', v: '@ahti_buh', head: true }),
      btn({ k: 'wa', v: '996700111222', head: true }),
      btn({ k: 'ig', v: 'bad', head: true }),
    ];
    expect(siteHeadButtons(snap, org).map((b) => b.k)).toEqual(['call', 'mail', 'tg']);
  });
});

describe('карта сайта (прототип siteMapAddr, siteGisUrl, siteRouteUrl, sitePtOf)', () => {
  const base: SiteBlockLike = { id: 'm', k: 'map', hide: false, own: false, addr: '', pt: null };
  it('адрес — из «Основного», пока не заменён своим', () => {
    expect(siteMapAddress(base, org)).toBe(org.address);
    expect(siteMapAddress({ ...base, own: true, addr: 'ул. Токтогула, 1' }, org)).toBe(
      'ул. Токтогула, 1',
    );
  });
  it('2ГИС: своя ссылка, точка или поиск по адресу; маршрут — до точки', () => {
    expect(siteGisUrl({ ...base, gis: 'https://2gis.kg/bishkek/firm/1' }, org)).toBe(
      'https://2gis.kg/bishkek/firm/1',
    );
    expect(siteGisUrl({ ...base, gis: 'https://evil.example/' }, org)).toContain('/search/');
    expect(siteRouteUrl({ ...base, pt: { lat: 1, lng: 2 } }, org)).toBe(
      'https://2gis.kg/bishkek/directions/points/%7C2.000000%2C1.000000',
    );
    expect(siteRouteUrl(base, { ...org, address: null })).toBe('');
  });
  it('«Контакты» без своей точки берут точку «Карты»; без карты и адреса блока «Карта» нет', () => {
    const snap = { blocks: [{ ...base, pt: { lat: 5, lng: 6 } }] };
    expect(sitePointOf(snap, { id: 'c', k: 'contacts', hide: false, pt: null })).toEqual({
      lat: 5,
      lng: 6,
    });
    expect(siteMapBlock({ blocks: [base] }, { ...org, address: null })).toBeNull();
    expect(siteMapBlock({ blocks: [{ ...base, hide: true }] }, org)).toBeNull();
  });
});

describe('меню, тема, анимация, «Цифры»', () => {
  it('меню шапки: первые шесть видимых с заголовком, пока галочки не трогали; потом — отмеченные', () => {
    const snap = snapOf();
    const names = siteMenu(snap).map((b) => b.k);
    expect(names).toEqual(['about', 'services', 'contacts']);
    const head = snap.blocks[0]!;
    const services = snap.blocks.find((b) => b.k === 'services')!;
    head.mids = [services.id];
    expect(siteMenu(snap).map((b) => b.k)).toEqual(['services']);
    services.hide = true;
    expect(siteMenu(snap)).toEqual([]);
  });
  it('тема и анимация — из перечней, иначе по умолчанию', () => {
    expect(siteModeOf({ mode: 'dark' })).toBe('dark');
    expect(siteModeOf({ mode: 'нет' })).toBe('white');
    expect(siteAnimationOf({ anim: 'zoom' })).toBe('zoom');
    expect(
      siteAnimationOf({ anim: 'zoom' }, { id: 'x', k: 'about', hide: false, an: 'flip' }),
    ).toBe('flip');
    expect(siteAnimationOf({ anim: 'bad' })).toBe('up');
  });
  it('число для счётчика', () => {
    expect(siteStatNumber('100+')).toEqual({ pre: '', n: 100, post: '+' });
    expect(siteStatNumber('от 1 200 сом')).toEqual({ pre: 'от ', n: 1200, post: ' сом' });
    expect(siteStatNumber('много')).toBeNull();
  });
});

describe('смена шаблона и проверка перед публикацией', () => {
  it('содержимое остаётся в блоке того же вида, лишние блоки скрываются перед подвалом', () => {
    const snap = snapOf();
    const about = snap.blocks.find((b) => b.k === 'about')!;
    about.text = 'Свой текст';
    const card = {
      id: 'card',
      theme: { accent: '#dc2626', mode: 'dark', font: 'serif', radius: 'l', anim: 'fade' },
      blocks: ['head', { k: 'hero', w: 12, bg: 'grad' }, { k: 'about', w: 6 }, 'team', 'foot'],
    };
    const next = siteApplyTemplate(snap, card, org, newId);
    expect(next.tpl).toBe('card');
    expect(next.theme.mode).toBe('dark');
    expect(next.blocks.map((b) => [b.k, b.hide])).toEqual([
      ['head', false],
      ['hero', false],
      ['about', false],
      ['team', false],
      ['services', true],
      ['contacts', true],
      ['foot', false],
    ]);
    const nextAbout = next.blocks.find((b) => b.k === 'about')!;
    expect(nextAbout.text).toBe('Свой текст');
    expect(nextAbout.w).toBe(6);
    expect(next.blocks.find((b) => b.k === 'hero')!.bg).toBe('grad');
    expect(snap.blocks.find((b) => b.k === 'about')!.w).toBe(12);
  });

  it('снимки сравниваются без учёта порядка ключей', () => {
    expect(siteSame({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(siteSame({ a: 1 }, { a: 2 })).toBe(false);
    expect(siteSame(null, { a: 1 })).toBe(false);
  });

  it('окно проверки: нет кнопок, неверная кнопка, пустые блоки, клиент без названия, карта без адреса, кабинет без страницы', () => {
    const snap = snapOf();
    snap.btns = [btn({ k: 'ig', v: 'https://evil.example/x', cap: 'Инста' })];
    snap.blocks.splice(
      1,
      0,
      { id: 'g', k: 'gallery', hide: false, title: 'Фото', photos: ['p-old'] },
      { id: 'v', k: 'video', hide: false, title: 'Видео', items: [{ url: 'https://evil.x' }] },
      { id: 'c', k: 'clients', hide: false, title: 'Клиенты', items: [{ name: ' ' }] },
      { id: 'm', k: 'map', hide: false, title: 'Карта', own: true, addr: '' },
      { id: 'k', k: 'cab', hide: false, title: 'Кабинет' },
      { id: 'r', k: 'reviews', hide: true, title: 'Отзывы', items: [] },
    );
    const services = snap.blocks.find((b) => b.k === 'services')!;
    services.items = [];
    const problems = siteProblems(snap, { ...org, cppage: false }, new Set(), (b) => b.cap);
    expect(problems).toEqual([
      { code: 'no_buttons' },
      { code: 'button', caption: 'Инста', problem: 'wrong_site' },
      { code: 'empty', kind: 'gallery' },
      { code: 'empty', kind: 'video' },
      { code: 'client_name' },
      { code: 'map_address' },
      { code: 'cab_off' },
      { code: 'empty', kind: 'services' },
    ]);
  });

  it('номера фото снимка: фото блоков, логотипы клиентов, галерея, превью ссылки', () => {
    const snap = snapOf();
    snap.blocks.push(
      { id: 'h', k: 'hero', hide: false, photo: 'p1' },
      { id: 'c', k: 'clients', hide: false, items: [{ logo: 'p2' }, { logo: null }] },
      { id: 't', k: 'team', hide: false, items: [{ photo: 'p3' }] },
      { id: 'g', k: 'gallery', hide: false, photos: ['p4', 'p5'] },
    );
    snap.seo = { title: '', desc: '', img: 'p6' };
    expect([...sitePhotoRefs(snap)].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  });

  it('описание для поиска: своё, иначе первый абзац видимого «Первого экрана» или «О нас», до 160 знаков по слову', () => {
    const snap = snapOf();
    snap.blocks = [
      { id: 'h0', k: 'head', hide: false },
      { id: 'h', k: 'hero', hide: true, text: 'Скрытый первый экран' },
      { id: 'a', k: 'about', hide: false, text: '  Ведём учёт\n с 2010 года.\n\nВторой абзац.' },
    ];
    expect(siteDescription(snap)).toBe('Ведём учёт с 2010 года.');
    snap.seo = { title: '', desc: '  Своё описание ', img: null };
    expect(siteDescription(snap)).toBe('Своё описание');
    snap.seo = { title: '', desc: '', img: null };
    snap.blocks = [{ id: 'a', k: 'about', hide: false, text: `${'слово '.repeat(40)}конец` }];
    const long = siteDescription(snap);
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('слово…')).toBe(true);
    snap.blocks = [{ id: 'a', k: 'about', hide: false, text: '   ' }];
    expect(siteDescription(snap)).toBe('');
  });
});
