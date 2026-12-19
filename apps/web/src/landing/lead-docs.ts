import {
  LEAD_DOC_MAGIC_BYTES,
  LEAD_DOC_TEXT_KEYS,
  leadDocFormat,
  leadDocsProblem,
  type LeadDocFormat,
  type LeadDocKind,
  type LeadDocsFound,
  type UiTextKey,
} from '@buhuchet/domain';
import { LeadDocsRead, LeadUploadTicket } from '@buhuchet/shared';
import { api, callApi } from '../api-client';
import type { ApiErrorLike } from '../l10n/translate';

/*
 * Документы формы «Оставить заявку» (доработки 14.11.2026, блок 1; прототип v114 modules/lead-docs.js —
 * ldDocErr, ldDocsBind, ldParse): PDF до 20 МБ проверяется в браузере, кладётся в хранилище по
 * подписанной ссылке (мимо API: документ больше предела тела запроса) и разбирается на сервере тем же
 * разбором, что «Из свидетельства и выписки»; сервер ещё раз проверяет размер и начало файла.
 *
 * С 19.12.2026 (П11; прототип v211 ldKind, ldDocErr, ldManual) документ можно приложить фотографией: один
 * PDF или до 5 фото JPG, PNG, HEIC, WEBP, каждое до 20 МБ; вид файла — по первым байтам. Фото не
 * разбирается: под полями документов предупреждение, руководитель и адрес вписываются вручную.
 */

/** Какие файлы выбирает поле документа (прототип v211). */
export const LEAD_DOC_ACCEPT =
  'application/pdf,.pdf,image/jpeg,image/png,image/heic,image/heif,image/webp,.jpg,.jpeg,.png,.heic,.heif,.webp';

/** Поля формы, которые заполняются из документов (прототип `LD_REG`). */
export const LEAD_REG_FIELDS = ['firm', 'inn', 'okpo', 'head', 'address'] as const;
export type LeadRegField = (typeof LEAD_REG_FIELDS)[number];

type RegValues = Record<LeadRegField, string>;
type RegAuto = Partial<Record<LeadRegField, string>>;

/**
 * Смена формы (прототип ldDocsBind): подставленное разбором и не поправленное заявителем очищается,
 * поправленное остаётся.
 */
export function valuesAfterFormSwitch<V extends RegValues>(values: V, auto: RegAuto): V {
  const out = { ...values };
  for (const f of LEAD_REG_FIELDS) {
    if (auto[f] && values[f].trim() === auto[f]) out[f] = '' as V[typeof f];
  }
  return out;
}

/**
 * Итог разбора — в форму (прототип ldParse, ldMarkSync): найденное — в пустые поля и в поля, которые
 * подставил прежний разбор; поправленное заявителем не перезаписывается. `auto` — что теперь подставлено.
 */
export function valuesAfterRead<V extends RegValues>(
  values: V,
  auto: RegAuto,
  got: Partial<Record<LeadRegField, string>>,
): { values: V; auto: RegAuto } {
  const out = { ...values };
  const next = { ...auto };
  for (const f of LEAD_REG_FIELDS) {
    const value = got[f];
    if (!value) continue;
    const cur = values[f].trim();
    if (!cur || cur === auto[f]) {
      out[f] = value as V[typeof f];
      next[f] = value;
    }
  }
  return { values: out, auto: next };
}

/** Ключ словаря «Приложите …» по виду документа (`land.f.doc.gns` → `land.e.doc.gns`). */
export const docMissingKey = (kind: LeadDocKind) =>
  LEAD_DOC_TEXT_KEYS[kind].replace('land.f.doc.', 'land.e.doc.') as UiTextKey;

/** Вид файла по первым байтам (прототип v211 ldKind); не прочитался или не PDF и не фото — null. */
async function fileFormat(file: File): Promise<LeadDocFormat | null> {
  try {
    return leadDocFormat(new Uint8Array(await file.slice(0, LEAD_DOC_MAGIC_BYTES).arrayBuffer()));
  } catch {
    return null;
  }
}

/**
 * Выбранные файлы одного документа (прототип v211 ldDocErr): один PDF или до 5 фото, каждый до 20 МБ;
 * вид — по содержимому, а не по имени. Ответ — ошибка под полем или вид каждого файла.
 */
export async function leadDocFilesCheck(
  files: readonly File[],
): Promise<{ problem: UiTextKey } | { problem: null; formats: LeadDocFormat[] }> {
  const formats = await Promise.all(files.map(fileFormat));
  const problem = leadDocsProblem(files.map((f, i) => ({ size: f.size, format: formats[i]! })));
  return problem ? { problem } : { problem: null, formats: formats as LeadDocFormat[] };
}

export type LeadDocResult =
  | { ok: true; draft: string; read: LeadDocsRead }
  | { ok: false; error: ApiErrorLike; draft: string | null };

/**
 * Загрузить и прочитать файл документа: начать загрузку (черновик — прежний или новый), положить PDF
 * или фото в хранилище, прочитать. `part` — номер файла в выборе (1 заменяет прежние файлы документа).
 * Ответ чтения — итог по всем документам черновика.
 */
export async function uploadLeadDoc(
  draft: string | null,
  kind: LeadDocKind,
  file: File,
  format: LeadDocFormat = 'pdf',
  part = 1,
): Promise<LeadDocResult> {
  const started = await callApi(() =>
    api.api.leads.uploads.$post({
      json: { draft, kind, name: file.name, size: file.size, format, part },
    }),
  );
  if (!started.ok) return { ok: false, error: started.error, draft };
  const ticket = LeadUploadTicket.parse(started.data);
  try {
    const put = await fetch(ticket.upload.url, {
      method: ticket.upload.method,
      headers: ticket.upload.headers,
      body: file,
    });
    if (!put.ok) return { ok: false, error: { code: 'network', message: '' }, draft: ticket.draft };
  } catch {
    return { ok: false, error: { code: 'network', message: '' }, draft: ticket.draft };
  }
  const read = await callApi(() =>
    api.api.leads.uploads[':id'].read.$post({
      param: { id: ticket.id },
      json: { draft: ticket.draft },
    }),
  );
  if (!read.ok) return { ok: false, error: read.error, draft: ticket.draft };
  return { ok: true, draft: ticket.draft, read: LeadDocsRead.parse(read.data) };
}

/**
 * Ошибка документа под полем: «Только PDF или фото…», «Файл больше 20 МБ», «Приложите один PDF или до 5
 * фото»; пределы — текст сервера.
 */
export function leadDocErrorKey(error: ApiErrorLike): UiTextKey | null {
  if (error.code === 'lead_doc_pdf') return 'land.e.pdf';
  if (error.code === 'lead_doc_big') return 'land.e.big';
  if (error.code === 'lead_doc_mix') return 'land.e.mix';
  return null;
}

/**
 * Поля вписываются вручную (прототип v211 ldManual): среди документов есть фото или разбор PDF ничего
 * не нашёл. Тогда под полями документов предупреждение, руководитель и адрес обязательны.
 */
export function leadDocsManual(
  docs: Partial<Record<LeadDocKind, { photo: boolean }>>,
  found: LeadDocsFound | '',
): boolean {
  return Object.values(docs).some((d) => d?.photo) || found === 'none';
}

/**
 * Строка под документами: «Читаем документы…» или что нашёл разбор (прототип ldFoundSync). «Ничего не
 * нашли» с v211 не показывается: вместо неё — предупреждение о ручном вводе (`leadDocsManual`).
 */
export function foundNote(
  busy: boolean,
  found: LeadDocsFound | '',
): { key: UiTextKey; tone: 'info' | 'warn' | 'ok'; icon: 'hourglass' | 'check' | 'alert' } | null {
  if (busy) return { key: 'land.f.docs.reading', tone: 'info', icon: 'hourglass' };
  if (!found || found === 'none') return null;
  if (found === 'found') return { key: 'land.f.docs.found', tone: 'info', icon: 'check' };
  return { key: `land.f.docs.${found}` as UiTextKey, tone: 'warn', icon: 'alert' };
}
