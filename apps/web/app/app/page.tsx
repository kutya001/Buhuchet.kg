import { redirect } from 'next/navigation';
import { linkedRecordId } from '../../src/record-link';
import { moduleHref, shellAccess } from '../../src/shell/modules';
import { requireMe } from '../../src/shell/server';

/** /app — первый модуль меню на первой вкладке; ссылка ИИ на предложение (`?ai=`) идёт с ним. */
export default async function AppHome({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireMe();
  const { ai } = await searchParams;
  const id = linkedRecordId(typeof ai === 'string' ? ai : null);
  redirect(`${moduleHref(me.modules[0]!, shellAccess(me))}${id ? `?ai=${id}` : ''}`);
}
