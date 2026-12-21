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
