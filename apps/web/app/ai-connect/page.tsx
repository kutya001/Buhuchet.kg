import { AiConnectParam, AiConsent } from '@buhuchet/shared';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ConnectScreen, type ConnectProblem } from '../../src/ai/connect-screen';
import { loginHref } from '../../src/auth/return-to';
import { PageTexts } from '../../src/l10n/page-texts-server';
import { getT } from '../../src/l10n/server';
import { localApi } from '../../src/server-api';
import { canEnter } from '../../src/shell/modules';
import { loadMe } from '../../src/shell/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: `${t('ai.consent.meta_title')} · Buhuchet.kg`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * Страница «Разрешить Claude доступ?» (доработки 25.12.2026, П4): `?req=…` — просьба из
 * `/api/oauth/authorize`. Не вошёл — на страницу входа и обратно сюда. Просьбу проверяет API.
 */
export default async function AiConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const req = AiConnectParam.safeParse(query.req);
  let consent: AiConsent | null = null;
  let problem: ConnectProblem | null = query.error === 'busy' ? 'busy' : 'client';
  if (req.success) {
    if (!canEnter(await loadMe())) redirect(loginHref(`/ai-connect?req=${req.data}`));
    const cookie = (await headers()).get('cookie') ?? '';
    const res = await localApi.api.ai.consent.$get(
      { query: { req: req.data } },
      { headers: { cookie } },
    );
    if (res.status === 200) {
      consent = AiConsent.parse(await res.json());
      problem = null;
    } else if (res.status === 403) {
      // Подписка организации закончилась: сотруднику вход закрыт раньше, сюда доходит владелец.
      const { error } = await res.json();
      if (error.code === 'sub_closed_owner') problem = 'sub';
    }
  }
  return (
    <PageTexts page="aiConnect">
      <ConnectScreen req={req.data ?? ''} consent={consent} problem={problem} />
    </PageTexts>
  );
}
