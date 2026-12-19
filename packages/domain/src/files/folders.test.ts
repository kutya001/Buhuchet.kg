import { describe, expect, it } from 'vitest';
import { FILE_SOURCE_KINDS } from './files';
import {
  cleanFolderName,
  FILE_MAIN_FOLDER_ICONS,
  FILE_MAIN_FOLDERS,
  fileFolderKey,
  fileMainFolder,
  folderNameProblem,
  isFileMainFolder,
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
