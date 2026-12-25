import { redirect } from 'next/navigation';
import { appPathRedirect } from '../../src/shell/modules';
import { requireMe } from '../../src/shell/server';

/** /app — первый модуль меню на первой вкладке; ссылка ИИ на предложение (`?ai=`) идёт с ним. */
export default async function AppHome({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireMe();
  const { ai } = await searchParams;
  redirect(appPathRedirect(me, `/app?ai=${typeof ai === 'string' ? ai : ''}`)!);
}
