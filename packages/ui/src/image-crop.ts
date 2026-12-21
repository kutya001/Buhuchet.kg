/**
 * Обрезка и уменьшение картинки в браузере — общая часть службы картинок (этап 0 пакета сайта и
 * мини-доработок 20.12.2026, п. 3 карточки этапа): сервер принимает уже готовую картинку и проверяет её
 * тип и размер (`imageProblem` в `@buhuchet/domain`). Пользуется фото профиля (прототип v214
 * modules/profile.js `pfPhotoPick`); фото сайта и логотипы «Наших клиентов» — в этапе 1.
 */

/** Квадрат по центру картинки — по меньшей стороне (прототип `pfPhotoPick`: `s=Math.min(w,h)`). */
export function centerSquare(w: number, h: number): { x: number; y: number; k: number } {
  const k = Math.min(w, h);
  return { x: (w - k) / 2, y: (h - k) / 2, k };
}

/**
 * Вырезать квадрат по центру и сжать до `side` × `side` JPEG с качеством `quality`; браузер не смог
 * прочитать файл (HEIC вне Safari, повреждённый) — null.
 */
export function cropSquareJpeg(file: Blob, side: number, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const { x, y, k } = centerSquare(img.naturalWidth, img.naturalHeight);
      if (!k) return resolve(null);
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.drawImage(img, x, y, k, k, 0, 0, side, side);
      canvas.toBlob(resolve, 'image/jpeg', quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Кадр под форму фото сайта (прототип v212 `sitePhotoCropDlg`): самая большая рамка с отношением сторон
 * `ratio` (ширина / высота), сдвинутая на `fx`, `fy` процентов свободного места; итог — не шире `maxWidth`.
 */
export function shapeCrop(
  w0: number,
  h0: number,
  ratio: number,
  fx: number,
  fy: number,
  maxWidth: number,
): { sx: number; sy: number; cw: number; ch: number; w: number; h: number } {
  let cw = w0;
  let ch = w0 / ratio;
  if (ch > h0) {
    ch = h0;
    cw = h0 * ratio;
  }
  const clamp = (v: number) => Math.min(100, Math.max(0, v)) / 100;
  const w = Math.max(1, Math.min(maxWidth, Math.round(cw)));
  return {
    sx: (w0 - cw) * clamp(fx),
    sy: (h0 - ch) * clamp(fy),
    cw,
    ch,
    w,
    h: Math.max(1, Math.round(w / ratio)),
  };
}

/** Вырезать кадр `shapeCrop` и сжать в JPEG; браузер не смог прочитать файл — null. */
export function cropShapeJpeg(
  file: Blob,
  opts: { ratio: number; fx: number; fy: number; maxWidth: number; quality: number },
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) return resolve(null);
      const r = shapeCrop(
        img.naturalWidth,
        img.naturalHeight,
        opts.ratio,
        opts.fx,
        opts.fy,
        opts.maxWidth,
      );
      const canvas = document.createElement('canvas');
      canvas.width = r.w;
      canvas.height = r.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.drawImage(img, r.sx, r.sy, r.cw, r.ch, 0, 0, r.w, r.h);
      canvas.toBlob(resolve, 'image/jpeg', opts.quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}
