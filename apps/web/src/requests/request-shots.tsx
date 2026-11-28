'use client';

import { REQUEST_LIMITS, SHOT_MAX_BYTES } from '@buhuchet/domain';
import type { RequestShot } from '@buhuchet/shared';
import { buttonClass, Icon, iconButtonClass } from '@buhuchet/ui';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { useErrorText, useT } from '../l10n/provider';
import { requestCalls, requestShotHref } from './requests-data';

/*
 * Снимки экрана к запросу и сообщению (доработки 28.11.2026, блок 2, пункт 4; прототип v169
 * `reqShotsHtml`, `reqShotsBind`, `reqShotsView`): до 3 картинок PNG или JPG по 5 МБ — кнопкой или из
 * буфера обмена (Ctrl+V). Здесь — только первая проверка: тип по содержимому, размер и число считает
 * сервер. Снимки уходят по одному сразу после отправки запроса или сообщения.
 */

export type ShotSide = 'org' | 'admin';

type Draft = { key: number; file: File; name: string; url: string };

const IMAGE = /^image\/(png|jpeg)$/;
const MB = REQUEST_LIMITS.shotMb;

/** Выбранные снимки: добавить с проверкой, убрать, вставить из буфера; адреса превью освобождаются. */
export function useShotDrafts() {
  const t = useT();
  const [list, setList] = useState<Draft[]>([]);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const own = urls.current;
    return () => own.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const drop = (d: Draft) => {
    URL.revokeObjectURL(d.url);
    urls.current.delete(d.url);
  };

  const add = (files: readonly File[], names?: readonly string[]) => {
    let bad = '';
    const next = [...list];
    files.forEach((f, i) => {
      // Имя вставленной из буфера картинки — «снимок-N.png» и в ошибке (прототип `reqShotsBind`).
      const name = names?.[i] || f.name;
      if (!IMAGE.test(f.type)) bad = t('err.shot_type');
      else if (f.size > SHOT_MAX_BYTES) bad = t('rq.shots.too_large', { name, mb: MB });
      else if (next.length >= REQUEST_LIMITS.shots)
        bad = t('err.shot_many', { n: REQUEST_LIMITS.shots });
      else {
        const url = URL.createObjectURL(f);
        urls.current.add(url);
        next.push({ key: ++seq.current, file: f, name, url });
      }
    });
    setList(next);
    setError(bad);
  };

  return {
    list,
    error,
    add,
    remove: (key: number) => {
      const d = list.find((x) => x.key === key);
      if (d) drop(d);
      setList(list.filter((x) => x.key !== key));
      setError('');
    },
    clear: () => {
      list.forEach(drop);
      setList([]);
      setError('');
    },
    /** Ctrl+V с картинкой в окне: безымянная картинка буфера — «снимок-N.png» (прототип `el.onpaste`). */
    onPaste: (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      add(
        files,
        files.map((f, i) =>
          !f.name || f.name === 'image.png'
            ? t('rq.shots.paste_name', { n: list.length + i + 1 })
            : f.name,
        ),
      );
    },
    setError,
  };
}

export type ShotDrafts = ReturnType<typeof useShotDrafts>;

/** Поле «Снимки экрана»: превью с «Убрать», «Добавить снимок», подсказка и ошибка. */
export function ShotsField({ shots, id }: { shots: ShotDrafts; id: string }) {
  const t = useT();
  return (
    <div data-rq-shots-field="" className="col-span-full flex flex-col gap-1">
      <span className="text-[12.5px] font-semibold text-muted">{t('rq.shots.label')}</span>
      <div className="flex flex-wrap items-center gap-2">
        {shots.list.map((d) => (
          <span key={d.key} data-rq-shot-draft="" className={tileClass}>
            <img src={d.url} alt={d.name} className={imgClass} />
            <span className={nameClass}>{d.name}</span>
            <button
              type="button"
              data-rq-shot-remove=""
              className={`${iconButtonClass('sm')} absolute top-0.5 right-0.5 bg-pane`}
              aria-label={t('rq.shots.remove', { name: d.name })}
              title={t('rq.shots.remove', { name: d.name })}
              onClick={() => shots.remove(d.key)}
            >
              <Icon name="x" size="sm" />
            </button>
          </span>
        ))}
        {shots.list.length < REQUEST_LIMITS.shots ? (
          <label className={`${buttonClass('default', 'sm')} cursor-pointer`}>
            <Icon name="image" size="sm" />
            {t('rq.shots.add')}
            <input
              id={id}
              data-rq-shot-input=""
              type="file"
              accept="image/png,image/jpeg"
              multiple
              hidden
              onChange={(e) => {
                shots.add([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </label>
        ) : null}
      </div>
      <div className="text-[12px] text-muted">
        {t('rq.shots.hint', { n: REQUEST_LIMITS.shots, mb: MB })}{' '}
        <span className="max-md:hidden">{t('rq.shots.paste')}</span>
      </div>
      {shots.error ? (
        <div data-rq-shot-error="" role="alert" className="text-[12.5px] text-bad">
          {shots.error}
        </div>
      ) : null}
    </div>
  );
}

const tileClass =
  'relative flex min-h-[84px] w-[110px] flex-col items-center justify-center gap-1 rounded-lg border border-line bg-raised p-1.5 text-muted no-underline max-md:w-24';
const imgClass = 'block h-14 w-24 rounded object-cover max-md:w-[82px]';
const nameClass = 'max-w-24 truncate text-[11.5px]';

/** Снимки запроса или сообщения: картинка открывается в новой вкладке (прототип `reqShotsView`). */
export function ShotsView({
  side,
  requestId,
  shots,
}: {
  side: ShotSide;
  requestId: string;
  shots: readonly RequestShot[];
}) {
  if (!shots.length) return null;
  return (
    <div data-rq-shots="" className="mt-2 flex flex-wrap items-center gap-2">
      {shots.map((s) => {
        const href = requestShotHref(side, requestId, s.id);
        return (
          <a
            key={s.id}
            data-rq-shot={s.id}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={tileClass}
          >
            <img src={href} alt={s.name} loading="lazy" className={imgClass} />
            <span className={nameClass}>{s.name}</span>
          </a>
        );
      })}
    </div>
  );
}

/**
 * Отправить снимки по одному к запросу (`n` = 0) или сообщению `n`. Ответ — последняя карточка (или
 * `null`, если не ушёл ни один) и тексты неудач «Снимок «…» не прикреплён: …».
 */
export function useShotUpload() {
  const t = useT();
  const errorText = useErrorText();
  return async (side: ShotSide, id: string, n: number, list: readonly Draft[]) => {
    let card: unknown = null;
    const failed: string[] = [];
    for (const d of list) {
      const res = await requestCalls.shot(side, id, n, d.file, d.name);
      if (res.ok) card = res.data;
      else failed.push(t('rq.shots.failed', { name: d.name, why: errorText(res.error) }));
    }
    return { card, failed };
  };
}
