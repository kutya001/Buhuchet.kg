'use client';

import {
  fileUploadProblem,
  FILE_MESSAGES,
  GDRIVE_SCOPE,
  gdriveFetchOf,
  gdriveFileName,
  type FileProblem,
} from '@buhuchet/domain';
import { GdrivePicker } from '@buhuchet/shared';
import { buttonClass, Icon, iconButtonClass, inputClass, Tag, useToast } from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, callApi } from '../api-client';
import { useT } from '../l10n/provider';
import {
  addDriveFiles,
  attachFilesOf,
  dropDriveFile,
  markGdriveFile,
  NO_ATTACH_FILES,
  pickOwnFiles,
  type AttachFiles,
} from './gdrive-mark';
import type { Translate } from '../l10n/translate';
import {
  PICKER_TABS,
  pickerSize,
  pickerView,
  pickerWhat,
  type PickerViewApi,
} from './gdrive-picker';

/**
 * «Прикрепить файл с Google Диска» (доработки 08.12.2026, П1–П5; прототип v203 `modules/gdrive.js`).
 *
 * Кнопка «С Google Диска» открывает окна Google: вход и разрешение (Google Identity Services, вид
 * доступа drive.file — только выбранные файлы), затем окно выбора (Google Picker). Выбранный файл
 * скачивает браузер (документы и презентации Google — как PDF, таблицы — как XLSX) и отдаёт полю как
 * обычный `File`; дальше — тот же путь загрузки, что у файла с компьютера (`uploadFile`), с отметкой
 * `origin: 'gdrive'`. Ключ доступа Google живёт только здесь, в памяти страницы, около часа: на сервер
 * он не уходит. Ключей окна выбора нет в настройках сайта — кнопки нет.
 */

type PickerKeys = NonNullable<GdrivePicker['picker']>;

/** Ключи окна выбора: `null` — кнопки нет (не заданы или нет права «Загружать файлы»). */
export const gdriveKeysQuery = queryOptions({
  queryKey: ['gdrive-keys'],
  queryFn: async (): Promise<PickerKeys | null> => {
    const res = await callApi(() => api.api.files.gdrive.$get());
    return res.ok ? GdrivePicker.parse(res.data).picker : null;
  },
  staleTime: Infinity,
  retry: false,
});

/* ───────────── Отметка «С Google Диска» ───────────── */

/** Отметка «С Google Диска» у названия файла (прототип v203 `gdMark`). */
export function GdriveMark() {
  const t = useT();
  return (
    <Tag icon="cloud" title={t('files.gd.mark_hint')}>
      {t('files.gd.mark')}
    </Tag>
  );
}

/** Отметка для строки `FilesBox` и списков: есть только у файла с Google Диска. */
export function gdriveMarkOf(t: Translate, origin: string | null | undefined) {
  return origin === 'gdrive'
    ? { label: t('files.gd.mark'), title: t('files.gd.mark_hint') }
    : undefined;
}

/* ───────────── Окна Google ───────────── */

interface PickedDoc {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GoogleApi {
  accounts: {
    oauth2: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        callback: (r: GoogleTokenResponse) => void;
        error_callback?: (e: { type?: string }) => void;
      }): { requestAccessToken(o?: { prompt?: string }): void };
    };
  };
  picker: PickerViewApi & {
    Feature: { MULTISELECT_ENABLED: string; SUPPORT_DRIVES: string };
    Action: { PICKED: string; CANCEL: string };
    PickerBuilder: new () => PickerBuilder;
  };
}

interface PickerBuilder {
  addView(view: unknown): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setLocale(locale: string): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  setSize(width: number, height: number): PickerBuilder;
  enableFeature(feature: string): PickerBuilder;
  setCallback(cb: (data: { action: string; docs?: PickedDoc[] }) => void): PickerBuilder;
  build(): { setVisible(on: boolean): void };
}

type GoogleWindow = Window & {
  google?: GoogleApi;
  gapi?: { load(name: string, o: { callback: () => void; onerror: () => void }): void };
};

const SCRIPTS = {
  gsi: 'https://accounts.google.com/gsi/client',
  gapi: 'https://apis.google.com/js/api.js',
} as const;

const loaded = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let p = loaded.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        loaded.delete(src);
        el.remove();
        reject(new Error('gdrive_script'));
      };
      document.head.appendChild(el);
    });
    loaded.set(src, p);
  }
  return p;
}

let pickerReady: Promise<GoogleApi> | null = null;

/** Скрипты Google: вход (GIS) и окно выбора (gapi `picker`) — один раз на страницу. */
function loadGoogle(): Promise<GoogleApi> {
  pickerReady ??= Promise.all([loadScript(SCRIPTS.gsi), loadScript(SCRIPTS.gapi)])
    .then(
      () =>
        new Promise<GoogleApi>((resolve, reject) => {
          const w = window as GoogleWindow;
          if (!w.gapi) return reject(new Error('gdrive_script'));
          w.gapi.load('picker', {
            callback: () => (w.google ? resolve(w.google) : reject(new Error('gdrive_script'))),
            onerror: () => reject(new Error('gdrive_script')),
          });
        }),
    )
    .catch((e: unknown) => {
      pickerReady = null;
      throw e;
    });
  return pickerReady;
}

/** Ключ доступа Google — только в памяти страницы, до срока минус минута. */
let token: { value: string; until: number } | null = null;

/** Вход и разрешение Google; закрыл окно или не разрешил — `null`. */
function accessToken(google: GoogleApi, clientId: string): Promise<string | null> {
  if (token && token.until > Date.now()) return Promise.resolve(token.value);
  return new Promise((resolve) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: GDRIVE_SCOPE,
      callback: (r) => {
        if (!r.access_token || r.error) return resolve(null);
        token = {
          value: r.access_token,
          until: Date.now() + Math.max(0, (r.expires_in ?? 3600) - 60) * 1000,
        };
        resolve(r.access_token);
      },
      error_callback: () => resolve(null),
    });
    client.requestAccessToken();
  });
}

/**
 * Окно выбора Google; закрыл — пустой список. Настройки окна — доработки 11.12.2026 (`gdrive-picker.ts`):
 * русский язык, свой заголовок, размер по экрану ПК, вкладки по порядку заказчика списком, папки.
 */
function pickDocs(
  google: GoogleApi,
  keys: PickerKeys,
  access: string,
  how: { multiple: boolean; title: string },
): Promise<PickedDoc[]> {
  return new Promise((resolve) => {
    let builder = new google.picker.PickerBuilder();
    for (const tab of PICKER_TABS) builder = builder.addView(pickerView(google.picker, tab));
    builder = builder
      .enableFeature(google.picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(access)
      .setDeveloperKey(keys.apiKey)
      .setAppId(keys.appId)
      .setLocale('ru')
      .setTitle(how.title)
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) resolve(data.docs ?? []);
        else if (data.action === google.picker.Action.CANCEL) resolve([]);
      });
    const size = pickerSize(window.innerWidth, window.innerHeight);
    if (size) builder = builder.setSize(size.w, size.h);
    if (how.multiple) builder = builder.enableFeature(google.picker.Feature.MULTISELECT_ENABLED);
    builder.build().setVisible(true);
  });
}

const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';

/** Скачать выбранный файл; документ, таблицу и презентацию Google — выгрузкой в PDF или XLSX. */
async function download(
  doc: PickedDoc,
  access: string,
): Promise<File | 'not_file' | { problem: FileProblem } | null> {
  const how = gdriveFetchOf(doc.mimeType);
  if (!how) return 'not_file';
  const id = encodeURIComponent(doc.id);
  const url =
    how.kind === 'export'
      ? `${DRIVE_FILES}/${id}/export?mimeType=${encodeURIComponent(how.mimeType)}`
      : // Файл с общего диска Google отдаёт только с `supportsAllDrives` (вкладка «Общие диски», 11.12.2026).
        `${DRIVE_FILES}/${id}?alt=media&supportsAllDrives=true`;
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${access}` } });
    if (!res.ok) {
      // Ключ отозван или истёк раньше срока — следующий выбор спросит вход заново.
      if (res.status === 401) token = null;
      return null;
    }
    const blob = await res.blob();
    // Размера заранее не было (выгрузка документа Google) — проверить скачанное до загрузки.
    const problem = fileUploadProblem({ name: gdriveFileName(doc.name, how), size: blob.size });
    if (problem) return { problem };
    const type = how.kind === 'export' ? how.mimeType : blob.type || doc.mimeType;
    const file = new File([blob], gdriveFileName(doc.name, how), { type });
    return markGdriveFile(file);
  } catch {
    return null;
  }
}

/**
 * Кнопка «С Google Диска» поля: какие ключи и что делать с выбранными файлами. `shown` — есть ключи;
 * `pick` открывает окна Google и отдаёт скачанные файлы (ничего не выбрано — пустой список), отказы
 * показывает уведомлением сама.
 */
export function useGdrivePick() {
  const t = useT();
  const toast = useToast();
  const keys = useQuery(gdriveKeysQuery).data ?? null;
  const [busy, setBusy] = useState(false);

  /** `what` — для чего файл («Выберите файл для: …»); нет — заголовок без него. */
  const pick = async (multiple: boolean, what?: string | null): Promise<File[]> => {
    if (!keys || busy) return [];
    setBusy(true);
    try {
      const google = await loadGoogle();
      const access = await accessToken(google, keys.clientId);
      if (!access) return [];
      const title = what ? t('files.gd.title_for', { what }) : t('files.gd.title');
      const docs = await pickDocs(google, keys, access, { multiple, title });
      const files: File[] = [];
      let failed = false;
      for (const doc of docs) {
        // Заранее: файл больше 20 МБ или программа — не скачивается зря (размер есть у обычных файлов).
        const problem =
          gdriveFetchOf(doc.mimeType)?.kind === 'download'
            ? fileUploadProblem({ name: doc.name, size: doc.sizeBytes ?? 0 })
            : null;
        if (problem) {
          toast(t('files.gd.problem', { name: doc.name, problem: FILE_MESSAGES[problem] }), {
            bad: true,
          });
          continue;
        }
        const got = await download(doc, access);
        if (got === 'not_file') {
          toast(t('files.gd.not_file', { name: doc.name }), { bad: true });
        } else if (got instanceof File) {
          files.push(got);
        } else if (got) {
          toast(t('files.gd.problem', { name: doc.name, problem: FILE_MESSAGES[got.problem] }), {
            bad: true,
          });
        } else {
          failed = true;
        }
      }
      if (failed) toast(t('files.gd.fail'), { bad: true });
      return files;
    } catch {
      toast(t('files.gd.fail'), { bad: true });
      return [];
    } finally {
      setBusy(false);
    }
  };

  return { shown: keys !== null, busy, pick };
}

/** Кнопка «С Google Диска» (прототип v203 `gdBtn`); без ключей — ничего. */
export function GdriveButton({
  onPick,
  multiple = true,
  size = 'sm',
  what,
}: {
  onPick: (files: File[]) => void;
  multiple?: boolean;
  size?: 'sm' | 'md';
  /**
   * Для чего файл — в заголовок окна Google: только название записи (контрагент, отчёт, период,
   * проект) — без сумм и ФИО: заголовок уходит Google. Не задано — «Выберите файл».
   */
  what?: string | null;
}) {
  const t = useT();
  const drive = useGdrivePick();
  if (!drive.shown) return null;
  return (
    <button
      type="button"
      data-gdrive=""
      className={buttonClass('default', size)}
      title={t('files.gd.btn_hint')}
      disabled={drive.busy}
      aria-busy={drive.busy || undefined}
      onClick={() => {
        void drive.pick(multiple, pickerWhat(what)).then((files) => {
          if (files.length) onPick(files);
        });
      }}
    >
      <Icon name="cloud" size="sm" />
      {t('files.gd.btn')}
    </button>
  );
}

/**
 * Поле файлов формы с кнопкой «С Google Диска» (доработки 08.12.2026, П1; прототип v203 `.gd-row`):
 * выбор с компьютера и строка под ним — кнопка и файлы с Google Диска, у каждого «×». Новый выбор с
 * компьютера заменяет только файлы с компьютера (П1). `onPick` получает все файлы поля вместе; у
 * поля на один файл (`multiple={false}`) — последний выбранный.
 */
export function AttachFilesInput({
  control,
  onPick,
  attr,
  multiple = true,
  what,
}: {
  control: object;
  onPick: (files: File[]) => void;
  /** Атрибут поля для тестов, например `data-money-files`. */
  attr?: `data-${string}`;
  multiple?: boolean;
  /** Для чего файл — в заголовок окна Google (`GdriveButton`). */
  what?: string | null;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<AttachFiles>(NO_ATTACH_FILES);
  const change = (next: AttachFiles) => {
    setState(next);
    // У поля на один файл выбор с Google Диска убирает файл с компьютера и из самого поля.
    if (!next.own.length && input.current) input.current.value = '';
    onPick(attachFilesOf(next));
  };

  return (
    <div className="grid min-w-0 gap-1.5">
      <input
        {...control}
        {...(attr ? { [attr]: '' } : {})}
        ref={input}
        type="file"
        multiple={multiple}
        className={inputClass({ file: true })}
        onChange={(e) => change(pickOwnFiles(state, [...(e.target.files ?? [])], multiple))}
      />
      <GdriveRow
        files={state.drive}
        multiple={multiple}
        what={what}
        onAdd={(files) => change(addDriveFiles(state, files, multiple))}
        onDrop={(file) => change(dropDriveFile(state, file))}
        dropLabel={(name) => t('files.gd.drop', { name })}
      />
    </div>
  );
}

function GdriveRow({
  files,
  multiple,
  what,
  onAdd,
  onDrop,
  dropLabel,
}: {
  files: readonly File[];
  multiple: boolean;
  what?: string | null;
  onAdd: (files: File[]) => void;
  onDrop: (file: File) => void;
  dropLabel: (name: string) => string;
}) {
  const shown = useQuery(gdriveKeysQuery).data != null;
  if (!shown && !files.length) return null;
  return (
    <div data-gd-row="" className="flex min-w-0 flex-wrap items-center gap-1.5">
      {files.map((f, i) => (
        <span
          key={`${f.name}-${i}`}
          data-gd-chip=""
          title={f.name}
          className="inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-line bg-pane-alt py-0.5 pr-0.5 pl-1.5 text-xs text-ink"
        >
          <Icon name="cloud" size="sm" className="flex-none text-muted" />
          <span className="min-w-0 truncate">{f.name}</span>
          <button
            type="button"
            className={iconButtonClass('sm')}
            aria-label={dropLabel(f.name)}
            title={dropLabel(f.name)}
            onClick={() => onDrop(f)}
          >
            <Icon name="x" size="sm" />
          </button>
        </span>
      ))}
      {/* Как прототип v203 `gdBind`: сначала выбранные файлы, затем кнопка. */}
      <GdriveButton onPick={onAdd} multiple={multiple} what={what} />
    </div>
  );
}
