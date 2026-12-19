'use client';

import {
  ADMIN_DICT_META,
  IO_COLUMNS,
  ioTsv,
  isAdminValueDict,
  pluralForm,
  type IoDict,
} from '@buhuchet/domain';
import { AdminDictImportApplied, AdminDictImportPreview } from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  Icon,
  inputClass,
  linkButtonClass,
  MiniTable,
  Modal,
  Note,
  Plate,
  Plates,
  StatusPill,
  useToast,
  type MiniRow,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useId, useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { useKb } from '../kb/kb-provider';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { spreadText } from './dues-preview';
import { dictIoFileQuery, usePdictsRefresh } from './pdicts-data';

/*
 * Админка → «Справочники платформы» → «Выгрузить в Excel» и «Загрузить из Excel» (задача 2.37; ТЗ
 * «Выгрузка и загрузка справочников»; прототип admin/platform-dicts-io.js: exportDlg, importDictDlg).
 * Файл собирает и разбирает сервер: выгрузка — текст для «Скопировать» и .xlsx, загрузка — вставка или
 * файл, сравнение со справочником, «ОК, применить».
 */

const io = api.api.admin['platform-dicts-io'];

/** Своя подсказка загрузки (прототип `DX.<справочник>.hint`): акты, ссылки на закон, выгрузка НБКР. */
const OWN_IMPORT_HINT: Partial<
  Record<IoDict, 'pdicts.law.io.hint_acts' | 'pdicts.law.io.hint_links' | 'pdicts.bik.io.hint'>
> = {
  lawacts: 'pdicts.law.io.hint_acts',
  lawlinks: 'pdicts.law.io.hint_links',
  bik: 'pdicts.bik.io.hint',
};

/** «БИК банков» не отключается, а закрывается (доработки 19.12.2026, П5): «Будет закрыто», «закроется». */
const offLabels = (dict: IoDict) =>
  dict === 'bik'
    ? ({ plate: 'pdicts.bik.io.plate_off', what: 'pdicts.bik.io.what_off' } as const)
    : ({ plate: 'pdicts.io.import.plate.off', what: 'pdicts.io.import.what.off' } as const);

const rowsText = (t: Translate, n: number) => t(`pdicts.io.rows.${pluralForm(n)}`, { n });

/**
 * Строка над списком справочника (прототип `ioBar`): «Выгрузка и загрузка через Excel: сопоставление по
 * коду, перед применением — сравнение.» и кнопки «Выгрузить» и «Загрузить» — те же окна, что пункты
 * «+ Добавить».
 */
export function IoBar({
  onExport,
  onImport,
  text,
}: {
  onExport: () => void;
  onImport: () => void;
  /** Своя подпись строки (вкладка «Акты и редакции»: акты и ссылки на закон). */
  text?: string;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2" data-io-bar="">
      <span className="text-[13px] text-muted">{text ?? t('pdicts.io.bar.text')}</span>
      <div className="grow" />
      <button type="button" className={buttonClass('default', 'sm')} onClick={onExport}>
        <Icon name="download" size="sm" />
        {t('pdicts.io.bar.export')}
      </button>
      <button type="button" className={buttonClass('default', 'sm')} onClick={onImport}>
        <Icon name="upload" size="sm" />
        {t('pdicts.io.bar.import')}
      </button>
    </div>
  );
}

/** Окно «Выгрузка» (прототип exportDlg): строки для Excel, «Скопировать» и «Скачать для Excel». */
export function ExportDialog({
  dict,
  open,
  onClose,
}: {
  dict: IoDict;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const file = useQuery({ ...dictIoFileQuery(dict), enabled: open });
  const text = file.data ? ioTsv([file.data.header, ...file.data.rows]) : '';
  const textId = useId();
  const send = useCallback(() => io[':dict'].xlsx.$get({ param: { dict } }), [dict]);
  const exporter = useListExport(send);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t('pdicts.io.export.copied'), { icon: 'paste' });
    } catch {
      (document.getElementById(textId) as HTMLTextAreaElement | null)?.select();
    }
  };
  const keyCode = isAdminValueDict(dict) && 'key' in ADMIN_DICT_META[dict].code;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      title={t('pdicts.io.export.title', { dict: t(`pdicts.title.${dict}`) })}
      sub={
        file.data
          ? t('pdicts.io.export.sub', { rows: rowsText(t, file.data.rows.length) })
          : undefined
      }
      footer={
        <>
          <button
            type="button"
            className={buttonClass()}
            disabled={!text}
            onClick={() => void copy()}
          >
            <Icon name="paste" size="sm" />
            {t('pdicts.io.export.copy')}
          </button>
          <div className="grow" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.close')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={exporter.exporting}
            onClick={() => void exporter.run()}
          >
            <Icon name="download" size="sm" />
            {t('pdicts.io.export.download')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Note icon="info">
          {t(keyCode ? 'pdicts.io.export.note_key' : 'pdicts.io.export.note')}
        </Note>
        <textarea
          id={textId}
          readOnly
          aria-label={t('pdicts.io.export.text')}
          value={text}
          className={`${inputClass({ mono: true, multiline: true })} min-h-[260px] text-[12px] whitespace-pre`}
        />
      </div>
    </Modal>
  );
}

type Preview = AdminDictImportPreview;

/** Тело запроса: вставка и файл CSV — текстом, файл .xlsx — как есть (его читает сервер). */
type Upload = { kind: 'text'; text: string } | { kind: 'file'; file: File };

function post(url: string, data: Upload) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type':
        data.kind === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
    },
    body: data.kind === 'text' ? data.text : data.file,
  });
}

/** Файл .xlsx (архив ZIP): его разбирает сервер, в поле «Данные» его не показать. */
const isXlsx = (file: File) =>
  /\.xlsx$/i.test(file.name) ||
  file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Текст файла CSV: UTF-8, иначе Windows-1251 — так сохраняет Excel. */
async function fileText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

/** Было → стало: зачёркнутое прежнее и жирное новое; пустое — «пусто» (прототип). */
function changeLine(t: Translate, c: Preview['change'][number]['changes'][number]) {
  const empty = t('pdicts.io.import.empty_value');
  return (
    <span key={c.title} className="block">
      {c.title}: <s className="text-faint">{c.from || empty}</s> → <b>{c.to || empty}</b>
    </span>
  );
}

const WHAT = {
  error: { tone: 'red', icon: 'alert', label: 'pdicts.io.import.what.error' },
  add: { tone: 'green', icon: 'plus', label: 'pdicts.io.import.what.add' },
  change: { tone: 'blue', icon: 'edit', label: 'pdicts.io.import.what.change' },
  off: { tone: 'orange', icon: 'ban', label: 'pdicts.io.import.what.off' },
} as const;

/**
 * Строки сравнения (прототип: ошибки, «добавится», «изменится», «отключится»); у отключаемого —
 * название и другие изменённые поля, без «Активно».
 */
function previewRows(t: Translate, p: Preview, activeTitle: string, dict: IoDict): MiniRow[] {
  const what = (key: keyof typeof WHAT) => {
    const w = WHAT[key];
    const label = key === 'off' ? offLabels(dict).what : w.label;
    return <StatusPill tone={w.tone} icon={w.icon} label={t(label)} size="sm" />;
  };
  // На телефоне «Подробно» — на всю ширину карточки: там «было → стало» и тексты ошибок.
  const row = (key: string, pill: ReactNode, code: string, details: ReactNode): MiniRow => ({
    key,
    cells: { what: pill, code: <span className="font-mono">{code}</span>, details },
    wide: ['details'],
  });
  return [
    ...p.errors.map((r) =>
      row(
        `e${r.line}`,
        what('error'),
        r.code || '—',
        t('pdicts.io.err.line', { n: r.line, text: r.errors.join('; ') }),
      ),
    ),
    ...p.add.map((r) => row(`a${r.line}`, what('add'), r.code, r.name)),
    ...p.change.map((r) =>
      row(
        `c${r.line}`,
        what('change'),
        r.code,
        r.changes.map((c) => changeLine(t, c)),
      ),
    ),
    ...p.off.map((r) => {
      const others = r.changes.filter((c) => c.title !== activeTitle);
      return row(
        `o${r.line}`,
        what('off'),
        r.code,
        <>
          {r.name}
          {others.map((c) => changeLine(t, c))}
        </>,
      );
    }),
  ];
}

/**
 * Окно «Загрузка» (прототип importDictDlg): вставка из Excel или файл → «Сравнить» → плашки «Будет
 * добавлено», «Будет изменено», «Будет отключено», «Строк с ошибками» и строки «Что будет» → «ОК,
 * применить N». Сервер проверяет и записывает строки так же, как окно правки; справочник или файл
 * изменились после сравнения — сообщение, сравнить заново.
 */
export function ImportDialog({
  dict,
  open,
  onClose,
}: {
  dict: IoDict;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = usePdictsRefresh();
  const kb = useKb();
  const fieldId = useId();
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Ошибка всего файла (нет заголовков, нет столбца кода) — в подвале окна, как в прототипе.
  const [fatal, setFatal] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useQuery({ ...dictIoFileQuery(dict), enabled: false });
  const upload = (): Upload | null =>
    file ? { kind: 'file', file } : text.trim() ? { kind: 'text', text } : null;

  const compare = async () => {
    const data = upload();
    if (!data) return setError(t('err.import_empty'));
    setBusy(true);
    try {
      const res = await callApi(() => post(`/api/admin/platform-dicts-io/${dict}/preview`, data));
      if (!res.ok) return setFatal(errorText(res.error));
      setError(null);
      setFatal(null);
      setPreview(AdminDictImportPreview.parse(res.data));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    const data = upload();
    if (!data || !preview) return;
    setBusy(true);
    try {
      const url = `/api/admin/platform-dicts-io/${dict}/apply?stamp=${preview.stamp}`;
      const res = await callApi(() => post(url, data));
      if (!res.ok) {
        toast(errorText(res.error), { bad: true });
        // Справочник изменился — сравнить заново.
        if (res.error.code === 'import_changed') setPreview(null);
        return;
      }
      const { load, pending } = AdminDictImportApplied.parse(res.data);
      // Урок Админки «Выгрузить и загрузить справочник через Excel» (прототип ckHit 'pdload').
      kb.hit('pdload');
      refresh(dict);
      refresh('loads');
      const done = t('pdicts.io.import.done', {
        added: load.added,
        changed: load.changed,
        disabled: load.disabled,
      });
      toast(pending ? `${done}. ${t('pdicts.dues.pending')}` : done, { icon: 'upload' });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const fillCurrent = async () => {
    const res = await current.refetch();
    if (!res.data) return;
    setFile(null);
    setText(ioTsv([res.data.header, ...res.data.rows]));
    setError(null);
    setFatal(null);
    setPreview(null);
  };

  // Файл CSV — в поле «Данные», как в прототипе: его видно и можно поправить; .xlsx — плашкой.
  const choose = async (chosen: File) => {
    setError(null);
    setFatal(null);
    if (isXlsx(chosen)) return setFile(chosen);
    setFile(null);
    setText(await fileText(chosen));
    toast(t('pdicts.io.import.file_read'), { icon: 'upload' });
  };

  const columns = IO_COLUMNS[dict];
  // «Активно» — столбец `active` (у шагов уроков за ним «Место для «Перейти»», у новостей его нет).
  const active = columns.find((c) => c.key === 'active');
  const activeTitle = active ? t(active.title) : '';
  const n = preview ? preview.add.length + preview.change.length + preview.off.length : 0;
  const title = t('pdicts.io.import.title', { dict: t(`pdicts.title.${dict}`) });

  const footer = preview ? (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={() => setPreview(null)}>
        <Icon name="left" size="sm" />
        {t('pdicts.io.import.back')}
      </button>
      <div className="grow" />
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        className={buttonClass('cta')}
        disabled={!n || busy}
        onClick={() => void apply()}
      >
        {t('pdicts.io.import.apply', { n: n || '' })}
      </button>
    </>
  ) : (
    <>
      {fatal ? (
        <span className="inline-flex items-center gap-1.5 text-[13px] text-danger" role="alert">
          <Icon name="alert" size="sm" />
          {fatal}
        </span>
      ) : null}
      <div className="grow" />
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        className={buttonClass('cta')}
        disabled={busy}
        onClick={() => void compare()}
      >
        {t('pdicts.io.import.compare')}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      title={title}
      sub={t('pdicts.io.import.sub')}
      dirty={!!(text || file)}
      footer={footer}
    >
      {preview ? (
        <PreviewBody preview={preview} activeTitle={activeTitle} dict={dict} />
      ) : (
        <div className="flex flex-col gap-3">
          <Field
            id={fieldId}
            label={t('pdicts.io.import.data')}
            full
            error={error ?? undefined}
            hint={
              OWN_IMPORT_HINT[dict]
                ? t(OWN_IMPORT_HINT[dict], { cols: columns.map((c) => t(c.title)).join(', ') })
                : t(active ? 'pdicts.io.import.hint' : 'pdicts.io.import.hint_no_active', {
                    cols: columns.map((c) => t(c.title)).join(', '),
                    active: activeTitle,
                  })
            }
          >
            {file ? (
              <div className={`${inputClass()} flex items-center gap-2`}>
                <Icon name="file" size="sm" />
                {t('pdicts.io.import.file_chosen', { name: file.name })}
              </div>
            ) : (
              <textarea
                id={fieldId}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                  setFatal(null);
                }}
                placeholder={t('pdicts.io.import.placeholder')}
                className={`${inputClass({ mono: true, multiline: true })} min-h-[220px] text-[12px]`}
              />
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <label className={`${buttonClass('default', 'sm')} cursor-pointer`}>
              <Icon name="upload" size="sm" />
              {t('pdicts.io.import.file')}
              <input
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                hidden
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  if (chosen) void choose(chosen);
                }}
              />
            </label>
            <button type="button" className={linkButtonClass()} onClick={() => void fillCurrent()}>
              {t('pdicts.io.import.current')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Сравнение: плашки, строки «Что будет» и «Без изменений». */
function PreviewBody({
  preview,
  activeTitle,
  dict,
}: {
  preview: Preview;
  activeTitle: string;
  dict: IoDict;
}) {
  const t = useT();
  const n = preview.add.length + preview.change.length + preview.off.length;
  const errors = preview.errors.length;
  const rows = previewRows(t, preview, activeTitle, dict);
  return (
    <div className="flex flex-col gap-3">
      <Plates>
        <Plate
          id="add"
          icon="plus"
          color="green"
          label={t('pdicts.io.import.plate.add')}
          value={String(preview.add.length)}
        />
        <Plate
          id="change"
          icon="edit"
          color="blue"
          label={t('pdicts.io.import.plate.change')}
          value={String(preview.change.length)}
        />
        <Plate
          id="off"
          icon="ban"
          color="orange"
          label={t(offLabels(dict).plate)}
          value={String(preview.off.length)}
        />
        <Plate
          id="errors"
          icon="alert"
          color={errors ? 'red' : 'green'}
          label={t('pdicts.io.import.plate.errors')}
          value={String(errors)}
          sub={t(errors ? 'pdicts.io.import.plate.errors_sub' : 'pdicts.io.import.plate.no_errors')}
        />
      </Plates>
      {preview.act.reports > 0 ? (
        <Note icon="info">
          {t('pdicts.io.import.act', {
            types: t(`pdicts.io.import.act_types.${pluralForm(preview.act.types)}`, {
              n: preview.act.types,
            }),
            reports: t(
              `pdicts.io.import.act_${preview.act.types > 1 ? 'many' : 'one'}.${pluralForm(preview.act.reports)}`,
              { n: preview.act.reports },
            ),
          })}
        </Note>
      ) : null}
      {preview.dues === null || preview.dues.reports > 0 ? (
        <Note tone="warn" icon="alert">
          {preview.dues
            ? t('pdicts.io.import.dues', { spread: spreadText(t, preview.dues) })
            : t('pdicts.dues.later')}
        </Note>
      ) : null}
      {/* На телефоне прокручивается всё окно, на ПК — только строки (прототип: max-height 340px). */}
      <div className="md:max-h-[340px] md:overflow-auto">
        <MiniTable
          label={t('pdicts.io.import.table')}
          columns={[
            { key: 'what', label: t('pdicts.io.import.col.what'), width: 130 },
            { key: 'code', label: t('pdicts.io.import.col.code'), width: 110 },
            { key: 'details', label: t('pdicts.io.import.col.details') },
          ]}
          rows={rows}
          empty={
            !n && !errors
              ? t(`pdicts.io.import.same.${pluralForm(preview.same)}`, { n: preview.same })
              : ''
          }
        />
      </div>
      <p className="text-[12px] text-faint">
        {t('pdicts.io.import.unchanged', { n: preview.same })}
        {preview.skipped ? ` ${t('pdicts.bik.io.skipped', { n: preview.skipped })}` : null}
      </p>
    </div>
  );
}
