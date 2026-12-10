/**
 * Прикрепить файл с Google Диска (доработки 08.12.2026, П1–П5; прототип v203 `modules/gdrive.js`): окно
 * выбора Google (Google Picker) с доступом только к выбранным файлам (`drive.file`), браузер скачивает
 * файл и загружает копию обычным путём. Здесь — что откуда и в каком виде скачивается.
 */

/** Откуда файл (`files.origin`): `gdrive` — взят кнопкой «С Google Диска»; пусто — обычная загрузка. */
export const FILE_ORIGINS = ['gdrive'] as const;
export type FileOrigin = (typeof FILE_ORIGINS)[number];

/** Вид доступа Google: только файлы, которые пользователь выбрал сам (П5). */
export const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const GOOGLE_APPS = 'application/vnd.google-apps.';
const PDF = 'application/pdf';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Как скачать файл Google Диска (П3): обычный файл — как есть (`download`); документ и презентация
 * Google — как PDF, таблица Google — как Excel (`export`); остальное, что не файл (папки, ярлыки, формы,
 * сайты, карты, рисунки), — нельзя (`null`, «Этот файл Google нельзя прикрепить»).
 */
export type GdriveFetch =
  | { kind: 'download' }
  | { kind: 'export'; mimeType: string; extension: '.pdf' | '.xlsx' };

const EXPORTS: Readonly<Record<string, GdriveFetch>> = {
  [`${GOOGLE_APPS}document`]: { kind: 'export', mimeType: PDF, extension: '.pdf' },
  [`${GOOGLE_APPS}presentation`]: { kind: 'export', mimeType: PDF, extension: '.pdf' },
  [`${GOOGLE_APPS}spreadsheet`]: { kind: 'export', mimeType: XLSX, extension: '.xlsx' },
};

export function gdriveFetchOf(mimeType: string): GdriveFetch | null {
  if (!mimeType.startsWith(GOOGLE_APPS)) return { kind: 'download' };
  return EXPORTS[mimeType] ?? null;
}

/**
 * Имя прикрепляемого файла (П3): как на Google Диске; у документа, таблицы и презентации Google —
 * с расширением (.pdf, .xlsx), если его ещё нет.
 */
export function gdriveFileName(name: string, how: GdriveFetch): string {
  const base = name.trim() || 'Файл';
  if (how.kind !== 'export') return base;
  return base.toLowerCase().endsWith(how.extension) ? base : `${base}${how.extension}`;
}
