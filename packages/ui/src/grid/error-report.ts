import { createContext } from 'react';

/**
 * «Сообщить об ошибке» под «Не удалось загрузить список» (доработки 28.11.2026, блок 2, пункт 2;
 * прототип v169 ui/grid.js `data-a="reqbug"`): что показать и что сделать по нажатию задаёт оболочка
 * сайта — открыть форму ошибки с текстом в «Что случилось». Нет значения — ссылки нет (Админка,
 * страница без оболочки).
 */
export interface GridErrorReport {
  label: string;
  report: (what: string) => void;
}

export const GridErrorReportContext = createContext<GridErrorReport | null>(null);
