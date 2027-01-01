import {
  FILE_FOLDER_DEPTH_MAX,
  FILE_FOLDER_ICONS,
  FILE_FOLDER_NAME_MAX,
  FILE_FOLDERS_MAX,
  type FileFolderIcon,
  type FileSourceKind,
} from './files';

/*
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 modules/files.js — `FMAIN`, `fMainOf`,
 * `fdNameErr`, `fdEditDlg`, `fMoveDlg`): основные папки — по источнику файла, как категории страницы
 * контрагента, их нельзя переименовать и удалить; свои папки — один набор на организацию. Файл стоит в
 * одной папке: своя папка помнится у файла (`files.folder_id`), без неё файл в основной папке.
 */

/** Основные папки по порядку (прототип `FMAIN`): ключ — для фильтра, плашек и подписи из словаря. */
export const FILE_MAIN_FOLDERS = [
  'rep',
  'doc',
  'pay',
  'in',
  'prj',
  'fee',
  'task',
  'from',
  'oth',
] as const;
export type FileMainFolder = (typeof FILE_MAIN_FOLDERS)[number];

/** Значок основной папки (прототип `FMAIN`, третий элемент). */
export const FILE_MAIN_FOLDER_ICONS: Readonly<Record<FileMainFolder, string>> = {
  rep: 'file',
  doc: 'building',
  pay: 'send',
  in: 'wallet',
  prj: 'briefcase',
  fee: 'coins',
  task: 'task',
  from: 'download',
  oth: 'upload',
};

/**
 * Основная папка по виду источника (прототип `FMAIN_K`, `fMainOf`): документы контрагента — «Документы
 * компании», принятые от контрагента — «Файлы от контрагентов», финансовые операции, показатели и
 * документы заявки — «Прочие». Загруженный вручную — по контрагенту: с контрагентом — «Документы
 * компании» (так же его показывает страница контрагента, п. О-7: «Прикрепить» карточки кладёт файл
 * загруженным вручную), без контрагента — «Прочие».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-196
const MAIN_OF: Readonly<Record<FileSourceKind, FileMainFolder>> = {
  manual: 'oth',
  contractor: 'doc',
  sent_file: 'from',
  report: 'rep',
  receipt: 'in',
  tax_payment: 'pay',
  fee_payment: 'fee',
  money_operation: 'oth',
  one_off_service: 'prj',
  one_off_service_payment: 'prj',
  project: 'prj',
  project_payment: 'prj',
  task: 'task',
  indicator_value: 'oth',
  lead: 'oth',
  firm_expense: 'oth',
  pay_terms: 'oth',
};

export function fileMainFolder(kind: string, contractorId: string | null): FileMainFolder {
  if (kind === 'manual') return contractorId ? 'doc' : 'oth';
  return Object.hasOwn(MAIN_OF, kind) ? MAIN_OF[kind as FileSourceKind] : 'oth';
}

/** Ключ своей папки — `f:<номер>` (прототип: `'f:' + id`), основной — её ключ. */
export const OWN_FOLDER_PREFIX = 'f:';

export function fileFolderKey(main: FileMainFolder, folderId: string | null): string {
  return folderId ? `${OWN_FOLDER_PREFIX}${folderId}` : main;
}

export function isFileMainFolder(value: string): value is FileMainFolder {
  return (FILE_MAIN_FOLDERS as readonly string[]).includes(value);
}

/** Управляющие и невидимые символы (нулевой ширины, смены направления, NUL) — как у отображаемого имени. */
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}]/gu;

/**
 * Название папки одной строкой: пробелы и переносы — одним пробелом (прототип `fdEditDlg`). Сверх прототипа
 * (защита — по более строгому, как `displayName`): невидимые символы убраны, буквы — в одной записи (NFC),
 * чтобы «Отчёты» с невидимым знаком или смены направления не выглядела как другая папка.
 */
export function cleanFolderName(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(HIDDEN_CHARS, (c) => (/\s/.test(c) ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Тексты отказов окон своей папки (прототип v214 `fdNameErr`, `fdWhereErr`, `fdMoveSet`). */
export const FOLDER_MESSAGES = {
  folder_name_empty: 'Впишите название папки',
  folder_name_long: `Название длиннее ${FILE_FOLDER_NAME_MAX} знаков`,
  folder_name_taken: 'Папка с таким названием уже есть',
  folder_name_taken_here: 'Здесь уже есть папка с таким названием',
  folders_max: `Не больше ${FILE_FOLDERS_MAX} своих папок: удалите ненужную`,
  folder_not_found: 'Такой папки нет: её удалили. Обновите страницу',
  folder_move_self: 'Нельзя переместить папку в неё саму или в её подпапку',
  folder_depth: `Не больше ${FILE_FOLDER_DEPTH_MAX} уровней вложенности`,
} as const;
export type FolderProblem = keyof typeof FOLDER_MESSAGES;

/**
 * Что не так с названием своей папки (прототип v214 `fdNameErr`): пустое, длиннее 60 знаков, совпадает (без
 * учёта регистра) с другой папкой в той же папке, на верхнем уровне — ещё и с основной папкой; новая папка
 * сверх 50 всего. `name` — уже очищенное (`cleanFolderName`); `others` — названия других папок в той же
 * родительской папке, `mains` — названия основных папок из словаря (проверяются только при `top`), `total` —
 * всего своих папок организации (по умолчанию — `others.length`, как до дерева).
 */
export function folderNameProblem(
  name: string,
  o: {
    others: readonly string[];
    mains: readonly string[];
    creating: boolean;
    top?: boolean;
    total?: number;
  },
): FolderProblem | null {
  if (!name) return 'folder_name_empty';
  if (name.length > FILE_FOLDER_NAME_MAX) return 'folder_name_long';
  const low = name.toLowerCase();
  const top = o.top ?? true;
  if ([...o.others, ...(top ? o.mains : [])].some((n) => n.toLowerCase() === low)) {
    return top ? 'folder_name_taken' : 'folder_name_taken_here';
  }
  if (o.creating && (o.total ?? o.others.length) >= FILE_FOLDERS_MAX) return 'folders_max';
  return null;
}

/*
 * Дерево своих папок (доработки 20.12.2026, мини П1; прототип v214 `fdPar`, `fdChain`, `fdDesc`, `fdHeight`,
 * `fdWhereErr`, `fdFree`): у папки родитель (`parentId`, пусто — верхний уровень), глубина до 5 уровней.
 * Родитель, которого нет, считается верхним уровнем (как прототип).
 */

/** Папка в дереве — то, что нужно правилам. */
export interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
}

/** Значок папки: свой из набора или обычная папка (прототип `fdIc`). */
export function folderIcon(icon: string | null | undefined): FileFolderIcon {
  return (FILE_FOLDER_ICONS as readonly string[]).includes(icon ?? '')
    ? (icon as FileFolderIcon)
    : 'folder';
}

function byId(folders: readonly FolderNode[]): Map<string, FolderNode> {
  return new Map(folders.map((f) => [f.id, f]));
}

/** Родитель папки с учётом пропавших: родителя нет — верхний уровень. */
export function folderParentOf(folders: readonly FolderNode[], id: string): string | null {
  const map = byId(folders);
  const p = map.get(id)?.parentId ?? null;
  return p && map.has(p) ? p : null;
}

/** Цепочка от верхнего уровня до папки (прототип `fdChain`); защищена от петли. */
export function folderChain<T extends FolderNode>(folders: readonly T[], id: string): T[] {
  const map = new Map(folders.map((f) => [f.id, f]));
  const out: T[] = [];
  const seen = new Set<string>();
  let cur = map.get(id);
  while (cur && !seen.has(cur.id) && out.length <= FILE_FOLDER_DEPTH_MAX + 1) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return out;
}

/** Путь папки «Договоры / 2026» (прототип `fdPathName`). */
export function folderPath(folders: readonly FolderNode[], id: string, sep = ' / '): string {
  return folderChain(folders, id)
    .map((f) => f.name)
    .join(sep);
}

/** Уровень папки: 1 — верхний (прототип `fdLevel`). */
export function folderLevel(folders: readonly FolderNode[], id: string): number {
  return folderChain(folders, id).length;
}

/** Номера всех вложенных папок (прототип `fdDesc`). */
export function folderDescendants(folders: readonly FolderNode[], id: string): string[] {
  const out: string[] = [];
  const walk = (pid: string) => {
    for (const f of folders) {
      if (folderParentOf(folders, f.id) === pid && !out.includes(f.id) && f.id !== id) {
        out.push(f.id);
        walk(f.id);
      }
    }
  };
  walk(id);
  return out;
}

/** Высота поддерева: 1 — без вложенных (прототип `fdHeight`). */
export function folderHeight(folders: readonly FolderNode[], id: string): number {
  const kids = folders.filter((f) => folderParentOf(folders, f.id) === id && f.id !== id);
  return 1 + Math.max(0, ...kids.map((k) => folderHeight(folders, k.id)));
}

/**
 * Можно ли положить папку `folderId` (null — новую) в `parentId` (null — верхний уровень) — прототип
 * `fdWhereErr`: родитель есть, не сама папка и не её подпапка, глубина вместе с поддеревом не больше 5.
 */
export function folderWhereProblem(
  folders: readonly FolderNode[],
  folderId: string | null,
  parentId: string | null,
): FolderProblem | null {
  if (!parentId) return null;
  if (!folders.some((f) => f.id === parentId)) return 'folder_not_found';
  if (
    folderId &&
    (parentId === folderId || folderDescendants(folders, folderId).includes(parentId))
  ) {
    return 'folder_move_self';
  }
  const height = folderId ? folderHeight(folders, folderId) : 1;
  if (folderLevel(folders, parentId) + height > FILE_FOLDER_DEPTH_MAX) return 'folder_depth';
  return null;
}

/** Названия папок в родительской папке, кроме `except` (для `folderNameProblem`). */
export function folderSiblingNames(
  folders: readonly FolderNode[],
  parentId: string | null,
  except?: string,
): string[] {
  return folders
    .filter((f) => f.id !== except && folderParentOf(folders, f.id) === parentId)
    .map((f) => f.name);
}

/**
 * Свободное название для папки, поднятой на уровень выше при удалении родителя (прототип `fdFree`):
 * «Архив» → «Архив (2)», «Архив (3)»…; `taken` — названия, уже занятые там (без учёта регистра).
 */
export function folderFreeName(name: string, taken: readonly string[]): string {
  const low = new Set(taken.map((n) => n.toLowerCase()));
  if (!low.has(name.toLowerCase())) return name;
  for (let i = 2; i < 100; i++) {
    const next = `${name.slice(0, FILE_FOLDER_NAME_MAX - 5)} (${i})`;
    if (!low.has(next.toLowerCase())) return next;
  }
  return name;
}

/**
 * Дерево своих папок одним списком сверху вниз с уровнем (прототип `fdFlat`): у каждой папки сразу её
 * подпапки, по порядку списка; уровень 0 — верхний. Для окон «Внутри папки», «Переместить в папку» и
 * поля «Папка» загрузки.
 */
export function folderFlat<T extends FolderNode>(
  folders: readonly T[],
): { folder: T; level: number }[] {
  const out: { folder: T; level: number }[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, level: number) => {
    for (const f of folders) {
      if (seen.has(f.id) || folderParentOf(folders, f.id) !== parentId) continue;
      seen.add(f.id);
      out.push({ folder: f, level });
      walk(f.id, level + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * Число файлов папки вместе со всеми вложенными (мини П1, прототип `cntT`): `counts` — по ключу папки
 * (`f:<номер>`), как отдаёт сервер, только видимые сотруднику файлы.
 */
export function folderTotal(
  folders: readonly FolderNode[],
  counts: Readonly<Record<string, number>>,
  id: string,
): number {
  return [id, ...folderDescendants(folders, id)].reduce(
    (sum, x) => sum + (counts[`${OWN_FOLDER_PREFIX}${x}`] ?? 0),
    0,
  );
}
