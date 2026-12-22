/**
 * Анимации появления блоков и счётчики «Цифр» (прототип v212 `stAnimMount`): блок проявляется, когда доходит
 * до экрана, число «набегает» от нуля. Посетителю с «меньше движения» — сразу итог. Возвращает отмену.
 */
export function mountSiteAnimations(el: HTMLElement): () => void {
  const blocks = [...el.querySelectorAll<HTMLElement>('.st-anim .st-av')];
  const nums = [...el.querySelectorAll<HTMLElement>('[data-st-cnt]')];
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frames: number[] = [];
  const count = (n: HTMLElement) => {
    if (n.dataset.done) return;
    n.dataset.done = '1';
    const total = Number(n.dataset.stCnt);
    const pre = n.dataset.pre ?? '';
    const post = n.dataset.post ?? '';
    const show = (v: number) => {
      n.textContent = `${pre}${v.toLocaleString('ru-RU')}${post}`;
    };
    if (reduce || !total) return show(total);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 1200);
      show(Math.round(total * (1 - (1 - k) ** 3)));
      if (k < 1) frames.push(requestAnimationFrame(step));
    };
    frames.push(requestAnimationFrame(step));
  };
  if (reduce || typeof IntersectionObserver !== 'function') {
    for (const b of blocks) b.classList.add('st-vis');
    nums.forEach(count);
    return () => frames.forEach(cancelAnimationFrame);
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('st-vis');
        e.target.querySelectorAll<HTMLElement>('[data-st-cnt]').forEach(count);
        io.unobserve(e.target);
      }
    },
    { threshold: 0.12 },
  );
  for (const b of blocks) io.observe(b);
  nums.filter((n) => !n.closest('.st-av')).forEach(count);
  return () => {
    io.disconnect();
    frames.forEach(cancelAnimationFrame);
  };
}
