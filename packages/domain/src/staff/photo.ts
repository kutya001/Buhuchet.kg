import type { IsoDate } from '../common/dates';
import { imageProblem } from '../common/image';

/*
 * Фото профиля сотрудника (доработки 20.12.2026, П6; прототип v214 modules/profile.js `pfPhotoPick`,
 * `pfPhotoDel`, `pfAskDlg`): квадрат 512 × 512 JPEG. Браузер вырезает квадрат по центру и сжимает фото
 * до отправки, сервер принимает только готовый JPEG и проверяет его по содержимому.
 */

/** Сторона фото профиля, точек. */
export const PHOTO_SIDE = 512;

/** Качество JPEG при сжатии в браузере (прототип `toDataURL('image/jpeg', .85)`). */
export const PHOTO_JPEG_QUALITY = 0.85;

/** Исходный файл, который можно выбрать (проверка браузера, прототип `PF_PH_MAX`): до 10 МБ. */
export const PHOTO_SOURCE_MAX_BYTES = 10 * 1048576;

/**
 * Готовое фото, которое принимает сервер: 512 × 512 JPEG весит до ~200 КБ, предел — 512 КБ (с запасом и
 * ниже общего предела тела запроса API).
 */
export const PHOTO_MAX_BYTES = 512 * 1024;

/** Типы, которые окно выбора файла предлагает (HEIC — если браузер умеет его прочитать). */
export const PHOTO_PICK_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';

/** Ссылка на фото живёт 15 минут, как все ссылки на файлы. */
export const PHOTO_LINK_SECONDS = 15 * 60;

/**
 * Что не так с готовым фото (общая служба картинок `common/image.ts`): вес, затем тип по первым байтам
 * (только JPEG), затем размер из заголовка — не больше 512 × 512 точек, как его готовит браузер.
 */
export function photoProblem(
  bytes: Uint8Array,
): 'photo_too_large' | 'photo_type' | 'photo_side' | null {
  const problem = imageProblem(bytes, {
    types: ['image/jpeg'],
    maxBytes: PHOTO_MAX_BYTES,
    maxSide: PHOTO_SIDE,
  });
  if (problem === 'too_large') return 'photo_too_large';
  if (problem === 'type') return 'photo_type';
  if (problem === 'side') return 'photo_side';
  return null;
}

/** Тексты ответов сервера о фото. */
export const PHOTO_MESSAGES = {
  photo_too_large: 'Фото больше 512 КБ: сожмите его',
  photo_type: 'Фото профиля — картинка JPG',
  photo_side: 'Фото больше 512 × 512 точек: выберите его заново',
  photo_none: 'Фото профиля нет',
} as const;

/** «Попросить дополнить профиль» — не чаще раза в день: ключ события на день по Бишкеку. */
export const profileAskKey = (today: IsoDate): string => `profile_ask:${today}`;
