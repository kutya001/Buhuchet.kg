import { describe, expect, it } from 'vitest';
import { FILE_SOURCE_KINDS } from './files';
import {
  cleanFolderName,
  FILE_MAIN_FOLDER_ICONS,
  FILE_MAIN_FOLDERS,
  fileFolderKey,
  fileMainFolder,
  folderChain,
  folderDescendants,
  folderFlat,
  folderFreeName,
  folderHeight,
  folderIcon,
  folderLevel,
  folderNameProblem,
  folderPath,
  folderSiblingNames,
  folderTotal,
  folderWhereProblem,
  isFileMainFolder,
  type FolderNode,
} from './folders';

const MAINS = [
  'Отчёты',
  'Документы компании',
  'Оплаты налогов',
  'Переводы контрагента',
  'Проекты и услуги',
  'Оплата за обслуживание',
  'Задачи',
  'Файлы от контрагентов',
  'Прочие',
];

describe('основная папка файла (прототип v211 `fMainOf`)', () => {
  it('по источнику: отчёт, оплаты, услуги и проекты, задачи, от контрагента', () => {
    expect(fileMainFolder('report', 'c1')).toBe('rep');
    expect(fileMainFolder('tax_payment', 'c1')).toBe('pay');
    expect(fileMainFolder('receipt', 'c1')).toBe('in');
    expect(fileMainFolder('one_off_service_payment', 'c1')).toBe('prj');
    expect(fileMainFolder('project_payment', 'c1')).toBe('prj');
    expect(fileMainFolder('fee_payment', 'c1')).toBe('fee');
    expect(fileMainFolder('task', null)).toBe('task');
    expect(fileMainFolder('sent_file', 'c1')).toBe('from');
    expect(fileMainFolder('contractor', 'c1')).toBe('doc');
  });

  it('загруженный вручную: с контрагентом — «Документы компании», общий — «Прочие»', () => {
    expect(fileMainFolder('manual', 'c1')).toBe('doc');
    expect(fileMainFolder('manual', null)).toBe('oth');
  });

  it('операции, показатели, заявка и неизвестный вид — «Прочие»', () => {
    expect(fileMainFolder('money_operation', 'c1')).toBe('oth');
    expect(fileMainFolder('indicator_value', 'c1')).toBe('oth');
    expect(fileMainFolder('lead', null)).toBe('oth');
    expect(fileMainFolder('nope', null)).toBe('oth');
  });

  it('у каждого вида источника есть основная папка, у каждой папки — значок', () => {
    for (const kind of FILE_SOURCE_KINDS)
      expect(FILE_MAIN_FOLDERS).toContain(fileMainFolder(kind, 'c1'));
    for (const key of FILE_MAIN_FOLDERS) expect(FILE_MAIN_FOLDER_ICONS[key]).toBeTruthy();
  });
});

describe('ключ папки', () => {
  it('своя — f:<номер>, основная — её ключ', () => {
    expect(fileFolderKey('rep', null)).toBe('rep');
    expect(fileFolderKey('rep', 'abc')).toBe('f:abc');
    expect(isFileMainFolder('oth')).toBe(true);
    expect(isFileMainFolder('f:abc')).toBe(false);
  });
});

describe('название своей папки (прототип `fdNameErr`)', () => {
  const ok = { others: ['Договоры'], mains: MAINS, creating: true };

  it('пробелы и переносы — одним пробелом', () => {
    expect(cleanFolderName('  Акты \n сверки  ')).toBe('Акты сверки');
    // Невидимые знаки, смены направления и NUL убраны; табуляция — пробел; буквы — в одной записи.
    expect(cleanFolderName('От\u200bчёты\u202e\u0000')).toBe('Отчёты');
    expect(cleanFolderName('Акты\tсверки\u2066')).toBe('Акты сверки');
    expect(cleanFolderName('Отче\u0308ты')).toBe('Отчёты');
  });

  it('пустое и длиннее 60 знаков', () => {
    expect(folderNameProblem('', ok)).toBe('folder_name_empty');
    expect(folderNameProblem('а'.repeat(61), ok)).toBe('folder_name_long');
    expect(folderNameProblem('а'.repeat(60), ok)).toBeNull();
  });

  it('повтор своей или основной папки без учёта регистра', () => {
    expect(folderNameProblem('договоры', ok)).toBe('folder_name_taken');
    expect(folderNameProblem('ОТЧЁТЫ', ok)).toBe('folder_name_taken');
    expect(folderNameProblem('Шаблоны', ok)).toBeNull();
  });

  it('новая папка сверх 50 — нельзя, переименование — можно', () => {
    const many = Array.from({ length: 50 }, (_, i) => `Папка ${i}`);
    expect(folderNameProblem('Ещё', { others: many, mains: MAINS, creating: true })).toBe(
      'folders_max',
    );
    expect(folderNameProblem('Ещё', { others: many, mains: MAINS, creating: false })).toBeNull();
  });
});

describe('дерево своих папок (доработки 20.12.2026, мини П1–П2; прототип v214)', () => {
  // Договоры › 2026 › Январь › Акты › Сверки (5 уровней), Архив, Счета › 2026
  const tree: FolderNode[] = [
    { id: 'd', name: 'Договоры', parentId: null },
    { id: 'd26', name: '2026', parentId: 'd' },
    { id: 'jan', name: 'Январь', parentId: 'd26' },
    { id: 'act', name: 'Акты', parentId: 'jan' },
    { id: 'sv', name: 'Сверки', parentId: 'act' },
    { id: 'arch', name: 'Архив', parentId: null },
    { id: 's', name: 'Счета', parentId: null },
    { id: 's26', name: '2026', parentId: 's' },
    { id: 'lost', name: 'Потерянная', parentId: 'нет-такой' },
  ];

  it('путь, уровень, вложенные и высота', () => {
    expect(folderPath(tree, 'act')).toBe('Договоры / 2026 / Январь / Акты');
    expect(folderPath(tree, 'act', ' › ')).toBe('Договоры › 2026 › Январь › Акты');
    expect(folderLevel(tree, 'd')).toBe(1);
    expect(folderLevel(tree, 'sv')).toBe(5);
    expect(folderDescendants(tree, 'd26').sort()).toEqual(['act', 'jan', 'sv']);
    expect(folderHeight(tree, 'd')).toBe(5);
    expect(folderHeight(tree, 'arch')).toBe(1);
    // Родителя нет — верхний уровень.
    expect(folderLevel(tree, 'lost')).toBe(1);
    expect(folderChain(tree, 'lost').map((f) => f.id)).toEqual(['lost']);
    expect(folderSiblingNames(tree, null).sort()).toEqual([
      'Архив',
      'Договоры',
      'Потерянная',
      'Счета',
    ]);
    expect(folderSiblingNames(tree, 'd', 'd26')).toEqual([]);
  });

  it('куда можно положить: не в себя и не в свою подпапку, не глубже 5 уровней', () => {
    expect(folderWhereProblem(tree, 'd', null)).toBeNull();
    expect(folderWhereProblem(tree, 'd', 'd')).toBe('folder_move_self');
    expect(folderWhereProblem(tree, 'd', 'jan')).toBe('folder_move_self');
    // Новая папка в «Сверки» (5-й уровень) — шестой уровень.
    expect(folderWhereProblem(tree, null, 'sv')).toBe('folder_depth');
    expect(folderWhereProblem(tree, null, 'act')).toBeNull();
    // «Счета» (высота 2) в «Январь» (уровень 3) — 5 уровней, можно; в «Акты» (4) — шесть, нельзя.
    expect(folderWhereProblem(tree, 's', 'jan')).toBeNull();
    expect(folderWhereProblem(tree, 's', 'act')).toBe('folder_depth');
    expect(folderWhereProblem(tree, 's', 'нет')).toBe('folder_not_found');
  });

  it('название — без повторов внутри папки; основные папки — только на верхнем уровне', () => {
    const here = {
      others: folderSiblingNames(tree, 'd'),
      mains: MAINS,
      creating: true,
      top: false,
      total: 9,
    };
    expect(folderNameProblem('2026', here)).toBe('folder_name_taken_here');
    expect(folderNameProblem('Отчёты', here)).toBeNull();
    expect(folderNameProblem('Архив', here)).toBeNull();
    const top = {
      others: folderSiblingNames(tree, null),
      mains: MAINS,
      creating: true,
      top: true,
      total: 9,
    };
    expect(folderNameProblem('архив', top)).toBe('folder_name_taken');
    expect(folderNameProblem('Отчёты', top)).toBe('folder_name_taken');
    // Предел 50 — по всем папкам организации, а не по папкам в этой.
    expect(folderNameProblem('Новая', { ...here, total: 50 })).toBe('folders_max');
  });

  it('свободное название при подъёме на уровень выше и значок', () => {
    expect(folderFreeName('Архив', ['Договоры'])).toBe('Архив');
    expect(folderFreeName('Архив', ['архив'])).toBe('Архив (2)');
    expect(folderFreeName('Архив', ['Архив', 'Архив (2)'])).toBe('Архив (3)');
    expect(folderFreeName('я'.repeat(60), ['я'.repeat(60)])).toBe(`${'я'.repeat(55)} (2)`);
    expect(folderIcon('star')).toBe('star');
    expect(folderIcon(null)).toBe('folder');
    expect(folderIcon('rocket')).toBe('folder');
  });

  it('дерево одним списком с уровнем и число файлов вместе с вложенными', () => {
    expect(folderFlat(tree).map((x) => `${x.level}:${x.folder.id}`)).toEqual([
      '0:d',
      '1:d26',
      '2:jan',
      '3:act',
      '4:sv',
      '0:arch',
      '0:s',
      '1:s26',
      // Родителя нет — папка на верхнем уровне, как в прототипе.
      '0:lost',
    ]);
    const counts = { 'f:d': 1, 'f:jan': 2, 'f:sv': 4, 'f:s26': 8, rep: 16 };
    expect(folderTotal(tree, counts, 'd')).toBe(7);
    expect(folderTotal(tree, counts, 'act')).toBe(4);
    expect(folderTotal(tree, counts, 'arch')).toBe(0);
    expect(folderTotal(tree, counts, 's')).toBe(8);
  });
});
