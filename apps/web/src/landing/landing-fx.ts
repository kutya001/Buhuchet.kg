import { startBlocksFx, type BlocksFxOptions } from './landing-blocks-fx';

/*
 * Движение лендинга (прототип v215 modules/landing-fx.js): спираль логотипа на фоне — та же кривая Бернулли,
 * что в гербе бухгалтеров: при открытии выходит из знака в шапке, при прокрутке поворачивается и чуть
 * сжимается (решение заказчика 18.11.2026); блоки страницы — landing-blocks-fx.ts. Анимации — только без
 * «уменьшить движение» (класс `lp-anim` на `.land`): без него всё нарисовано сразу и стоит на месте.
 *
 * В прототипе лендинг — окно поверх программы со своей прокруткой; здесь прокручивается сама страница,
 * поэтому «экран» — окно браузера.
 */
/** Лендинг в «уменьшить движение»: без заставки и анимаций. */
export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Point = readonly [number, number];

/** Кривые Безье через точки `p` (сплайн Катмулла — Рома) от `from`-й до `to`-й; `a` — точки с соседями. */
function curves(a: readonly Point[], from: number, to: number, digits: number): string {
  const f = (q: Point) => `${q[0].toFixed(digits)} ${q[1].toFixed(digits)}`;
  let d = '';
  for (let i = from; i < to; i += 1) {
    const a0 = a[i - 1]!;
    const a1 = a[i]!;
    const a2 = a[i + 1]!;
    const a3 = a[i + 2]!;
    d += `C${f([a1[0] + (a2[0] - a0[0]) / 6, a1[1] + (a2[1] - a0[1]) / 6])} ${f([a2[0] - (a3[0] - a1[0]) / 6, a2[1] - (a3[1] - a1[1]) / 6])} ${f(a2)}`;
  }
  return d;
}

/**
 * Спираль Бернулли (логарифмическая, r = R·e^(−b·φ)) одной линией — от центра наружу; внешний конец
 * справа, с коротким росчерком (прототип lpSpi). `turns` — число витков, `digits` — знаков после запятой.
 */
export function spiral(
  cx: number,
  cy: number,
  R: number,
  turns = 2.6,
  b = 0.2,
  digits = 1,
): string {
  const n = Math.round(turns * 14);
  const full = turns * 2 * Math.PI;
  const p: Point[] = [];
  for (let j = 0; j <= n; j += 1) {
    const f = full * (1 - j / n) - 0.55;
    const r = R * Math.exp(-b * f);
    p.push([cx + r * Math.cos(-f), cy + r * Math.sin(-f)]);
  }
  const first = p[0]!;
  return `M${first[0].toFixed(digits)} ${first[1].toFixed(digits)}${curves([first, ...p, p[n]!], 1, n + 1, digits)}`;
}

/** Место спирали на фоне: ширина рисунка и сдвиг его левого верхнего угла от угла экрана, px. */
export interface BgSpiralPlace {
  width: number;
  left: number;
  top: number;
}

/**
 * Спираль логотипа на фоне (прототип v145, landBgCalc): на ПК — 72 % ширины экрана, от 760 до 1180 px,
 * чуть за левым краем и на пятую часть высоты ниже верха; на телефоне — шире экрана и ниже.
 */
export function bgSpiralPlace(screenWidth: number, screenHeight: number): BgSpiralPlace {
  const wide = screenWidth >= 768;
  const width = Math.round(
    wide ? Math.min(1180, Math.max(760, screenWidth * 0.72)) : screenWidth * 1.45,
  );
  return {
    width,
    left: Math.round(wide ? -width * 0.14 : -width * 0.32),
    top: Math.round(wide ? screenHeight * 0.2 : screenHeight * 0.34),
  };
}

/** Поворот спирали по прокрутке, градусы по часовой стрелке (прототип landTick): дальше 30 000 px не растёт. */
export const bgSpiralTurn = (scroll: number): number =>
  Math.min(Math.max(0, scroll), 30000) * 0.045;

/** С поворотом спираль чуть сжимается — «скручивается», не больше чем на пятую часть (прототип landBgSet). */
export const bgSpiralScale = (turn: number): number => 1 - Math.min(0.2, turn / 2600);

/**
 * Поворот плавно догоняет прокрутку (прототип landBgRun): за кадр — доля остатка по времени кадра `dt`, мс
 * (кадр длиннее 64 мс считается за 64); ближе 0,02° — сразу цель.
 */
export function bgSpiralStep(cur: number, to: number, dt: number): number {
  const d = to - cur;
  if (Math.abs(d) < 0.02) return to;
  return cur + d * (1 - Math.exp(-Math.min(64, dt) / 240));
}

/** Спираль на фоне: поворот сейчас, цель и время прошлого кадра. */
interface BgState {
  a: number;
  to: number;
  t0: number;
}

const q = <T extends Element>(root: ParentNode, sel: string) => root.querySelector<T>(sel);

/** Поставить спираль на место по размеру экрана (прототип landBgCalc). */
function bgCalc(root: HTMLElement) {
  const g = q<HTMLElement>(root, '#lp-bgsp .lp-bgsp-g');
  const width = document.documentElement.clientWidth;
  if (!g || !width) return;
  const place = bgSpiralPlace(width, window.innerHeight);
  Object.assign(g.style, {
    width: `${place.width}px`,
    left: `${place.left}px`,
    top: `${place.top}px`,
  });
}

/** Повернуть и сжать спираль (прототип landBgSet). */
function bgSet(root: HTMLElement, B: BgState) {
  const s = q<SVGSVGElement>(root, '.lp-bgsp-s');
  if (s) s.style.transform = `rotate(${B.a.toFixed(2)}deg) scale(${bgSpiralScale(B.a).toFixed(4)})`;
}

export interface LandingFx {
  /** Показать страницу (после заставки): спираль на фоне и плакаты. */
  reveal(): void;
  stop(): void;
}

/**
 * Запуск движения лендинга (прототип landFx). Плакаты и рисунки ждут, пока заставка улетит в шапку
 * (`reveal`); без «уменьшить движение» — сразу.
 */
export function startLandingFx(root: HTMLElement, options: BlocksFxOptions): LandingFx {
  const anim = !reducedMotion() && 'IntersectionObserver' in window;
  root.classList.toggle('lp-anim', anim);
  const timers: number[] = [];
  const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms));
  let stopped = false;
  const B: BgState = { a: 0, to: 0, t0: 0 };
  const blocks = startBlocksFx(root, anim, options);

  // Поворот спирали на фоне не прыгает за прокруткой, а плавно догоняет её.
  let bgRaf = 0;
  const bgRun = (t: number) => {
    bgRaf = 0;
    const dt = B.t0 ? t - B.t0 : 16;
    B.t0 = t;
    B.a = bgSpiralStep(B.a, B.to, dt);
    bgSet(root, B);
    if (B.a === B.to) B.t0 = 0;
    else bgRaf = requestAnimationFrame(bgRun);
  };
  const tick = () => {
    if (!anim) return;
    B.to = bgSpiralTurn(window.scrollY);
    if (!bgRaf) bgRaf = requestAnimationFrame(bgRun);
  };

  // Спираль выходит из знака: сначала она ровно на месте знака в шапке и его размера, поверх шапки, потом
  // плавно вырастает и бледнеет до фона (прототип landGrow). Страницу открыли не с начала — сразу на фоне.
  const bgBox = q<HTMLElement>(root, '#lp-bgsp');
  let growRaf = 0;
  const grow = () => {
    const g = bgBox ? q<HTMLElement>(bgBox, '.lp-bgsp-g') : null;
    if (!bgBox || !g) return;
    const from = q<Element>(root, '.lp-logo .logo')?.getBoundingClientRect();
    const to = g.getBoundingClientRect();
    if (!from?.width || !to.width || window.scrollY > 40) {
      bgBox.classList.remove('pre');
      return;
    }
    bgBox.classList.add('grow0');
    bgBox.classList.remove('pre');
    g.style.transform = `translate(${(from.left - to.left).toFixed(2)}px,${(from.top - to.top).toFixed(2)}px) scale(${(from.width / to.width).toFixed(5)})`;
    void g.getBoundingClientRect();
    growRaf = requestAnimationFrame(() => {
      bgBox.classList.remove('grow0');
      bgBox.classList.add('growing', 'over');
      g.style.transform = 'translate(0px,0px) scale(1)';
      // Поверх шапки спираль только в начале, пока выходит из знака; дальше уходит под текст первого экрана.
      later(() => bgBox.classList.remove('over'), 380);
      later(() => bgBox.classList.remove('growing'), 2000);
    });
  };

  let revealed = false;
  const reveal = () => {
    if (revealed || stopped) return;
    revealed = true;
    bgCalc(root);
    if (anim) grow();
    else bgBox?.classList.remove('pre');
    tick();
    blocks.reveal();
  };
  if (!anim) reveal();

  // Место спирали пересчитывается при изменении размеров (окно, раскрытые блоки, шрифты).
  let rt = 0;
  const recalc = () => {
    window.clearTimeout(rt);
    rt = window.setTimeout(() => {
      bgCalc(root);
      tick();
    }, 140);
  };
  const main = q<HTMLElement>(root, 'main');
  const ro = 'ResizeObserver' in window && main ? new ResizeObserver(recalc) : null;
  if (main) ro?.observe(main);
  window.addEventListener('resize', recalc);
  let tickRaf = 0;
  const onScroll = () => {
    if (tickRaf) return;
    tickRaf = requestAnimationFrame(() => {
      tickRaf = 0;
      tick();
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  return {
    reveal,
    stop() {
      stopped = true;
      blocks.stop();
      timers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(rt);
      ro?.disconnect();
      window.removeEventListener('resize', recalc);
      window.removeEventListener('scroll', onScroll);
      [bgRaf, growRaf, tickRaf].forEach((id) => cancelAnimationFrame(id));
    },
  };
}
