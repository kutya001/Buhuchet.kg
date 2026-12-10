import { describe, expect, it } from 'vitest';
import {
  addDriveFiles,
  attachFilesOf,
  dropDriveFile,
  isGdriveFile,
  markGdriveFile,
  NO_ATTACH_FILES,
  pickOwnFiles,
} from './gdrive-mark';

const file = (name: string) => new File([new Uint8Array(3)], name);

describe('поле файлов с «С Google Диска» (доработки 08.12.2026, П1; прототип v203 `gdBind`)', () => {
  it('отметка: только у файлов, взятых с Google Диска', () => {
    const drive = markGdriveFile(file('акт.pdf'));
    expect(isGdriveFile(drive)).toBe(true);
    expect(isGdriveFile(file('акт.pdf'))).toBe(false);
  });

  it('новый выбор с компьютера заменяет только файлы с компьютера; с Диска остаются', () => {
    const a = file('a.pdf');
    const b = file('b.pdf');
    const g = file('g.pdf');
    let s = pickOwnFiles(NO_ATTACH_FILES, [a], true);
    s = addDriveFiles(s, [g], true);
    s = pickOwnFiles(s, [b], true);
    expect(attachFilesOf(s)).toEqual([b, g]);
    // Окно выбора закрыли без файла — с компьютера ничего, с Диска остались.
    expect(attachFilesOf(pickOwnFiles(s, [], true))).toEqual([g]);
  });

  it('«×» убирает один файл с Диска; файл с тем же названием второй раз не встаёт', () => {
    const g1 = file('акт.pdf');
    const g2 = file('акт.pdf');
    const h = file('выписка.xlsx');
    let s = addDriveFiles(NO_ATTACH_FILES, [g1, h], true);
    s = addDriveFiles(s, [g2], true);
    expect(s.drive).toEqual([g1, h]);
    expect(attachFilesOf(dropDriveFile(s, g1))).toEqual([h]);
  });

  it('поле на один файл (задача): остаётся последний выбранный, откуда бы он ни был', () => {
    const own = file('скан.jpg');
    const g = file('акт.pdf');
    let s = pickOwnFiles(NO_ATTACH_FILES, [own], false);
    s = addDriveFiles(s, [g], false);
    expect(attachFilesOf(s)).toEqual([g]);
    s = pickOwnFiles(s, [own], false);
    expect(attachFilesOf(s)).toEqual([own]);
    // Пустой выбор с Диска ничего не меняет.
    expect(addDriveFiles(s, [], false)).toBe(s);
  });
});
