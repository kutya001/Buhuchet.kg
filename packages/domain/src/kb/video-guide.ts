import { VIDEO_DESC_MAX, videoTime } from './video';

/*
 * Просмотр видео с тайм-кодами (решение заказчика 23.12.2026; прототип v216 modules/video-guide.js и
 * admin/video-guide-admin.js): разделы с пояснениями и шагами, субтитры, какой раздел и какая фраза идёт
 * на секунде видео, чтение файлов WebVTT, SRT и JSON съёмочной группы, проверка перед сохранением.
 */

/** Раздел видео: длится до начала следующего. */
export interface VideoChapter {
  start: number;
  title: string;
  text: string;
  steps: string[];
  /**
   * Шаги уроков «Базы знаний», которые объясняет раздел (прототип v220): кнопка «Видео» у такого шага
   * открывает видео с начала раздела. Один шаг — у одного раздела видео; нет поля — шагов нет.
   */
  stepIds?: string[];
}

/** Фраза субтитров. */
export interface VideoCue {
  start: number;
  end: number;
  text: string;
}

export interface VideoGuide {
  chapters: VideoChapter[];
  cues: VideoCue[];
}

/** Пределы прототипа (`VG_MAX`). */
export const VIDEO_CHAPTERS_MAX = 60;
export const VIDEO_CUES_MAX = 3000;
export const VIDEO_CHAPTER_TITLE_MAX = 80;
export const VIDEO_CHAPTER_TEXT_MAX = 800;
export const VIDEO_STEPS_MAX = 12;
export const VIDEO_STEP_MAX = 200;
export const VIDEO_CUE_TEXT_MAX = 300;
/** Шагов уроков у одного раздела — не больше (защита от мусора в файле; шагов программы меньше). */
export const VIDEO_STEP_IDS_MAX = 200;
/** Файл разделов и субтитров (.json, .vtt, .srt) — до 2 МБ. */
export const VIDEO_GUIDE_FILE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Номер раздела или фразы, которая идёт на секунде `t` (прототип `vidAt`); −1 — ещё не началось, а при
 * `gaps` — и в паузе между фразами.
 */
export function videoAt(
  list: readonly { start: number; end?: number }[],
  t: number,
  gaps = false,
): number {
  let i = -1;
  for (let k = 0; k < list.length && list[k]!.start <= t + 0.05; k++) i = k;
  const end = i >= 0 ? list[i]!.end : undefined;
  return gaps && end !== undefined && t > end ? -1 : i;
}

/** «1:25», «1:02:05», «00:00:05.000» → секунды (прототип `vidSec`); иначе null. */
export function videoSeconds(text: string): number | null {
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(text);
  if (!m || Number(m[3]) >= 60 || (m[1] && Number(m[2]) >= 60)) return null;
  const whole = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return whole + (m[4] ? Number(`0.${m[4]}`) : 0);
}

/** Время WebVTT «00:01:05.500» (прототип `vidStamp`). */
function stamp(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))}.${p(ms % 1000, 3)}`;
}

/** Субтитры текстом WebVTT — для поля в Админке. */
export function videoVtt(cues: readonly VideoCue[]): string {
  if (!cues.length) return '';
  return `WEBVTT\n\n${cues.map((c) => `${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}`).join('\n\n')}\n`;
}

/** Что не так с текстом субтитров: ключ словаря и подстановки. */
export type VideoVttProblem =
  | { code: 'vtt_time' | 'vtt_end' | 'vtt_order'; line: number }
  | { code: 'vtt_empty' }
  | { code: 'cues_many' };

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', amp: '&' };

/** Текст без оформления `<b>`, `<c.x>`; одинокий знак «<» остаётся текстом. */
function withoutTags(text: string): string {
  const [head = '', ...rest] = text.split('<');
  return rest.reduce((out, part) => {
    const end = part.indexOf('>');
    return out + (end < 0 ? `<${part}` : part.slice(end + 1));
  }, head);
}

/**
 * WebVTT или SRT → фразы (прототип `vidVttParse`): номера и заголовок пропускаются, оформление (`<b>`,
 * `<c.x>`) отбрасывается, строки одной фразы склеиваются. Пустой текст — субтитров нет.
 */
export function parseVideoVtt(raw: string): { cues: VideoCue[] } | { problem: VideoVttProblem } {
  const lines = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const cues: VideoCue[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.includes('-->')) continue;
    const line = i + 1;
    const [from = '', to = ''] = lines[i]!.split('-->');
    const start = videoSeconds(from);
    const end = videoSeconds(to.trim().split(/\s+/)[0] ?? '');
    if (start === null || end === null) return { problem: { code: 'vtt_time', line } };
    if (end <= start) return { problem: { code: 'vtt_end', line } };
    if (cues.length && start < cues[cues.length - 1]!.start) {
      return { problem: { code: 'vtt_order', line } };
    }
    const text: string[] = [];
    while (i + 1 < lines.length && lines[i + 1]!.trim() && !lines[i + 1]!.includes('-->')) {
      text.push(lines[++i]!.trim());
    }
    const phrase = withoutTags(text.join(' '))
      .replace(/&(nbsp|lt|gt|amp);/g, (_, name: string) => ENTITIES[name]!)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, VIDEO_CUE_TEXT_MAX);
    if (phrase) cues.push({ start, end, text: phrase });
  }
  if (!cues.length && raw.trim()) return { problem: { code: 'vtt_empty' } };
  if (cues.length > VIDEO_CUES_MAX) return { problem: { code: 'cues_many' } };
  return { cues };
}

/**
 * Шаги уроков у разделов видео (прототип v220 `vidJsonParse`): коды, которых нет среди шагов программы, и
 * повторы отбрасываются — шаг остаётся у первого раздела, где он отмечен; пустой список не хранится.
 */
export function videoChapterSteps<T extends { stepIds?: readonly unknown[] | undefined }>(
  chapters: readonly T[],
  known: ReadonlySet<string>,
): (Omit<T, 'stepIds'> & { stepIds?: string[] })[] {
  const seen = new Set<string>();
  return chapters.map(({ stepIds, ...chapter }) => {
    const ids = (stepIds ?? []).filter((id): id is string => {
      if (typeof id !== 'string' || seen.has(id) || !known.has(id)) return false;
      seen.add(id);
      return true;
    });
    return ids.length ? { ...chapter, stepIds: ids } : chapter;
  });
}

/** Раздел до проверки: времени может не быть. */
export type VideoChapterDraft = Omit<VideoChapter, 'start'> & { start: number | null };

/**
 * JSON съёмочной группы (прототип `vidJsonParse`): разделы, субтитры и описание; лишнее обрезается по
 * пределам, неверные фразы и неизвестные шаги уроков (`knownSteps`) пропускаются, время раздела
 * проверяется потом вместе с остальным.
 */
export function parseVideoGuideJson(
  raw: string,
  knownSteps: ReadonlySet<string>,
):
  | { chapters: VideoChapterDraft[]; cues: VideoCue[]; description: string }
  | { problem: 'json_bad' | 'json_chapters' } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { problem: 'json_bad' };
  }
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? (x as unknown[]) : []);
  const obj = (x: unknown) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const str = (x: unknown, max: number) =>
    (typeof x === 'string' || typeof x === 'number' ? String(x) : '').trim().slice(0, max);
  const num = (x: unknown) =>
    typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : null;
  const root = obj(data);
  if (!Array.isArray(root.chapters)) return { problem: 'json_chapters' };
  const drafts = list(root.chapters)
    .map(obj)
    .map((c) => ({
      start: num(c.start),
      title: str(c.title, VIDEO_CHAPTER_TITLE_MAX),
      text: str(c.text, VIDEO_CHAPTER_TEXT_MAX),
      steps: list(c.steps)
        .slice(0, VIDEO_STEPS_MAX)
        .map((s) => str(s, VIDEO_STEP_MAX))
        .filter(Boolean),
      stepIds: list(c.stepIds),
    }));
  const chapters = videoChapterSteps(drafts, knownSteps);
  const cues = list(root.cues)
    .slice(0, VIDEO_CUES_MAX)
    .map(obj)
    .flatMap((c) => {
      const start = num(c.start);
      const end = num(c.end);
      const text = str(c.text, VIDEO_CUE_TEXT_MAX);
      return start !== null && end !== null && end > start && text ? [{ start, end, text }] : [];
    })
    .sort((a, b) => a.start - b.start);
  return { chapters, cues, description: str(root.desc, VIDEO_DESC_MAX) };
}

/** Что не так с разделами: номер раздела, поле и ключ словаря `video.guide.e.<code>`. */
export interface VideoChapterProblem {
  index: number;
  field: 'start' | 'title' | 'text';
  code:
    | 'chapters_many'
    | 'chapter_time'
    | 'chapter_first'
    | 'chapter_order'
    | 'chapter_late'
    | 'chapter_title'
    | 'chapter_text';
}

/** Проверка разделов (прототип `vidChErr`): первая ошибка или null. */
export function videoChapterProblem(
  chapters: readonly VideoChapterDraft[],
  duration: number | null,
): VideoChapterProblem | null {
  if (chapters.length > VIDEO_CHAPTERS_MAX) {
    return { index: VIDEO_CHAPTERS_MAX, field: 'start', code: 'chapters_many' };
  }
  let before = -1;
  for (const [index, c] of chapters.entries()) {
    if (c.start === null) return { index, field: 'start', code: 'chapter_time' };
    if (index === 0 && c.start > 0) return { index, field: 'start', code: 'chapter_first' };
    if (index > 0 && c.start <= before) return { index, field: 'start', code: 'chapter_order' };
    if (duration && c.start >= duration) return { index, field: 'start', code: 'chapter_late' };
    if (!c.title.trim()) return { index, field: 'title', code: 'chapter_title' };
    if (!c.text.trim()) return { index, field: 'text', code: 'chapter_text' };
    before = c.start;
  }
  return null;
}

/** Проверка фраз на сервере: по порядку, конец позже начала, не за концом видео. */
export function videoCueProblem(
  cues: readonly VideoCue[],
  duration: number | null,
): { index: number; code: 'cues_many' | 'cue_time' | 'cue_late' } | null {
  if (cues.length > VIDEO_CUES_MAX) return { index: VIDEO_CUES_MAX, code: 'cues_many' };
  for (const [index, c] of cues.entries()) {
    if (c.end <= c.start || (index > 0 && c.start < cues[index - 1]!.start)) {
      return { index, code: 'cue_time' };
    }
    if (duration && c.start >= duration) return { index, code: 'cue_late' };
  }
  return null;
}

/**
 * Время раздела из поля формы (прототип `clean`): «1:25», просто секунды «85»; поле не меняли — прежняя
 * точная секунда с долями (`kept`), а не округлённая до показанной.
 */
export function videoChapterStart(text: string, kept: number | null): number | null {
  const s = text.trim();
  if (/^\d{1,5}$/.test(s)) return Number(s);
  const parsed = videoSeconds(s);
  if (parsed === null) return null;
  return kept !== null && videoTime(kept) === s ? kept : parsed;
}
