import { siteInfo } from '@buhuchet/api/web';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIES } from '../src/auth/return-to';
import { LandingScreen } from '../src/landing/landing-server';
import { getT } from '../src/l10n/server';
import { canEnter } from '../src/shell/modules';
import { loadMe } from '../src/shell/server';

/** Картинка превью ссылки в мессенджерах (ТЗ «Лендинг» → «Техника»: 1 200 × 630 px). */
const OG_IMAGE = { url: '/og.jpg', width: 1200, height: 630 };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  const { env, baseUrl } = siteInfo();
  // Поисковики индексируют только лендинг рабочего сайта; стенд и локальный сайт — нет.
  const index = env === 'production';
  return {
    metadataBase: new URL(baseUrl),
    title: t('land.title'),
    description: t('land.p1.d'),
    robots: { index, follow: index },
    openGraph: {
      type: 'website',
      locale: 'ru_RU',
      siteName: 'Buhuchet.kg',
      title: t('land.title'),
      description: t('land.p1.d'),
      url: '/',
      images: [OG_IMAGE],
    },
    twitter: { card: 'summary_large_image', images: [OG_IMAGE.url] },
  };
}

/**
 * buhuchet.kg/ (задача #165, ТЗ «Лендинг» → «Кто что видит по адресу»): вошедший сразу попадает на свою
 * рабочую страницу (Главная организации, у администратора платформы — Админка); кто вошёл с временным
 * паролем — на смену пароля; гость видит лендинг.
 */
export default async function HomePage() {
  const store = await cookies();
  if (SESSION_COOKIES.some((name) => store.has(name))) {
    const me = await loadMe();
    if (me?.user.mustChangePassword) redirect('/login');
    if (canEnter(me)) redirect('/app');
  }
  return <LandingScreen />;
}
