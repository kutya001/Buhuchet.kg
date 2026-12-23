import { landingDicts, siteInfo } from '@buhuchet/api/web';
import { bishkekDate } from '@buhuchet/domain';
import { PageTexts } from '../l10n/page-texts-server';
import { requestNow } from '../shell/server';
import { Landing } from './landing';
import { demoScreen, LANDING_VERSION } from './landing-data';

/**
 * Лендинг с сервера — у главной страницы и у ссылки «Документы фирмы» (`/docs/<ключ>`). Числа, цены, коды
 * стран и видео — из действующих справочников платформы; окно «Как это выглядит» — отчёты демо-организации,
 * собранные из spec/.
 */
export async function LandingScreen({ docsKey }: { docsKey?: string }) {
  const today = bishkekDate(new Date(requestNow()));
  const { numbers, prices, codes, videos } = await landingDicts();
  return (
    <PageTexts page="landing">
      <Landing
        screen={demoScreen(today)}
        dicts={{ numbers, prices, codes }}
        videos={videos}
        today={today}
        stand={siteInfo().env === 'staging'}
        version={LANDING_VERSION}
        docsKey={docsKey}
      />
    </PageTexts>
  );
}
