/**
 * Файлы, взятые кнопкой «С Google Диска» на этой странице (доработки 08.12.2026, П4): `uploadFile`
 * передаёт у них `origin: 'gdrive'`, окно «Прикрепить файл» показывает отметку. Только в памяти
 * страницы: файл с компьютера сюда не попадает.
 */
const fromDrive = new WeakSet<File>();

export function markGdriveFile(file: File): File {
  fromDrive.add(file);
  return file;
}

export function isGdriveFile(file: File): boolean {
  return fromDrive.has(file);
}

/**
 * Файлы поля `AttachFilesInput` (доработки 08.12.2026, П1; прототип v203 `gdBind`): свои — с
 * компьютера, `drive` — с Google Диска. Новый выбор с компьютера заменяет только свои; у поля на один
 * файл — остаётся последний выбранный, откуда бы он ни был.
 */
export interface AttachFiles {
  own: readonly File[];
  drive: readonly File[];
}

export const NO_ATTACH_FILES: AttachFiles = { own: [], drive: [] };

/** Выбор с компьютера. */
export function pickOwnFiles(
  s: AttachFiles,
  files: readonly File[],
  multiple: boolean,
): AttachFiles {
  if (multiple) return { own: [...files], drive: s.drive };
  return files.length ? { own: files.slice(-1), drive: [] } : { own: [], drive: s.drive };
}

/** Выбор с Google Диска: файл с тем же названием второй раз не встаёт (прототип `gdBind`). */
export function addDriveFiles(
  s: AttachFiles,
  files: readonly File[],
  multiple: boolean,
): AttachFiles {
  if (!multiple) return files.length ? { own: [], drive: files.slice(-1) } : s;
  const names = new Set(s.drive.map((f) => f.name));
  const fresh = files.filter((f) => !names.has(f.name) && names.add(f.name));
  return { own: s.own, drive: [...s.drive, ...fresh] };
}

/** «×» («Не прикреплять») у файла с Google Диска. */
export function dropDriveFile(s: AttachFiles, file: File): AttachFiles {
  return { own: s.own, drive: s.drive.filter((f) => f !== file) };
}

/** Все файлы поля — для `onPick`. */
export const attachFilesOf = (s: AttachFiles): File[] => [...s.own, ...s.drive];
