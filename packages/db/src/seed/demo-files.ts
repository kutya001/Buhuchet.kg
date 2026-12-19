import { z } from 'zod';
import type { Db } from '../client';
import { fileFolders } from '../schema';
import type { DemoIdOf } from './demo';

/** «2026-12-15 10:00» — момент по Бишкеку, как `_ca` записей прототипа. */
const Stamp = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const stampOf = (value: string) => new Date(`${value.replace(' ', 'T')}:00+06:00`);

const DemoFolders = z.object({
  organization: z.object({
    folders: z
      .array(z.object({ id: z.string(), name: z.string(), _cb: z.string(), _ca: Stamp }))
      .default([]),
  }),
});

/**
 * Свои папки файлов демо-организации (доработки 19.12.2026, П9; прототип v211 `ORG.folders`):
 * «Договоры», «Шаблоны», «Учредительные документы». Самих файлов демо-организация не наполняет (у
 * файла должен быть объект в хранилище), поэтому папки стоят пустыми; повторный запуск ничего не
 * меняет — папку, переименованную на стенде, не возвращает.
 */
export async function seedDemoFileFolders(
  db: Db,
  file: unknown,
  o: { orgId: string; demoId: DemoIdOf },
): Promise<void> {
  const { folders } = DemoFolders.parse(file).organization;
  if (!folders.length) return;
  await db
    .insert(fileFolders)
    .values(
      folders.map((f) => ({
        id: o.demoId('file_folder', f.id),
        orgId: o.orgId,
        name: f.name,
        createdBy: o.demoId('user', f._cb),
        createdAt: stampOf(f._ca),
        updatedAt: stampOf(f._ca),
      })),
    )
    .onConflictDoNothing();
}
