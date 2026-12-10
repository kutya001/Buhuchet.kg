import type { UiTextKey } from '@buhuchet/domain';
import type { Metadata } from 'next';
import { getT } from '../../src/l10n/server';

/**
 * buhuchet.kg/privacy — страница конфиденциальности про Google Диск (доработки 08.12.2026, П6; прототип
 * v203 `landPrivacy`): открытая, без входа, тексты — словарь лендинга `land.privacy.*`. Её адрес
 * указывается в Google Cloud для проверки приложения. Абзац «Заголовок. Текст» — заголовок жирным;
 * абзац, очищенный в «Локализации», не показывается.
 */
/**
 * Ссылка «Вернуться на сайт» — как `linkButtonClass()` из `@buhuchet/ui`: серверная страница не
 * импортирует общий пакет интерфейса (в нём клиентские компоненты с `createContext`).
 */
const LINK = 'font-[550] text-link underline decoration-1 underline-offset-[3px]';

const PARAGRAPHS = [
  'land.privacy.p1',
  'land.privacy.p2',
  'land.privacy.p3',
  'land.privacy.p4',
  'land.privacy.p5',
  'land.privacy.p6',
  'land.privacy.p7',
] as const satisfies readonly UiTextKey[];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t('land.privacy.title'), description: t('land.privacy.sub') };
}

export default async function PrivacyPage() {
  const t = await getT();
  return (
    <main data-privacy="" className="min-h-dvh bg-frame px-4 py-10 text-ink">
      <article className="mx-auto flex max-w-[760px] flex-col gap-3">
        <a href="/" className={`${LINK} self-start`}>
          {t('land.demo.back')}
        </a>
        <h1 className="m-0 text-2xl font-bold">{t('land.privacy.title')}</h1>
        <p className="m-0 text-muted">{t('land.privacy.sub')}</p>
        {PARAGRAPHS.map((key) => {
          const text = t(key);
          if (!text) return null;
          const cut = text.indexOf('. ');
          return (
            <p key={key} data-privacy-p="" className="m-0 leading-[1.55]">
              {cut > 0 ? (
                <>
                  <b>{text.slice(0, cut + 1)}</b> {text.slice(cut + 2)}
                </>
              ) : (
                text
              )}
            </p>
          );
        })}
      </article>
    </main>
  );
}
