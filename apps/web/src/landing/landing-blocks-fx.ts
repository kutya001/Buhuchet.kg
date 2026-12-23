/*
 * Движение блоков лендинга (решение заказчика 23.12.2026; прототип v215 modules/landing-fx.js): появление
 * при прокрутке, ползунок «Было и стало», спираль отчётов, сцены функций, окно «Как это выглядит», дорога
 * «Как начать», щит, вопросы и герб. Разметка — landing-sections.tsx, стили — landing-page.css.
 *
 * Блоки «живые»: скрипт меняет их сам, мимо React, поэтому содержимое страницы React рисует один раз
 * (`LandingMain` в memo). Всё, что запущено здесь, останавливает `stop`: повторный запуск (строгий режим
 * React, возврат на страницу) начинает с чистого листа.
 */

export interface BlocksFxTexts {
  /** `land.sp.states`: просрочен | сдан | на этой неделе | впереди. */
  spiralStates: string;
  /** `land.look.done` с подстановками {отчёт} и {клиент}. */
  lookDone: string;
  /** Подпись «1 | 2 | 3» этапа в окне «Как это выглядит»: статусы «В работе» и «Сдан». */
  inWork: string;
  submitted: string;
}

export interface BlocksFxOptions {
  texts: BlocksFxTexts;
}

export interface BlocksFx {
  /** Заставка улетела: плакаты и рисунки оживают. */
  reveal(): void;
  stop(): void;
}

const one = <T extends Element = HTMLElement>(root: ParentNode, sel: string) =>
  root.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(root: ParentNode, sel: string) => [
  ...root.querySelectorAll<T>(sel),
];

/** Общее для блоков (прототип `C`). */
interface Ctx {
  main: HTMLElement;
  anim: boolean;
  /** Что сейчас на экране. */
  seen: Set<Element>;
  live: () => boolean;
  width: () => number;
  after: (ms: number, f: () => void) => number;
  every: (ms: number, f: () => void) => void;
  wait: (ms: number) => Promise<void>;
  on: <E extends Event = Event>(target: EventTarget, type: string, f: (event: E) => void) => void;
  watch: (
    els: (Element | null)[],
    f: (e: IntersectionObserverEntry, o: IntersectionObserver) => void,
    threshold?: number | number[],
    rootMargin?: string,
  ) => void;
  /** Кадры от 0 до 1 за `ms`; возвращает остановку. Без анимаций — сразу 1. */
  frames: (ms: number, f: (k: number) => void, wait?: number) => () => void;
  cleanup: (f: () => void) => void;
}

/** Блоки появляются при прокрутке; число — сколько соседей встают друг за другом. */
const REVEAL: readonly (readonly [string, number])[] = [
  ['.lx-nm', 4],
  [
    '.lx-sec>h2,.lx-band h2,.lx-ba h2,.lx-spi h2,.lx-emb h2,.lx-sq8 h2,.lx-fqa h2,.lx-spi .lx-sub,.lx-lg,.lx-ban,.lx-cts,.lx-sq8 .lx-sub,#lx-shl,.lx-fqa .lx-tile,.lx-st,.lx-pic,.lx-vid,.lx-emb .lp-emb-svg,.lx-quote,.lx-more,.lx-fx2 .lx-stg',
    0,
  ],
  ['.lx-g3 .lx-card', 3],
  ['.lx-cg', 2],
  ['.lx-steps li', 4],
  ['.lx-lvl li', 5],
  ['.lx-emb li', 3],
  ['.lx-f6 .lx-ac', 6],
  ['.lx-prc>.lx-card', 3],
  ['.lx-fql .lx-ac', 9],
];

export function startBlocksFx(
  root: HTMLElement,
  anim: boolean,
  { texts }: BlocksFxOptions,
): BlocksFx {
  const main = one(root, 'main');
  if (!main) return { reveal() {}, stop() {} };
  let alive = true;
  const undo: (() => void)[] = [];
  const C: Ctx = {
    main,
    anim,
    seen: new Set(),
    live: () => alive,
    width: () => document.documentElement.clientWidth,
    after(ms, f) {
      const t = window.setTimeout(() => {
        if (alive) f();
      }, ms);
      undo.push(() => window.clearTimeout(t));
      return t;
    },
    every(ms, f) {
      const t = window.setInterval(() => {
        if (!document.hidden) f();
      }, ms);
      undo.push(() => window.clearInterval(t));
    },
    wait: (ms) => new Promise((done) => C.after(ms, done)),
    on(target, type, f) {
      const h = (e: Event) => f(e as never);
      target.addEventListener(type, h);
      undo.push(() => target.removeEventListener(type, h));
    },
    watch(els, f, threshold = 0.15, rootMargin = '0px') {
      if (!('IntersectionObserver' in window)) return;
      const o = new IntersectionObserver((entries) => entries.forEach((e) => f(e, o)), {
        threshold,
        rootMargin,
      });
      undo.push(() => o.disconnect());
      for (const el of els) if (el) o.observe(el);
    },
    frames(ms, f, wait = 0) {
      if (!anim) {
        f(1);
        return () => {};
      }
      let on = true;
      const t0 = performance.now() + wait;
      const step = (t: number) => {
        if (!on || !alive) return;
        const k = Math.min(1, Math.max(0, (t - t0) / ms));
        f(k);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      return () => {
        on = false;
      };
    },
    cleanup: (f) => undo.push(f),
  };

  reveal(C, slider(C));
  spiral(C, texts);
  all(main, '.lx-f6').forEach((box) => features(C, box));
  shield(C);
  faq(C);
  emblem(C);

  let shown = false;
  return {
    reveal() {
      if (shown || !alive) return;
      shown = true;
      // Плакат двигается, пока его видно хотя бы на треть; остальные рисунки — пока они на экране.
      C.watch(
        all(main, '.lx-ps section'),
        (e) => {
          const c = e.target.classList;
          if (!e.isIntersecting) c.remove('lx-play');
          else if (e.intersectionRatio >= 0.32) c.add('lx-play', 'lx-vis');
        },
        [0, 0.33],
      );
      C.watch(
        all(
          main,
          '.lx-wh,.lx-s7 li,.lx-stg,.lx-mst,.lx-desk,.lx-nm,#lx-shl,#lx-fqt,.lx-ban,.lx-cg',
        ),
        (e) => {
          e.target.classList.toggle('lx-play2', e.isIntersecting);
          C.seen[e.isIntersecting ? 'add' : 'delete'](e.target);
        },
      );
      desk(C, texts);
      way(C);
    },
    stop() {
      alive = false;
      undo.forEach((f) => f());
    },
  };
}

function reveal(C: Ctx, sweep: () => void) {
  if (!C.anim) return;
  const items: HTMLElement[] = [];
  for (const [sel, each] of REVEAL) {
    all(C.main, sel).forEach((x, i) => {
      x.classList.add('lx-rv');
      x.style.setProperty('--d', String(each ? i % each : 0));
      items.push(x);
    });
  }
  C.watch(
    items,
    (e, o) => {
      if (!e.isIntersecting) return;
      o.unobserve(e.target);
      e.target.classList.add('lx-vis');
      if (e.target.id === 'lx-st') sweep();
    },
    0.12,
    '0px 0px -6% 0px',
  );
}

/** «Было и стало»: ползунок сам проезжает один раз, дальше его ведёт человек. */
function slider(C: Ctx): () => void {
  const box = one(C.main, '#lx-st');
  const range = box && one<HTMLInputElement>(box, '#lx-rg0');
  if (!box || !range) return () => {};
  let on = false;
  let stop = () => {};
  const end = () => (C.width() <= 640 ? 11 : 50);
  const set = (value: number) => {
    const v = Math.max(0, Math.min(100, value));
    box.style.setProperty('--x', `${v}%`);
    box.classList.toggle('lx-lo', v < 24);
    box.classList.toggle('lx-hi', v > 74);
    range.value = String(v);
  };
  const at = (e: PointerEvent) => {
    const b = box.getBoundingClientRect();
    set(((e.clientX - b.left) / b.width) * 100);
  };
  C.on<PointerEvent>(box, 'pointerdown', (e) => {
    stop();
    on = true;
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      // Указатель уже отпущен — ведём без захвата.
    }
    at(e);
  });
  C.on<PointerEvent>(box, 'pointermove', (e) => {
    if (on) at(e);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    C.on(box, type, () => {
      on = false;
    });
  }
  C.on(range, 'input', () => {
    stop();
    set(Number(range.value));
  });
  set(C.anim ? 92 : end());
  return () => {
    if (on) return;
    const to = end();
    stop = C.frames(
      1700,
      (k) => set(92 + (to - 92) * (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2)),
      700,
    );
  };
}

/** Точки спирали отчётов: `k` — 0 просрочен, 1 сдан, 2 на этой неделе, 3 впереди. */
export interface SpiralDot {
  x: number;
  y: number;
  r: number;
  k: 0 | 1 | 2 | 3;
  text: string;
}
const DOTS = 74;
const LATE = 61;
const FIRMS = ['«Ала-Тоо Трейд»', '«Нур Логистик»', '«Стройсервис»', '«Альфа»'];
const REPORTS = ['НДС', 'Соцфонд', 'Налог с продаж', 'Налог у источника'];

/** Каждая точка — отчёт клиента (фирмы выдуманные, часть картинки). */
export function spiralDots(): SpiralDot[] {
  const out: SpiralDot[] = [];
  for (let i = 0, a = 0; i < DOTS; i += 1) {
    const q = 22 + a * 11.6;
    const r = 5.5 + q * 0.043;
    out.push({
      x: 300 + q * Math.cos(-a - 0.5),
      y: 300 + q * Math.sin(-a - 0.5),
      r,
      k: i === LATE ? 0 : i < LATE ? 1 : i < 68 ? 2 : 3,
      text: `${REPORTS[i % 4]}, ОсОО ${FIRMS[(i * 3 + (i >> 2)) % 4]}`,
    });
    a += (r * 2 + 6) / Math.max(q, 26);
  }
  return out;
}

/** Сама выбирает случайные точки, после нажатия ждёт шесть секунд и продолжает. */
function spiral(C: Ctx, texts: BlocksFxTexts) {
  const svg = one<SVGSVGElement>(C.main, '#lx-sp');
  const cap = one(C.main, '#lx-cap');
  if (!svg || !cap) return;
  const names = texts.spiralStates.split('|').map((x) => x.trim());
  const dots = spiralDots();
  const circle = (cls: string) => {
    const x = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    if (cls) x.setAttribute('class', cls);
    return x;
  };
  const place = (x: SVGCircleElement, d: SpiralDot, r: number) => {
    x.setAttribute('cx', String(d.x));
    x.setAttribute('cy', String(d.y));
    x.setAttribute('r', String(r));
  };
  const tones = [
    'var(--b-red)',
    'var(--bu-green)',
    'var(--b-yellow)',
    'var(--bu-border-strong)',
  ] as const;
  svg.replaceChildren(
    ...dots.map((d, i) => {
      const c = circle('');
      place(c, d, d.r);
      c.setAttribute('fill', tones[d.k]);
      c.style.setProperty('--i', String(i));
      return c;
    }),
  );
  const ring = circle('lx-ring');
  const ripple = circle('lx-rpl');
  svg.append(ring, ripple);

  // Место под самую длинную надпись занято сразу (невидимые копии): смена точки не двигает соседний текст.
  const span = (cls = '') => {
    const x = document.createElement('span');
    if (cls) x.className = cls;
    return x;
  };
  const pill = span('lx-cp1');
  const lines = span('lx-cp2');
  const text = span();
  lines.append(
    ...[...new Set(dots.map((d) => d.text))].map((t) => {
      const i = document.createElement('i');
      i.setAttribute('aria-hidden', 'true');
      i.textContent = t;
      return i;
    }),
    text,
  );
  cap.replaceChildren(pill, lines);

  let cur = -1;
  let on = false;
  let timer = 0;
  let last = 0;
  const pick = (i: number) => {
    if (i === cur) return;
    cur = i;
    const d = dots[i]!;
    place(ring, d, d.r + 6);
    Object.assign(ring.style, { cx: `${d.x}px`, cy: `${d.y}px`, r: `${d.r + 6}px` });
    const name = names[d.k] ?? '';
    const label = span(`lx-pill ${['lx-r', 'lx-g', 'lx-y', ''][d.k]}`.trim());
    label.textContent = name;
    pill.replaceChildren(label);
    const line = span();
    line.textContent = d.text;
    text.replaceChildren(line);
    svg.setAttribute('aria-valuenow', String(i + 1));
    svg.setAttribute('aria-valuetext', `${name}: ${d.text}`);
  };
  const hop = (i: number) => {
    pick(i);
    place(ripple, dots[i]!, dots[i]!.r + 4);
    ripple.classList.remove('lx-go');
    void ripple.getBoundingClientRect();
    ripple.classList.add('lx-go');
  };
  const byKind = [0, 1, 2, 3].map((k) => dots.flatMap((d, i) => (d.k === k ? [i] : [])));
  const any = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
  const next = (ms: number) => {
    window.clearTimeout(timer);
    if (on && C.anim) timer = C.after(ms, step);
  };
  function step() {
    let kind = last;
    do kind = any([1, 1, 1, 0, 2, 2, 3, 3]);
    while (kind === last && kind !== 1);
    last = kind;
    const list = byKind[kind]!;
    let i = any(list);
    while (i === cur && list.length > 1) i = any(list);
    hop(i);
    next(1900);
  }
  pick(LATE);
  C.watch(
    [svg],
    (e) => {
      on = e.isIntersecting;
      next(1500);
    },
    0.3,
  );
  const near = (e: PointerEvent) => {
    const b = svg.getBoundingClientRect();
    const x = 68 + ((e.clientX - b.left) / b.width) * 464;
    const y = 78 + ((e.clientY - b.top) / b.height) * 464;
    let best = 0;
    let far = Infinity;
    dots.forEach((d, i) => {
      const q = Math.hypot(d.x - x, d.y - y);
      if (q < far) {
        far = q;
        best = i;
      }
    });
    if (far >= 34) return;
    next(6000);
    if (e.type === 'pointermove') pick(best);
    else hop(best);
  };
  C.on<PointerEvent>(svg, 'pointerdown', near);
  C.on<PointerEvent>(svg, 'pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.buttons) near(e);
  });
  C.on<KeyboardEvent>(svg, 'keydown', (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    next(6000);
    hop((cur + d + DOTS) % DOTS);
  });
}

/**
 * «Возможности»: на ПК открыта одна функция и её сцена — сами листаются, пока человек не нажал; на телефоне
 * — обычные раскрывающиеся строки.
 */
function features(C: Ctx, box: HTMLElement) {
  const list = all<HTMLDetailsElement>(box, ':scope>.lx-ac');
  const stage = box.nextElementSibling as HTMLElement | null;
  if (!stage || list.length === 0) return;
  const scenes = all<SVGElement>(stage, '.lx-scn');
  const wide = () => C.width() >= 821;
  let cur = 0;
  let auto = C.anim;
  let over = false;
  let t = 0;
  const show = (n: number) => {
    cur = n;
    t = 0;
    if (wide())
      list.forEach((d, i) => {
        d.open = i === n;
      });
    scenes.forEach((s, i) => s.classList.toggle('lx-on', i === n));
    stage.style.setProperty('--sb', getComputedStyle(list[n]!).getPropertyValue('--sb'));
  };
  list.forEach((d, i) => {
    const summary = one(d, 'summary');
    if (!summary) return;
    C.on(summary, 'click', (e) => {
      auto = false;
      box.classList.remove('lx-auto');
      if (!wide()) return;
      e.preventDefault();
      show(i);
    });
  });
  box.classList.toggle('lx-auto', auto);
  C.on(box, 'pointerenter', () => {
    over = true;
  });
  C.on(box, 'pointerleave', () => {
    over = false;
  });
  if (auto) {
    C.every(100, () => {
      const go = auto && wide() && C.seen.has(stage) && !over;
      box.style.setProperty('--ps', go ? 'running' : 'paused');
      if (go && (t += 100) >= 6500) show((cur + 1) % list.length);
    });
  }
  show(0);
}

type RowKind = 'late' | 'soon' | 'done';

/** «Как это выглядит»: курсор сам отмечает сдачу, плашки фильтруют список. */
function desk(C: Ctx, texts: BlocksFxTexts) {
  const box = one(C.main, '#lx-desk');
  const app = box && one(box, '#lx-app');
  const cursor = box && one<SVGElement>(box, '#lx-cur');
  const toast = box && one(box, '#lx-tst');
  if (!box || !app || !cursor || !toast) return;
  const rows = all(app, '.lx-row[data-k]');
  const chips = all(app, '[data-f]');
  const count = (k: RowKind) => one(app, `[data-f="${k}"] b`)!;
  const kinds: readonly RowKind[] = ['late', 'soon', 'done'];
  const start = Object.fromEntries(kinds.map((k) => [k, Number(count(k).textContent)])) as Record<
    RowKind,
    number
  >;
  const keep = rows.map((r) => {
    const s = one(r, '.lx-s')!;
    return {
      row: r.className,
      stage: s.className,
      html: [...s.childNodes].map((n) => n.cloneNode(true)),
    };
  });
  let run = 0;
  let filter = '';
  const put = (k: RowKind, v: number) => {
    const b = count(k);
    b.textContent = String(v);
    b.classList.remove('lx-up');
    void b.offsetWidth;
    b.classList.add('lx-up');
  };
  const reset = () => {
    rows.forEach((r, i) => {
      const s = one(r, '.lx-s')!;
      r.className = keep[i]!.row;
      s.className = keep[i]!.stage;
      s.replaceChildren(...keep[i]!.html.map((n) => n.cloneNode(true)));
    });
    kinds.forEach((k) => {
      count(k).textContent = String(start[k]);
    });
    toast.classList.remove('lx-on');
  };
  const state = (r: HTMLElement, n: 1 | 2 | 3, text: string) => {
    const s = one(r, '.lx-s')!;
    s.className = `lx-s lx-${['k', 'b', 'g'][n - 1]}`;
    all(s, 'i').forEach((x, i) => x.classList.toggle('lx-on', i < n));
    s.lastChild!.textContent = text;
    void s.offsetWidth;
    s.classList.add('lx-pul');
  };

  async function story() {
    const id = ++run;
    const ok = () => id === run && C.live();
    const press = async (r: HTMLElement) => {
      const a = box!.getBoundingClientRect();
      const b = one(r, '.lx-s')!.getBoundingClientRect();
      cursor!.style.opacity = '1';
      cursor!.style.transform = `translate(${b.left - a.left + b.width * 0.6}px,${b.top - a.top + b.height * 0.55}px)`;
      await C.wait(1100);
      if (!ok()) return false;
      r.classList.add('lx-hit');
      cursor!.classList.add('lx-dw');
      await C.wait(170);
      cursor!.classList.remove('lx-dw');
      await C.wait(180);
      r.classList.remove('lx-hit');
      return ok();
    };
    const done = async (r: HTMLElement, from: RowKind, left: number, sent: number) => {
      state(r, 3, texts.submitted);
      r.classList.remove('lx-r');
      r.classList.add('lx-dn');
      put(from, left);
      put('done', sent);
      one(toast!, 'span')!.textContent = texts.lookDone
        .replace('{отчёт}', one(r, '.lx-t')?.textContent ?? '')
        .replace('{клиент}', one(r, 'b')?.textContent ?? '');
      toast!.classList.add('lx-on');
      await C.wait(2300);
      if (ok()) toast!.classList.remove('lx-on');
      return ok();
    };
    const near = rows.find((r) => r.dataset.k === 'soon');
    const late = rows.find((r) => r.dataset.k === 'late');
    if (!near && !late) return;
    while (ok()) {
      if (!C.seen.has(box!)) {
        await C.wait(500);
        continue;
      }
      await C.wait(900);
      if (!ok()) return;
      let sent = start.done;
      if (near) {
        if (!(await press(near))) return;
        state(near, 2, texts.inWork);
        await C.wait(800);
        if (!ok() || !(await press(near))) return;
        if (!(await done(near, 'soon', Math.max(0, start.soon - 1), ++sent))) return;
      }
      if (late) {
        if (!(await press(late))) return;
        if (!(await done(late, 'late', Math.max(0, start.late - 1), ++sent))) return;
      }
      cursor!.style.opacity = '0';
      await C.wait(2200);
      if (ok()) reset();
    }
  }

  chips.forEach((b) =>
    C.on(b, 'click', () => {
      run += 1;
      cursor.style.opacity = '0';
      reset();
      filter = filter === b.dataset.f ? '' : (b.dataset.f ?? '');
      chips.forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.f === filter)));
      rows.forEach((r) => r.classList.toggle('lx-hid', !!filter && r.dataset.k !== filter));
      if (!filter && C.anim)
        C.after(1500, () => {
          if (!filter) void story();
        });
    }),
  );
  C.cleanup(() => {
    run += 1;
    reset();
  });
  if (!C.anim) return;
  C.watch(
    [box],
    (e, o) => {
      if (!e.isIntersecting) return;
      o.disconnect();
      box.classList.add('lx-go');
      app.classList.add('lx-vis');
      C.after(1400, () => {
        if (!filter) void story();
      });
    },
    0.2,
  );
}

/** «Как начать»: папка едет по дороге и открывает шаги. */
function way(C: Ctx) {
  const road = one<SVGPathElement>(C.main, '#lx-w1');
  const folder = one<SVGGElement>(C.main, '#lx-mk');
  if (!road || !folder) return;
  const length = road.getTotalLength();
  const nodes = all<SVGElement>(C.main, '.lx-nd');
  const steps = all(C.main, '.lx-s7 li');
  const stops = [150, 450, 750, 1050];
  const end = 0.955;
  road.style.strokeDasharray = String(length);
  const at = (k: number) => {
    const p = road.getPointAtLength(length * k);
    road.style.strokeDashoffset = String(length * (1 - k));
    folder.setAttribute('transform', `translate(${p.x} ${p.y - 26})`);
    stops.forEach((x, i) => {
      if (p.x < x - 6) return;
      nodes[i]?.classList.add('lx-on');
      steps[i]?.classList.add('lx-on');
    });
  };
  if (!C.anim) return at(end);
  at(0.03);
  C.watch(
    [one<SVGElement>(C.main, '#lx-way')],
    (e, o) => {
      if (!e.isIntersecting) return;
      o.disconnect();
      C.frames(
        4200,
        (k) => at(0.03 + (end - 0.03) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)),
        300,
      );
    },
    0.6,
  );
}

/** Щит: пять слоёв загораются по очереди или по нажатию. */
function shield(C: Ctx) {
  const tile = one(C.main, '#lx-shl');
  const buttons = all(C.main, '#lx-lvl button');
  if (!tile || buttons.length === 0) return;
  const layers = all<SVGElement>(tile, '.lx-lv');
  const captions = all<SVGElement>(tile, '.lx-ci');
  let n = 0;
  let t = 0;
  let auto = C.anim;
  const show = (i: number) => {
    n = i;
    t = 0;
    buttons.forEach((x, k) => x.setAttribute('aria-pressed', String(k === i)));
    for (const list of [layers, captions])
      list.forEach((x, k) => x.classList.toggle('lx-on', k === i));
  };
  for (const list of [buttons, layers])
    list.forEach((x, i) =>
      C.on(x, 'click', () => {
        auto = false;
        show(i);
      }),
    );
  if (auto) {
    C.every(200, () => {
      if (auto && C.seen.has(tile) && (t += 200) >= 3200) show((n + 1) % buttons.length);
    });
  }
  show(0);
}

/** Вопросы: открыли вопрос — «?» на рисунке становится «!». */
function faq(C: Ctx) {
  const tile = one(C.main, '#lx-fqt');
  if (!tile) return;
  let timer = 0;
  all<HTMLDetailsElement>(C.main, '.lx-fql details').forEach((d) =>
    C.on(d, 'toggle', () => {
      if (!d.open) return;
      tile.classList.add('lx-ans');
      window.clearTimeout(timer);
      timer = C.after(3200, () => tile.classList.remove('lx-ans'));
    }),
  );
}

/** Герб: приближается к солнцу, весам и спирали по очереди или по нажатию. */
function emblem(C: Ctx) {
  const box = one(C.main, '#lx-e9');
  const seal = box && one<SVGGElement>(box, '.e-seal');
  if (!box || !seal) return;
  const buttons = all(box, 'li button');
  let n = -1;
  let t = 0;
  let on = false;
  let auto = C.anim;
  let turn = 0;
  const show = (k: number) => {
    n = k;
    t = 0;
    if (k < 0) delete box.dataset.z;
    else box.dataset.z = String(k);
    buttons.forEach((x, i) => x.setAttribute('aria-pressed', String(i === k)));
    if (C.anim) seal.style.transform = `rotate(${(turn += 360)}deg)`;
  };
  for (const list of [buttons, all<SVGElement>(box, '.e-part')])
    list.forEach((x, i) =>
      C.on(x, 'click', () => {
        auto = false;
        show(n === i ? -1 : i);
      }),
    );
  if (!auto) return;
  C.watch(
    [box],
    (e) => {
      on = e.isIntersecting;
    },
    0.3,
  );
  C.every(200, () => {
    if (on && auto && (t += 200) >= (n < 0 ? 2200 : 5200)) show(n > 1 ? -1 : n + 1);
  });
}
