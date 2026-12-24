'use client';

import {
  parseVideoGuideJson,
  parseVideoVtt,
  pluralForm,
  VIDEO_CHAPTER_TEXT_MAX,
  VIDEO_CHAPTER_TITLE_MAX,
  VIDEO_CHAPTERS_MAX,
  VIDEO_CUES_MAX,
  VIDEO_GUIDE_FILE_MAX_BYTES,
  VIDEO_STEP_MAX,
  VIDEO_STEPS_MAX,
  videoChapterProblem,
  videoChapterStart,
  videoCueProblem,
  videoSeconds,
  videoTime,
  videoVtt,
  type VideoChapterDraft,
  type VideoChapterProblem,
  type VideoVttProblem,
} from '@buhuchet/domain';
import type { AdminKbMeta, VideoAdminCard, VideoAdminItem } from '@buhuchet/shared';
import {
  buttonClass,
  EmptyState,
  Field,
  Icon,
  iconButtonClass,
  inputClass,
  Modal,
  MONO_CLASS,
  Note,
  RecordChangedNotice,
  Segments,
  Tag,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api, callApi } from '../api-client';
import type { PlayerControl } from '../kb/video/player';
import { PlayerHost } from '../kb/video/video-player';
import { settled } from '../l10n/fail-text';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { kbAdminMetaQuery } from './kbadm-data';
import { adminVideoCardQuery, refreshAdminVideos } from './kbadm-video';

/** «7 разделов, субтитры: 24 фразы» или «Нет» (прототип v216 `vidGuideTxt`). */
export function guideSummary(t: Translate, v: Pick<VideoAdminItem, 'chapters' | 'cues'>): string {
  const parts = [
    v.chapters ? t(`video.chapters.${pluralForm(v.chapters)}`, { n: v.chapters }) : '',
    v.cues ? t(`video.guide.cues.${pluralForm(v.cues)}`, { n: v.cues }) : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : t('video.guide.none');
}

/** Раздел в форме: время и шаги — текстом, `kept` — точная секунда, пока время не меняли. */
interface Row {
  key: number;
  kept: number | null;
  start: string;
  title: string;
  text: string;
  steps: string;
  /** Шаги уроков, которые объясняет раздел: кнопка «Видео» у них открывает видео с начала раздела. */
  stepIds: readonly string[];
}

type Tab = 'ch' | 'tx';

function vttError(t: Translate, p: VideoVttProblem): string {
  if (p.code === 'cues_many') return t('video.guide.e.cues_many', { max: VIDEO_CUES_MAX });
  if (p.code === 'vtt_empty') return t('video.guide.e.vtt_empty');
  return t(`video.guide.e.${p.code}`, { line: p.line });
}

const chapterError = (t: Translate, p: VideoChapterProblem, duration: number | null) =>
  t(`video.guide.e.${p.code}`, { max: VIDEO_CHAPTERS_MAX, dur: videoTime(duration) });

/**
 * Окно «Разделы и субтитры» (прототип v216 `vidGuideDlg`): слева плеер и загрузка файла съёмочной
 * группы, справа — разделы (время, «Сейчас», название, пояснение, шаги) или субтитры текстом WebVTT.
 */
export function VideoGuideDialog({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const card = useQuery(adminVideoCardQuery(id)).data;
  // Открытая форма — от той записи, с которой началась: перечитывание списка её не сбрасывает.
  const [base, setBase] = useState<{ card: VideoAdminCard; n: number } | null>(null);
  if (card && !base) setBase({ card, n: 0 });
  if (!base) return null;
  return (
    <GuideForm
      key={base.n}
      card={base.card}
      open={open}
      onClose={onClose}
      onReload={(fresh) => setBase({ card: fresh, n: base.n + 1 })}
    />
  );
}

function GuideForm({
  card,
  open,
  onClose,
  onReload,
}: {
  card: VideoAdminCard;
  open: boolean;
  onClose: () => void;
  onReload: (fresh: VideoAdminCard) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const uid = useId();
  const { video: v } = card;
  // Видео для контрагентов шагов уроков не объясняет (прототип v220): выбора нет, отмеченное не трогаем.
  const meta = useQuery({ ...kbAdminMetaQuery, enabled: v.audience !== 'client' }).data;
  const lessons = v.audience === 'client' ? null : (meta ?? null);
  const keys = useRef(0);
  const rowOf = (c: VideoChapterDraft): Row => ({
    key: keys.current++,
    kept: c.start,
    start: c.start === null ? '' : videoTime(c.start),
    title: c.title,
    text: c.text,
    steps: c.steps.join('\n'),
    stepIds: c.stepIds ?? [],
  });
  // У ссылки YouTube длительность бывает известна только от плеера.
  const [duration, setDuration] = useState(v.duration);
  const [tab, setTab] = useState<Tab>('ch');
  const [rows, setRows] = useState<Row[]>(() =>
    card.guide.chapters.map((c, key) => ({
      key: -1 - key,
      kept: c.start,
      start: videoTime(c.start),
      title: c.title,
      text: c.text,
      steps: c.steps.join('\n'),
      stepIds: c.stepIds ?? [],
    })),
  );
  const [vtt, setVtt] = useState(() => videoVtt(card.guide.cues));
  const [description, setDescription] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [error, setError] = useState<VideoChapterProblem | null>(null);
  const [vttProblem, setVttProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const player = useRef<PlayerControl | null>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Куда поставить фокус после перерисовки: новый раздел или поле с ошибкой. */
  const [focus, setFocus] = useState<{ index: number; field: VideoChapterProblem['field'] } | null>(
    null,
  );
  useEffect(() => {
    if (!focus) return;
    const el = list.current?.querySelector<HTMLElement>(
      `[data-guide-row="${focus.index}"] [data-guide-field="${focus.field}"]`,
    );
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [focus]);

  const now = () => Math.round((player.current?.time() ?? 0) * 10) / 10;
  const change = (index: number, patch: Partial<Row>) => {
    setDirty(true);
    setRows((list) => list.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };
  const add = () => {
    const last = rows[rows.length - 1];
    const from = last ? (videoSeconds(last.start) ?? 0) : 0;
    const at = now();
    const start = !last
      ? 0
      : at > from
        ? at
        : Math.min(from + 10, Math.max(from, (duration ?? from + 11) - 1));
    setDirty(true);
    setError(null);
    setRows([...rows, rowOf({ start, title: '', text: '', steps: [] })]);
    setFocus({ index: rows.length, field: 'title' });
  };

  const load = async (file: File) => {
    const say = (text: string, bad = false) => setNote({ text, bad });
    if (file.size > VIDEO_GUIDE_FILE_MAX_BYTES) return say(t('video.guide.e.file_big'), true);
    const raw = await file.text();
    setError(null);
    setVttProblem(null);
    if (/\.json$/i.test(file.name)) {
      const [known, failure] = await settled(client.ensureQueryData(kbAdminMetaQuery));
      if (!known) return say(failText(failure), true);
      const r = parseVideoGuideJson(raw, new Set(known.steps.map((s) => s.id)));
      if ('problem' in r) return say(t(`video.guide.e.${r.problem}`), true);
      setRows(r.chapters.map(rowOf));
      if (r.cues.length) setVtt(videoVtt(r.cues));
      if (r.description) setDescription(r.description);
      setTab('ch');
      say(
        t('video.guide.read_json', {
          ch: r.chapters.length,
          cues: r.cues.length,
          desc: r.description ? t('video.guide.read_desc') : '',
        }),
      );
    } else {
      const r = parseVideoVtt(raw);
      if ('problem' in r) return say(vttError(t, r.problem), true);
      setVtt(videoVtt(r.cues));
      setTab('tx');
      say(t('video.guide.read_vtt', { cues: r.cues.length }));
    }
    setDirty(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const drafts: VideoChapterDraft[] = rows.map((r) => ({
      start: videoChapterStart(r.start, r.kept),
      title: r.title.trim(),
      text: r.text.trim(),
      steps: r.steps
        .split('\n')
        .map((s) => s.trim().slice(0, VIDEO_STEP_MAX))
        .filter(Boolean)
        .slice(0, VIDEO_STEPS_MAX),
      ...(r.stepIds.length ? { stepIds: [...r.stepIds] } : {}),
    }));
    const problem = videoChapterProblem(drafts, duration);
    setError(problem);
    if (problem) {
      setTab('ch');
      return setFocus({ index: problem.index, field: problem.field });
    }
    const read = parseVideoVtt(vtt);
    const cues = 'cues' in read ? read.cues : [];
    const late = videoCueProblem(cues, duration);
    const wrong =
      'problem' in read
        ? vttError(t, read.problem)
        : late
          ? t('video.guide.e.cue_late', {
              dur: videoTime(duration),
              at: videoTime(cues[late.index]?.start),
            })
          : null;
    setVttProblem(wrong);
    if (wrong) return setTab('tx');
    const chapters = drafts.flatMap((c) => (c.start === null ? [] : [{ ...c, start: c.start }]));
    setSaving(true);
    const res = await callApi(() =>
      api.api.admin.videos[':id'].guide.$put({
        param: { id: v.id },
        json: { version: v.version, chapters, cues, ...(description ? { description } : {}) },
      }),
    );
    setSaving(false);
    if (!res.ok) {
      if (res.error.code === 'record_changed') return setChanged(true);
      return toast(errorText(res.error), { bad: true, icon: 'alert' });
    }
    refreshAdminVideos(client);
    onClose();
    toast(t(chapters.length || cues.length ? 'video.guide.saved' : 'video.guide.cleared'), {
      icon: 'film',
    });
  };

  const reload = async () => {
    setReloading(true);
    const [fresh, failure] = await settled(client.fetchQuery(adminVideoCardQuery(v.id)));
    setReloading(false);
    if (!fresh) return toast(failText(failure), { bad: true });
    onReload(fresh);
  };

  const formId = `${uid}-form`;
  const used = new Set(rows.flatMap((r) => r.stepIds));
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      noMax
      title={t('video.guide.title')}
      sub={`${v.title}${duration ? ` · ${videoTime(duration)}` : ''}`}
      dirty={dirty}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('video.form.cancel')}
          </button>
          <div className="flex-1" />
          <button
            type="submit"
            form={formId}
            className={buttonClass('cta')}
            disabled={saving || changed}
          >
            {t('video.form.save')}
          </button>
        </>
      }
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => void reload()}
          reloading={reloading}
        />
      ) : null}
      <form
        id={formId}
        className="vga"
        noValidate
        onSubmit={(e) => void save(e)}
        data-video-guide=""
      >
        <div className="vga-l">
          {card.play ? (
            <PlayerHost
              video={v}
              play={card.play}
              track={null}
              view={null}
              auto={false}
              control={player}
              onDuration={setDuration}
            />
          ) : null}
          <label className={`${buttonClass()} cursor-pointer`}>
            <Icon name="upload" size="sm" />
            {t('video.guide.upload')}
            <input
              type="file"
              accept=".json,.vtt,.srt"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void load(file);
              }}
            />
          </label>
          <span className="text-[12px] leading-[1.4] text-muted">
            {t('video.guide.upload_hint')}
          </span>
          {note ? (
            <Note
              tone={note.bad ? 'bad' : undefined}
              alert={note.bad}
              icon={note.bad ? 'alert' : 'ok'}
            >
              {note.text}
            </Note>
          ) : null}
        </div>
        <div className="vga-m" ref={list}>
          <Segments
            label={t('video.guide.edit')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'ch', label: t('video.guide.tab_ch', { n: rows.length }) },
              { value: 'tx', label: t('video.guide.tab_tx') },
            ]}
          />
          {tab === 'ch' ? (
            <>
              {rows.length ? (
                rows.map((r, i) => (
                  <ChapterRow
                    key={r.key}
                    row={r}
                    index={i}
                    error={error?.index === i ? chapterError(t, error, duration) : null}
                    lessons={lessons}
                    used={used}
                    onChange={(patch) => change(i, patch)}
                    onNow={() => {
                      const at = now();
                      change(i, { kept: at, start: videoTime(at) });
                    }}
                    onDelete={() => {
                      setDirty(true);
                      setError(null);
                      setRows(rows.filter((_, k) => k !== i));
                    }}
                  />
                ))
              ) : (
                <div className="w-full">
                  <EmptyState
                    icon="list"
                    title={t('video.guide.empty')}
                    text={t('video.guide.empty_text')}
                  />
                </div>
              )}
              {error && error.index >= rows.length ? (
                <Note tone="bad" alert>
                  {chapterError(t, error, duration)}
                </Note>
              ) : null}
              <button type="button" className={buttonClass()} onClick={add}>
                <Icon name="plus" size="sm" />
                {t('video.guide.add')}
              </button>
            </>
          ) : (
            <div className="w-full">
              <Field
                id={`${uid}-vtt`}
                label={t('video.guide.vtt')}
                full
                hint={t('video.guide.vtt_hint')}
                error={vttProblem ?? undefined}
              >
                {(c) => (
                  <textarea
                    {...c}
                    spellCheck={false}
                    rows={16}
                    value={vtt}
                    placeholder={`00:00:00.000 --> 00:00:03.500\n${t('video.guide.vtt_ph')}`}
                    onChange={(e) => {
                      setDirty(true);
                      setVtt(e.target.value);
                      setVttProblem(null);
                    }}
                    className={`${inputClass({ multiline: true })} ${MONO_CLASS}`}
                  />
                )}
              </Field>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

function ChapterRow({
  row,
  index,
  error,
  lessons,
  used,
  onChange,
  onNow,
  onDelete,
}: {
  row: Row;
  index: number;
  error: string | null;
  /** Шаги уроков для выбора; null — выбора нет (видео для контрагентов). */
  lessons: AdminKbMeta | null;
  /** Шаги, уже отмеченные у разделов этого видео. */
  used: ReadonlySet<string>;
  onChange: (patch: Partial<Row>) => void;
  onNow: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const n = index + 1;
  const errorId = useId();
  const described = error ? errorId : undefined;
  return (
    <div className={`vga-r${error ? ' bad' : ''}`} data-guide-row={index}>
      <div className="vga-t">
        <input
          data-guide-field="start"
          className={inputClass()}
          value={row.start}
          placeholder="1:25"
          aria-label={t('video.guide.f.start', { n })}
          aria-describedby={described}
          onChange={(e) => onChange({ start: e.target.value })}
        />
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          title={t('video.guide.now_title')}
          onClick={onNow}
        >
          <Icon name="clock" size="sm" />
          {t('video.guide.now')}
        </button>
      </div>
      <div className="vga-f">
        <input
          data-guide-field="title"
          className={inputClass()}
          value={row.title}
          maxLength={VIDEO_CHAPTER_TITLE_MAX}
          placeholder={t('video.guide.f.title_ph')}
          aria-label={t('video.guide.f.title', { n })}
          aria-describedby={described}
          onChange={(e) => onChange({ title: e.target.value })}
        />
        <textarea
          data-guide-field="text"
          className={inputClass({ multiline: true })}
          rows={2}
          value={row.text}
          maxLength={VIDEO_CHAPTER_TEXT_MAX}
          placeholder={t('video.guide.f.text_ph')}
          aria-label={t('video.guide.f.text', { n })}
          aria-describedby={described}
          onChange={(e) => onChange({ text: e.target.value })}
        />
        <textarea
          className={inputClass({ multiline: true })}
          rows={2}
          value={row.steps}
          placeholder={t('video.guide.f.steps_ph')}
          aria-label={t('video.guide.f.steps', { n })}
          onChange={(e) => onChange({ steps: e.target.value })}
        />
        {lessons ? (
          <ChapterLessons
            n={n}
            stepIds={row.stepIds}
            lessons={lessons}
            used={used}
            onChange={(stepIds) => onChange({ stepIds })}
          />
        ) : null}
        {error ? (
          <div id={errorId} role="alert" className="err">
            {error}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={t('video.guide.del', { n })}
        title={t('video.guide.del', { n })}
        onClick={onDelete}
      >
        <Icon name="trash" />
      </button>
    </div>
  );
}

/**
 * Шаги уроков раздела (прототип v220 `stepsHtml`): отмеченные — метками с «×», «Шаг урока…» — действующие
 * шаги по модулям программ, которых ещё нет у разделов этого видео.
 */
function ChapterLessons({
  n,
  stepIds,
  lessons,
  used,
  onChange,
}: {
  n: number;
  stepIds: readonly string[];
  lessons: AdminKbMeta;
  used: ReadonlySet<string>;
  onChange: (stepIds: readonly string[]) => void;
}) {
  const t = useT();
  const titleOf = (id: string) => lessons.steps.find((s) => s.id === id)?.t ?? id;
  return (
    <div className="vga-s" data-guide-lessons="">
      {stepIds.map((id) => (
        <Tag key={id}>
          {titleOf(id)}
          <button
            type="button"
            aria-label={t('video.guide.step_drop', { title: titleOf(id) })}
            onClick={() => onChange(stepIds.filter((x) => x !== id))}
          >
            <Icon name="x" size="sm" />
          </button>
        </Tag>
      ))}
      <select
        className={`${inputClass()} cursor-pointer`}
        aria-label={t('video.guide.step_add', { n })}
        value=""
        onChange={(e) => {
          if (e.target.value) onChange([...stepIds, e.target.value]);
        }}
      >
        <option value="">{t('video.guide.step_pick')}</option>
        {lessons.groups.map((g) => {
          const free = lessons.steps.filter((s) => s.g === g.id && s.active && !used.has(s.id));
          return free.length ? (
            <optgroup key={g.id} label={g.t}>
              {free.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.t}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </select>
    </div>
  );
}
