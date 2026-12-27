'use client';

import { AI_IDLE_DAYS } from '@buhuchet/domain';
import { AiConsentAnswer, type AiConsent } from '@buhuchet/shared';
import { Brand, buttonClass, Hint, Icon, Note, useMounted } from '@buhuchet/ui';
import { useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { AiCan } from './ai-can';
import { AiTestTag } from './ai-test';

/** Почему окна нет: просьба не от Claude и не от ChatGPT, слишком часто — или причина словами из API. */
export type ConnectProblem = 'client' | 'busy' | 'sub';

const PROBLEM_TEXT = {
  client: 'ai.consent.bad_client',
  busy: 'ai.consent.busy',
  sub: 'ai.stop.sub',
} as const;

/**
 * «Разрешить … доступ?» (доработки 25.12.2026, П4; прототип v221 `aiConsentDlg`): сюда Claude приводит
 * человека, когда тот добавил адрес Buhuchet.kg в «Connectors». В продукте это отдельная страница, а не окно:
 * открывается она из Claude, рабочей области под ней нет. «Разрешить» и «Отказать» возвращают в Claude.
 */
export function ConnectScreen({
  req,
  consent,
  problem,
}: {
  req: string;
  consent: AiConsent | null;
  problem: ConnectProblem | null;
}) {
  const t = useT();
  return (
    <main className="grid min-h-dvh place-items-center overflow-auto bg-frame px-4 py-6">
      <div className="flex w-[min(620px,100%)] animate-rise flex-col gap-3 rounded-2xl border border-line bg-pane px-[26px] py-6 shadow-pop max-md:px-4">
        <Brand mode={t('auth.brand_mode')} className="flex-wrap" />
        {consent ? <Consent req={req} consent={consent} /> : <Problem problem={problem} />}
      </div>
    </main>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const TITLE = 'm-0 text-[18px] font-semibold';

function Problem({ problem }: { problem: ConnectProblem | null }) {
  const t = useT();
  return (
    <>
      <h1 className={TITLE}>{t('ai.consent.bad_title')}</h1>
      <Note tone="bad" alert>
        {t(PROBLEM_TEXT[problem ?? 'client'])}
      </Note>
      <a href="/app" className={buttonClass('default')}>
        {t('ai.consent.home')}
      </a>
    </>
  );
}

/** Чьи серверы хранят разговор. */
const MAKER = { Claude: 'Anthropic', ChatGPT: 'OpenAI' } as const;

const LOGO = 'grid h-[38px] w-[38px] flex-none place-items-center rounded-[10px] font-bold';

function Consent({ req, consent }: { req: string; consent: AiConsent }) {
  const t = useT();
  const errorText = useErrorText();
  const [state, setState] = useState<'ask' | 'sending' | 'done'>('ask');
  const [error, setError] = useState('');
  const ready = useMounted();
  const ai = { ии: consent.vendor };
  const off = !ready || state !== 'ask';

  const answer = async (allow: boolean) => {
    setState('sending');
    setError('');
    const res = await callApi(() => api.api.ai.consent.$post({ json: { req, allow } }));
    if (!res.ok) {
      setState('ask');
      return setError(errorText(res.error));
    }
    setState('done');
    // Адрес собрал сервер из проверенной просьбы: только Claude, ChatGPT или программа на этом компьютере.
    window.location.assign(AiConsentAnswer.parse(res.data).redirect);
  };

  return (
    <>
      <div>
        <h1 className={TITLE}>{t('ai.consent.title', ai)}</h1>
        <Hint>
          {t('ai.consent.sub', ai)} · {t('ai.consent.host', { адрес: consent.host })}
        </Hint>
      </div>
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`${LOGO} text-white ${consent.vendor === 'ChatGPT' ? 'bg-[#0d7a5f]' : 'bg-[#c96442]'}`}
        >
          <Icon name="spark" />
        </span>
        <Icon name="right" className="text-faint" />
        <span aria-hidden className={`${LOGO} bg-accent text-on-accent`}>
          B
        </span>
        <div className="ml-1.5 min-w-0">
          <b data-ai-person="">{consent.person}</b>
          <Hint>{consent.orgName ?? t('ai.consent.admin')}</Hint>
        </div>
      </div>
      {consent.test ? (
        <Note tone="warn">
          <AiTestTag /> {t('ai.test.consent', ai)}
        </Note>
      ) : null}
      {consent.stop ? (
        <Note tone="bad" alert>
          {consent.stop}
        </Note>
      ) : (
        <>
          <AiCan
            can={{
              title: t('ai.consent.can'),
              items: [
                t('ai.consent.can_read'),
                consent.acts.length
                  ? t('ai.consent.can_offer', {
                      что: consent.acts.map((a) => lowerFirst(t(`ai.act.${a}`))).join('; '),
                    })
                  : t('ai.consent.can_none'),
              ],
            }}
            cannot={{
              title: t('ai.consent.cannot'),
              items: [t('ai.consent.no_write'), t('ai.consent.no_secret')],
            }}
          />
          <Note tone="warn">
            {consent.local ? `${t('ai.consent.local')} ` : null}
            {t('ai.consent.self', ai)}
          </Note>
          <Note tone="warn">
            {consent.local
              ? t('ai.consent.where_local')
              : t('ai.consent.where', { компания: MAKER[consent.vendor] })}{' '}
            {t('ai.consent.warn', ai)}
          </Note>
          <Hint>{t('ai.consent.off_hint', { n: AI_IDLE_DAYS })}</Hint>
        </>
      )}
      {error ? (
        <Note tone="bad" alert>
          {error}
        </Note>
      ) : null}
      {state === 'done' ? (
        <Hint>{t('ai.consent.back', ai)}</Hint>
      ) : (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={buttonClass('ghost')}
            disabled={off}
            onClick={() => void answer(false)}
          >
            {t('ai.consent.no')}
          </button>
          {consent.stop ? null : (
            <button
              type="button"
              className={buttonClass('cta')}
              disabled={off}
              onClick={() => void answer(true)}
            >
              {t('ai.consent.ok')}
            </button>
          )}
        </div>
      )}
    </>
  );
}
