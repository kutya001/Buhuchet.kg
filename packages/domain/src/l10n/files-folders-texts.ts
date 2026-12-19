import { FOLDER_MESSAGES, type FolderProblem } from '../files/folders';
import type { UiTextDefault } from './texts';

const FM = 'Файловый менеджер';

/**
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 modules/files.js — `FMAIN`, `fdSideHtml`,
 * `fdEditDlg`, `fdDel`, `fMoveDlg`, `fdChipsHtml`, `uploadDlg`; modules/contractor-card.js — вкладка
 * «Файлы»): основные и свои папки, окна «Новая папка», «Переместить в папку», запись истории.
 */
export const FILES_FOLDERS_TEXTS = {
  // Основные папки (прототип `FMAIN`).
  'files.fold.rep': { ru: 'Отчёты', section: FM },
  'files.fold.doc': { ru: 'Документы компании', section: FM },
  'files.fold.pay': { ru: 'Оплаты налогов', section: FM },
  'files.fold.in': { ru: 'Переводы контрагента', section: FM },
  'files.fold.prj': { ru: 'Проекты и услуги', section: FM },
  'files.fold.fee': { ru: 'Оплата за обслуживание', section: FM },
  'files.fold.task': { ru: 'Задачи', section: FM },
  'files.fold.from': { ru: 'Файлы от контрагентов', section: FM },
  'files.fold.oth': { ru: 'Прочие', section: FM },
  // Панель папок «Файлового менеджера» (прототип `fdSideHtml`, `renderFiles`).
  'files.fold.panel': { ru: 'Папки', section: FM },
  'files.fold.all': { ru: 'Все файлы', section: FM },
  'files.fold.own': { ru: 'Свои папки', section: FM },
  'files.fold.none': { ru: 'Пока нет', section: FM },
  'files.fold.add': { ru: 'Папка', section: FM },
  'files.fold.menu': { ru: 'Действия с папкой {name}', section: FM },
  'files.fold.menu_title': { ru: 'Переименовать или удалить', section: FM },
  'files.fold.rename': { ru: 'Переименовать', section: FM },
  'files.fold.delete': { ru: 'Удалить папку', section: FM },
  'files.fold.cur_own': { ru: 'Своя папка организации', section: FM },
  'files.fold.cur_main': {
    ru: 'Основная папка: файлы попадают сюда сами, по тому, откуда прикреплены',
    section: FM,
  },
  'files.fold.empty': { ru: 'В папке пока нет файлов', section: FM },
  'files.fold.empty_own': {
    ru: 'Переместите сюда файлы: «…» у файла → «Переместить в папку» или отметьте несколько → «В папку»',
    section: FM,
  },
  'files.col.fold': { ru: 'Папка', section: FM },
  'files.window.fold': { ru: 'Папка', section: FM },
  // Плашки папок над файлами контрагента (прототип `fdChipsHtml`).
  'files.fold.chip_all': { ru: 'Все · {n}', section: FM },
  'files.fold.chip': { ru: '{name} · {n}', section: FM },
  // Окно «Новая папка» / «Переименовать папку» (прототип `fdEditDlg`).
  'files.fold.new': { ru: 'Новая папка', section: FM },
  'files.fold.rename_title': { ru: 'Переименовать папку', section: FM },
  'files.fold.dlg_sub': {
    ru: 'Свои папки общие для всей организации: у каждого контрагента те же папки',
    section: FM,
  },
  'files.fold.name': { ru: 'Название', section: FM },
  'files.fold.name_hint': { ru: 'До 60 знаков, без повторов', section: FM },
  'files.fold.create': { ru: 'Создать', section: FM },
  'files.fold.save': { ru: 'Сохранить', section: FM },
  'files.fold.cancel': { ru: 'Отмена', section: FM },
  'files.fold.created': { ru: 'Папка создана', section: FM },
  'files.fold.renamed': { ru: 'Папка переименована', section: FM },
  'files.fold.deleted': { ru: 'Папка удалена', section: FM },
  // «Удалить папку» (прототип `fdDel`).
  'files.fold.del_title': { ru: 'Удалить папку «{name}»?', section: FM },
  'files.fold.del_text': {
    ru: 'Файлов в папке: {n}. Они вернутся в основные папки по тому, откуда прикреплены; сами файлы не удаляются.',
    section: FM,
  },
  'files.fold.del_empty': { ru: 'В папке нет файлов. Удалится только сама папка.', section: FM },
  // Окно «Переместить в папку» (прототип `fMoveDlg`, `fMoveAct`, групповое «В папку»).
  'files.move.act': { ru: 'Переместить в папку', section: FM },
  'files.move.aria': { ru: 'Переместить в папку: {name}', section: FM },
  'files.move.bulk': { ru: 'В папку', section: FM },
  'files.move.title': { ru: 'Переместить в папку', section: FM },
  'files.move.title_n': { ru: 'Переместить в папку: {files}', section: FM },
  'files.move.mains': { ru: 'Основные папки', section: FM },
  'files.move.main_one': {
    ru: 'Основная папка: сюда файл попадает сам по тому, откуда прикреплён',
    section: FM,
  },
  'files.move.main_many': {
    ru: 'Каждый файл вернётся в основную папку по тому, откуда прикреплён',
    section: FM,
  },
  'files.move.own': { ru: 'Своя папка', section: FM },
  'files.move.new': { ru: 'Новая папка', section: FM },
  'files.move.no_own': {
    ru: 'Своих папок пока нет: создать их может сотрудник с правом «Управлять папками»',
    section: FM,
  },
  'files.move.hint': {
    ru: 'Файл останется прикреплён к своей записи: «Перейти к источнику» работает как раньше',
    section: FM,
  },
  'files.move.ok': { ru: 'Переместить', section: FM },
  'files.move.done_one': { ru: 'Файл перемещён в «{name}»', section: FM },
  'files.move.done_n': { ru: 'Перемещено в «{name}»: {n}', section: FM },
  'files.move.same': { ru: 'Файлы уже в этой папке', section: FM },
  'files.move.mains_name': { ru: 'основные папки', section: FM },
  // История записи файла (прототип `fMoveSet`).
  'files.hist.folder': { ru: 'Файл «{name}» перемещён в папку «{folder}»', section: FM },
  // Поле «Папка» окна «Загрузить файл» (прототип `uploadDlg`).
  'files.upload.fold': { ru: 'Папка', section: FM },
  'files.upload.fold_main': { ru: '{name} — основная папка', section: FM },
  'files.upload.fold_hint': {
    ru: 'Файл можно переместить и потом: «…» → «Переместить в папку»',
    section: FM,
  },
  ...(Object.fromEntries(
    Object.entries(FOLDER_MESSAGES).map(([code, ru]) => [`err.${code}`, { ru, section: 'Ошибки' }]),
  ) as Record<`err.${FolderProblem}`, UiTextDefault>),
} as const satisfies Record<string, UiTextDefault>;
