/**
 * Отдать файл браузеру на скачивание. Отдельно от `export.ts`: без текстов словаря, поэтому её берут и
 * страницы вне программы (дашборд по ссылке, аудит 06.12.2026, Н-60: тексты страницы — по её импортам).
 */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
