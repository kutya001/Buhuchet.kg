import { FILE_FOLDER_ICONS } from '@buhuchet/domain';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { fileFolders } from '../schema';
import type { DemoIdOf } from './demo';

/** «2026-12-15 10:00» — момент по Бишкеку, как `_ca` записей прототипа. */
const Stamp = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const stampOf = (value: string) => new Date(`${value.replace(' ', 'T')}:00+06:00`);

const DemoFolder = z.object({
  id: z.string(),
  name: z.string(),
  parent: z.string().optional(),
  ic: z.string().optional(),
  _cb: z.string(),
  _ca: Stamp,
});
type DemoFolder = z.infer<typeof DemoFolder>;

const DemoFolders = z.object({
  organization: z.object({ folders: z.array(DemoFolder).default([]) }),
});

/** Значок в базе: обычная папка и неизвестный значок — пусто, как сохраняет API (`iconIn` модуля files). */
function iconOf(ic: string | undefined): string | null {
  return ic && ic !== 'folder' && (FILE_FOLDER_ICONS as readonly string[]).includes(ic) ? ic : null;
}

/**
 * Свои папки файлов демо-организации (доработки 19.12.2026, П9; прототип v211 `ORG.folders`):
 * «Договоры», «Шаблоны», «Учредительные документы»; с прототипа v214 (доработки 20.12.2026, мини П1–П2)
 * у папок значки (`ic`), а в «Договорах» — подпапки «Подписанные 2026» и «Архив 2025» (`parent`). Самих
 * файлов демо-организация не наполняет (у файла должен быть объект в хранилище), поэтому папки стоят
 * пустыми. Повторный запуск уже созданную папку не меняет — переименованную на стенде не возвращает,
 * значок ей не ставит. Подпапки — волнами после родителя: если родитель не создан (на стенде его удалили
 * и завели свою папку с тем же названием — вставка молча пропущена), его подпапки тоже пропускаются, а не
 * останавливают наполнение ошибкой внешнего ключа.
 */
export async function seedDemoFileFolders(
  db: Db,
  file: unknown,
  o: { orgId: string; demoId: DemoIdOf },
): Promise<void> {
  const { folders } = DemoFolders.parse(file).organization;
  const row = (f: DemoFolder) => ({
    id: o.demoId('file_folder', f.id),
    orgId: o.orgId,
    parentId: f.parent ? o.demoId('file_folder', f.parent) : null,
    name: f.name,
    icon: iconOf(f.ic),
    createdBy: o.demoId('user', f._cb),
    createdAt: stampOf(f._ca),
    updatedAt: stampOf(f._ca),
  });
  let wave = folders.filter((f) => !f.parent);
  let rest = folders.filter((f) => f.parent);
  while (wave.length) {
    await db.insert(fileFolders).values(wave.map(row)).onConflictDoNothing();
    const parents = [...new Set(rest.map((f) => o.demoId('file_folder', f.parent!)))];
    if (!parents.length) break;
    const present = new Set(
      (
        await db
          .select({ id: fileFolders.id })
          .from(fileFolders)
          .where(and(eq(fileFolders.orgId, o.orgId), inArray(fileFolders.id, parents)))
      ).map((r) => r.id),
    );
    wave = rest.filter((f) => present.has(o.demoId('file_folder', f.parent!)));
    rest = rest.filter((f) => !present.has(o.demoId('file_folder', f.parent!)));
  }
}
