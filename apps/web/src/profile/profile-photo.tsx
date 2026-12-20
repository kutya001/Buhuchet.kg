'use client';

import {
  initials,
  PHOTO_JPEG_QUALITY,
  PHOTO_PICK_ACCEPT,
  PHOTO_SIDE,
  PHOTO_SOURCE_MAX_BYTES,
  type UiTextKey,
} from '@buhuchet/domain';
import { PhotoAskInfo, PhotoAskSent, PhotoSaved, type Employee } from '@buhuchet/shared';
import { Avatar, buttonClass, ConfirmDialog, Hint, Icon, Note, useToast } from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useStaffRefresh } from '../staff/staff-data';

/*
 * Фото профиля (доработки 20.12.2026, П6; прототип v214 modules/profile.js `empAva`, `pfPhotoPick`,
 * `pfPhotoDel`, `pfAskDlg`): в «Мой профиль» — загрузить, заменить, убрать своё; в карточке сотрудника —
 * «Убрать фото» с правом «Сотрудники и роли»; над списком «Сотрудники» — «Попросить дополнить профиль»
 * (владелец). Квадрат по центру и сжатие до 512 × 512 JPEG делает браузер, сервер принимает готовый JPEG.
 */

/** Адрес фото сотрудника с меткой версии: новое фото — новый адрес (кэш браузера). Нет фото — null. */
export function employeePhotoSrc(id: string, photo: string | null | undefined): string | null {
  return photo ? `/api/staff/${id}/photo?v=${encodeURIComponent(photo)}` : null;
}

/** Что не так с выбранным файлом до чтения (прототип `pfPhotoPick`): не фото или больше 10 МБ. */
export type PhotoPickProblem = 'type' | 'size';

const PHOTO_TYPE = /^image\/(jpeg|png|webp|heic|heif)$/;
const HEIC = /heic|heif/i;

export function photoPickProblem(file: {
  type: string;
  name: string;
  size: number;
}): PhotoPickProblem | null {
  // У HEIC браузер часто не называет тип: тогда — по расширению.
  const heicByName = !file.type && /\.(heic|heif)$/i.test(file.name);
  if (!PHOTO_TYPE.test(file.type) && !heicByName) return 'type';
  if (file.size > PHOTO_SOURCE_MAX_BYTES) return 'size';
  return null;
}

/** Текст отказа чтения: HEIC, который браузер не читает, — свой совет «сохраните как JPG». */
export function photoReadErrorKey(file: { type: string; name: string }): UiTextKey {
  return HEIC.test(file.type + file.name) ? 'profile.photo.err.heic' : 'profile.photo.err.read';
}

/** Квадрат по центру со стороной `side` из картинки `w × h` (прототип: `Math.min` сторон, по центру). */
export function centerSquare(w: number, h: number): { x: number; y: number; k: number } {
  const k = Math.min(w, h);
  return { x: (w - k) / 2, y: (h - k) / 2, k };
}

/** Вырезать квадрат по центру и сжать до 512 × 512 JPEG; не прочиталось — null. */
function cropPhoto(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const { x, y, k } = centerSquare(img.naturalWidth, img.naturalHeight);
      if (!k) return resolve(null);
      const canvas = document.createElement('canvas');
      canvas.width = PHOTO_SIDE;
      canvas.height = PHOTO_SIDE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.drawImage(img, x, y, k, k, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
      canvas.toBlob(resolve, 'image/jpeg', PHOTO_JPEG_QUALITY);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * «Мой профиль» → «Основное»: фото 64 px, «Загрузить фото» / «Заменить фото», «Убрать фото» (с
 * вопросом). После сохранения — перечитать оболочку: аватар в левой панели и меню.
 */
export function ProfilePhotoRow({
  employeeId,
  fullName,
  initial,
}: {
  employeeId: string;
  fullName: string;
  /** Метка версии фото из «кто я». */
  initial: string | null;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const queries = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState(initial);
  const [shown, setShown] = useState(initial);
  // Фото сменили на другом устройстве — «кто я» перечитан: показываем новое.
  if (shown !== initial) {
    setShown(initial);
    setPhoto(initial);
  }
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);

  const done = (data: unknown, text: UiTextKey, icon: 'image' | 'trash') => {
    const saved = PhotoSaved.safeParse(data);
    if (saved.success) setPhoto(saved.data.photo);
    void queries.invalidateQueries();
    router.refresh();
    toast(t(text), { icon });
  };

  const pick = async (file: File) => {
    const problem = photoPickProblem(file);
    if (problem) {
      toast(t(problem === 'size' ? 'profile.photo.err.size' : 'profile.photo.err.type'), {
        bad: true,
      });
      return;
    }
    setBusy(true);
    try {
      const blob = await cropPhoto(file);
      if (!blob) {
        toast(t(photoReadErrorKey(file)), { bad: true });
        return;
      }
      const res = await callApi(() =>
        api.api.profile.photo.$put(
          {},
          { headers: { 'content-type': 'image/jpeg' }, init: { body: blob } },
        ),
      );
      if (!res.ok) return toast(errorText(res.error), { bad: true });
      done(res.data, 'profile.photo.saved', 'image');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await callApi(() => api.api.profile.photo.$delete());
      if (!res.ok) return toast(errorText(res.error), { bad: true });
      done(res.data, 'profile.photo.removed', 'trash');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-profile-photo="" className="mb-3 flex flex-wrap items-center gap-3.5">
      <Avatar initials={initials(fullName)} size={64} src={employeePhotoSrc(employeeId, photo)} />
      <div className="min-w-0 flex-1">
        <b>{t('profile.photo')}</b>
        <Hint>{t('profile.photo.hint')}</Hint>
      </div>
      <input
        ref={input}
        type="file"
        accept={PHOTO_PICK_ACCEPT}
        className="hidden"
        data-profile-photo-input=""
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void pick(file);
        }}
      />
      <button
        type="button"
        className={buttonClass('default', 'sm')}
        disabled={busy}
        data-profile-photo-pick=""
        onClick={() => input.current?.click()}
      >
        <Icon name="image" size="sm" />
        {t(photo ? 'profile.photo.replace' : 'profile.photo.upload')}
      </button>
      {photo ? (
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={busy}
          data-profile-photo-remove=""
          onClick={() => setAsk(true)}
        >
          {t('profile.photo.remove')}
        </button>
      ) : null}
      <ConfirmDialog
        open={ask}
        onClose={() => setAsk(false)}
        title={t('profile.photo.del.title')}
        text={t('profile.photo.del.text')}
        ok={t('profile.photo.remove')}
        danger
        onConfirm={() => void remove()}
      />
    </div>
  );
}

/**
 * Карточка сотрудника → «Основное»: фото 64 px с подписью «Фото из профиля сотрудника»; «Убрать фото» —
 * с правом «Сотрудники и роли» и не в своей карточке (своё убирают в «Мой профиль»). Фото нет — строки нет.
 */
export function EmployeePhotoRow({ e, canRemove }: { e: Employee; canRemove: boolean }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useStaffRefresh();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!e.photo) return null;

  const remove = async () => {
    setBusy(true);
    try {
      const res = await callApi(() =>
        api.api.staff[':id'].photo.$delete({
          param: { id: e.id },
          query: { version: String(e.version) },
        }),
      );
      // Устарела версия или фото уже убрали — перечитать карточку.
      refresh();
      if (!res.ok) return toast(errorText(res.error), { bad: true });
      toast(t('staff.photo.removed'), { icon: 'trash' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-employee-photo="" className="mb-3 flex flex-wrap items-center gap-3.5">
      <Avatar initials={initials(e.fullName)} size={64} src={employeePhotoSrc(e.id, e.photo)} />
      <div className="min-w-0 flex-1">
        <b>{e.fullName}</b>
        <Hint>{t('staff.photo.hint')}</Hint>
      </div>
      {canRemove ? (
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={busy}
          data-employee-photo-remove=""
          onClick={() => setAsk(true)}
        >
          {t('staff.photo.remove')}
        </button>
      ) : null}
      <ConfirmDialog
        open={ask}
        onClose={() => setAsk(false)}
        title={t('staff.photo.del.title', { name: e.fullName })}
        text={t('staff.photo.del.text')}
        ok={t('staff.photo.remove')}
        danger
        onConfirm={() => void remove()}
      />
    </div>
  );
}

const photoAskQuery = queryOptions({
  queryKey: ['staff', 'photo-ask'],
  queryFn: async () => {
    const res = await api.api.staff['photo-ask'].$get();
    if (!res.ok) throw await apiFailure(res);
    return PhotoAskInfo.parse(await res.json());
  },
});

/**
 * «Попросить дополнить профиль» (владелец, прототип `pfAskDlg`): плашка над списком «Сотрудники» —
 * пока в организации больше одного сотрудника и у кого-то нет фото, — и пункт «+ Добавить». Окно
 * подтверждения перечисляет, кому придёт строка; второй раз за день сервер никому не кладёт.
 */
export function usePhotoAsk(on: boolean) {
  const t = useT();
  const toast = useToast();
  const failText = useFailText();
  const errorText = useErrorText();
  const queries = useQueryClient();
  const info = useQuery({ ...photoAskQuery, enabled: on });
  const [open, setOpen] = useState(false);

  const start = () => {
    void queries.fetchQuery({ ...photoAskQuery, staleTime: 0 }).then(
      (fresh) => {
        if (!fresh.missing.length) return toast(t('staff.photo_ask.all'), { icon: 'check' });
        setOpen(true);
      },
      (e: unknown) => toast(failText(e), { bad: true }),
    );
  };

  const send = async () => {
    const res = await callApi(() => api.api.staff['photo-ask'].$post());
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const n = PhotoAskSent.parse(res.data).sent;
    toast(n ? t('staff.photo_ask.sent', { n }) : t('staff.photo_ask.again'), {
      icon: n ? 'bell' : 'clock',
    });
  };

  const data = info.data;
  const note =
    on && data && data.missing.length > 0 && data.active > 1 ? (
      <Note icon="image">
        <span className="flex flex-wrap items-center gap-2.5" data-photo-ask="">
          <span className="min-w-0 flex-1">
            {t('staff.photo_ask.note', { n: data.withPhoto, m: data.active })}
          </span>
          <button type="button" className={buttonClass('default', 'sm')} onClick={start}>
            <Icon name="bell" size="sm" />
            {t('staff.photo_ask.button')}
          </button>
        </span>
      </Note>
    ) : null;

  const missing = data?.missing ?? [];
  const dialog = (
    <ConfirmDialog
      open={open}
      onClose={() => setOpen(false)}
      title={t('staff.photo_ask.title')}
      text={t('staff.photo_ask.text', {
        n: missing.length,
        names: missing.map((e) => e.shortName).join(', '),
      })}
      ok={t('staff.photo_ask.ok')}
      onConfirm={() => void send()}
    />
  );
  return { note, dialog, start };
}
