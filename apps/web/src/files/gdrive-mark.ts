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
