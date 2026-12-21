'use client';

import {
  SITE_PHOTO_SHAPES,
  SITE_PHOTO_SOURCE_MB,
  SITE_PHOTO_WIDTH,
  SITE_PHOTOS_MAX,
  siteDropPhoto,
  type SitePhotoShape,
  type UiTextKey,
} from '@buhuchet/domain';
import { SitePhoto, type SiteSnapshot } from '@buhuchet/shared';
import {
  buttonClass,
  ConfirmDialog,
  cropShapeJpeg,
  Field,
  Icon,
  iconButtonClass,
  Modal,
  Segments,
} from '@buhuchet/ui';
import { useEffect, useMemo, useState } from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText } from '../../l10n/provider';
import { useEditor } from './editor-context';

/*
 * «Фото сайта» (доработки 20.12.2026, сайт П4; прототип v212 site-editor.js: `sitePhotoUpload`,
 * `sitePhotoCropDlg`, `sitePhotosDlg`): тип файла — по первым байтам, до 10 МБ, до 60 фото на сайт, не больше
 * 30 загрузок в час (считает сервер); окно обрезки под форму блока, «Готово» — копия JPEG до 1 920 px по
 * ширине. Полка общая для всех блоков; удаление убирает фото из черновика сразу, с опубликованного сайта —
 * после «Опубликовать изменения». HEIC — только если браузер его открывает (иначе просим JPG): сервер
 * принимает только JPG, PNG и WEBP (docs/deviations.md п. О-208).
 */

export const PHOTO_RATIO: Record<SitePhotoShape, number> = {
  wide: 16 / 9,
  square: 1,
  portrait: 3 / 4,
};
const PHOTO_QUALITY = 0.82;

export type PhotoFileProblem = 'big' | 'type' | null;

/** Вид фото по первым байтам файла (`sitePhotoKind`): JPG, PNG, WEBP, HEIC; другое — пусто. */
export function photoKind(u8: Uint8Array): 'jpg' | 'png' | 'webp' | 'heic' | '' {
  const has = (a: number[], o = 0) => a.every((x, i) => u8[o + i] === x);
  const str = (o: number, n: number) => String.fromCharCode(...u8.slice(o, o + n));
  if (has([0xff, 0xd8, 0xff])) return 'jpg';
  if (has([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (str(0, 4) === 'RIFF' && str(8, 4) === 'WEBP') return 'webp';
  if (str(4, 4) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(str(8, 4))) {
    return 'heic';
  }
  return '';
}

/** Проверка файла до окна обрезки: размер и тип по содержимому, а не по расширению. */
export async function photoFileProblem(file: File): Promise<PhotoFileProblem> {
  if (file.size > SITE_PHOTO_SOURCE_MB * 1024 * 1024) return 'big';
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return photoKind(head) ? null : 'type';
}

/** Окно обрезки: форма (широкое, квадрат, портрет) и сдвиг кадра; «Готово» — загрузка на полку. */
export function PhotoCropDialog({
  file,
  onClose,
  onDone,
}: {
  file: File;
  onClose: () => void;
  onDone?: (id: string) => void;
}) {
  const ed = useEditor();
  const t = ed.t;
  const errorText = useErrorText();
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [shape, setShape] = useState<SitePhotoShape>('wide');
  const [fx, setFx] = useState(50);
  const [fy, setFy] = useState(50);
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const blob = await cropShapeJpeg(file, {
        ratio: PHOTO_RATIO[shape],
        fx,
        fy,
        maxWidth: SITE_PHOTO_WIDTH,
        quality: PHOTO_QUALITY,
      });
      if (!blob) {
        ed.toast(t(/\.hei[cf]$/i.test(file.name) ? 'site.ed.p.heic' : 'site.ed.p.read'), true);
        onClose();
        return;
      }
      const res = await callApi(() =>
        api.api.org.site.photos.$put(
          { query: { shape } },
          { headers: { 'content-type': 'image/jpeg' }, init: { body: blob } },
        ),
      );
      if (!res.ok) {
        ed.toast(errorText(res.error), true);
        return;
      }
      const photo = SitePhoto.parse(res.data);
      ed.addPhoto(photo);
      ed.toast(t('site.ed.p.added'));
      onClose();
      onDone?.(photo.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('site.ed.p.crop')}
      sub={file.name}
      noMax
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy || broken}
            onClick={() => void save()}
            data-se-crop-ok=""
          >
            {t('site.ed.p.done')}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <Field id="se-crop-shape" label={t('site.ed.p.shape')} full>
          <Segments
            label={t('site.ed.p.shape')}
            options={SITE_PHOTO_SHAPES.map((k) => ({
              value: k,
              label: t(`site.shape.${k}` as UiTextKey),
            }))}
            value={shape}
            onChange={setShape}
          />
        </Field>
        <div className={`se-crop st-${shape}`}>
          {broken ? (
            <div className="st-ph">
              <Icon name="image" />
              <span>{t(/\.hei[cf]$/i.test(file.name) ? 'site.ed.p.heic' : 'site.ed.p.read')}</span>
            </div>
          ) : (
            // Просмотр своего файла из памяти браузера: next/image здесь не нужен.
            <img
              src={url}
              alt=""
              style={{ objectPosition: `${fx}% ${fy}%` }}
              onError={() => setBroken(true)}
            />
          )}
        </div>
        <Field id="se-crop-x" label={t('site.ed.p.x')} full>
          <input
            id="se-crop-x"
            type="range"
            min={0}
            max={100}
            value={fx}
            onChange={(e) => setFx(+e.target.value)}
          />
        </Field>
        <Field id="se-crop-y" label={t('site.ed.p.y')} full>
          <input
            id="se-crop-y"
            type="range"
            min={0}
            max={100}
            value={fy}
            onChange={(e) => setFy(+e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}

/** Полка «Фото сайта»: выбрать фото для блока или удалить с полки. */
export function PhotoShelfDialog({
  pick,
  onClose,
}: {
  pick?: (id: string) => void;
  onClose: () => void;
}) {
  const ed = useEditor();
  const t = ed.t;
  const errorText = useErrorText();
  const [del, setDel] = useState<string | null>(null);
  const photos = ed.state.photos;

  const remove = async (id: string) => {
    setDel(null);
    // Сначала ссылки из черновика (сервер не удаляет фото, на которое ссылается черновик), потом сам файл.
    ed.change((d) => siteDropPhoto(d, id) as SiteSnapshot, 'phdel');
    if (!(await ed.flush())) return;
    const res = await callApi(() => api.api.org.site.photos[':id'].$delete({ param: { id } }));
    if (!res.ok) {
      ed.toast(errorText(res.error), true);
      return;
    }
    ed.dropPhoto(id);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={pick ? t('site.ed.p.pick') : t('site.ed.p.title')}
      sub={t('site.ed.p.sub', { n: photos.length, max: SITE_PHOTOS_MAX })}
      size="mid"
      footer={
        <>
          {ed.ro ? null : (
            <button
              type="button"
              className={buttonClass('default')}
              onClick={() =>
                ed.upload((id) => {
                  if (!pick) return;
                  onClose();
                  pick(id);
                })
              }
            >
              <Icon name="upload" size="sm" />
              {t('site.ed.p.up')}
            </button>
          )}
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.close')}
          </button>
        </>
      }
    >
      {photos.length ? (
        <div className="se-shelf">
          {photos.map((p, i) => {
            const src = ed.photo(p.id)?.url ?? '';
            const img = (
              <div className="st-img st-square">
                {/* Фото полки через свой адрес выдачи (переход на подписанную ссылку). */}
                <img src={src} alt="" loading="lazy" decoding="async" />
              </div>
            );
            return (
              <div key={p.id} className="se-sh" data-se-photo={p.id}>
                {pick ? (
                  <button
                    type="button"
                    className="se-shp"
                    aria-label={t('site.ed.p.pick_one', { n: i + 1 })}
                    onClick={() => {
                      onClose();
                      pick(p.id);
                    }}
                  >
                    {img}
                  </button>
                ) : (
                  img
                )}
                <span className="hint text-[12px] text-muted">
                  {t(`site.shape.${p.shape}` as UiTextKey)} · {p.width}×{p.height}
                </span>
                {ed.ro || pick ? null : (
                  <button
                    type="button"
                    className={`icon-btn ${iconButtonClass('sm')}`}
                    aria-label={t('site.ed.p.del', { n: i + 1 })}
                    onClick={() => setDel(p.id)}
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t('site.ed.p.none')}</p>
      )}
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        title={t('site.ed.p.del_q')}
        text={t('site.ed.p.del_t')}
        ok={t('site.ed.a.del')}
        danger
        onConfirm={() => del && void remove(del)}
      />
    </Modal>
  );
}
