import { describe, expect, it } from 'vitest';
import {
  parseVideoGuideJson,
  parseVideoVtt,
  VIDEO_CHAPTERS_MAX,
  VIDEO_CUES_MAX,
  videoAt,
  videoChapterProblem,
  videoChapterSteps,
  videoChapterStart,
  videoCueProblem,
  videoSeconds,
  videoVtt,
} from './video-guide';

describe('Просмотр видео с тайм-кодами (прототип v216)', () => {
  it('какой раздел и какая фраза идёт: раздел — до следующего, между фразами — пауза', () => {
    const chapters = [{ start: 0 }, { start: 10 }, { start: 20.5 }];
    expect(videoAt(chapters, 0)).toBe(0);
    expect(videoAt(chapters, 9.9)).toBe(0);
    // Перемотка к началу раздела: плеер может встать на сотые раньше — это уже он.
    expect(videoAt(chapters, 9.96)).toBe(1);
    expect(videoAt(chapters, 500)).toBe(2);
    expect(videoAt([], 5)).toBe(-1);
    const cues = [
      { start: 1, end: 3 },
      { start: 5, end: 7 },
    ];
    expect(videoAt(cues, 0.5, true)).toBe(-1);
    expect(videoAt(cues, 2, true)).toBe(0);
    expect(videoAt(cues, 4, true)).toBe(-1);
    expect(videoAt(cues, 4)).toBe(0);
  });

  it('время: «1:25», «1:02:05», с долями; неверное — null', () => {
    expect(videoSeconds('1:25')).toBe(85);
    expect(videoSeconds(' 1:02:05 ')).toBe(3725);
    expect(videoSeconds('00:00:05,250')).toBe(5.25);
    for (const bad of ['', '85', '1:60', '1:61:00', 'abc', '-1:00']) {
      expect(videoSeconds(bad), bad).toBeNull();
    }
  });

  it('поле времени раздела: секунды числом, прежняя точная секунда, пока текст не меняли', () => {
    expect(videoChapterStart('85', null)).toBe(85);
    expect(videoChapterStart('1:25', 85.4)).toBe(85.4);
    expect(videoChapterStart('1:26', 85.4)).toBe(86);
    expect(videoChapterStart('ой', 85.4)).toBeNull();
  });

  it('WebVTT и SRT читаются: заголовок, номера и оформление пропускаются, строки склеиваются', () => {
    const cues = [
      { start: 0, end: 3.5, text: 'Здравствуйте, коллеги' },
      { start: 3725, end: 3727, text: 'Конец & всё' },
    ];
    const vtt =
      '\uFEFFWEBVTT\r\n\r\nNOTE x\r\n\r\n1\r\n00:00.000 --> 00:03.500 align:start\r\n<b>Здравствуйте,</b>\r\nколлеги\r\n\r\n01:02:05.000 --> 01:02:07.000\r\nКонец &amp; всё\r\n';
    expect(parseVideoVtt(vtt)).toEqual({ cues });
    expect(parseVideoVtt('1\n00:00:00,000 --> 00:00:03,500\nПривет')).toEqual({
      cues: [{ start: 0, end: 3.5, text: 'Привет' }],
    });
    // Одинокий «<» — текст, а не оформление; разметка остаётся текстом и никуда не вставляется как HTML.
    expect(parseVideoVtt('00:00.000 --> 00:03.000\nЕсли 5 < 7 и <i>да</i> &lt;b&gt;')).toEqual({
      cues: [{ start: 0, end: 3, text: 'Если 5 < 7 и да <b>' }],
    });
    // Текст из Админки туда и обратно — без потерь.
    expect(parseVideoVtt(videoVtt(cues))).toEqual({ cues });
    expect(videoVtt([])).toBe('');
    expect(parseVideoVtt('  \n')).toEqual({ cues: [] });
  });

  it('ошибка субтитров называет строку', () => {
    const at = (text: string) => parseVideoVtt(`WEBVTT\n\n${text}`);
    expect(at('ой --> 00:03.000\nа')).toEqual({ problem: { code: 'vtt_time', line: 3 } });
    expect(at('00:05.000 --> 00:03.000\nа')).toEqual({ problem: { code: 'vtt_end', line: 3 } });
    expect(at('00:05.000 --> 00:06.000\nа\n\n00:01.000 --> 00:02.000\nб')).toEqual({
      problem: { code: 'vtt_order', line: 6 },
    });
    expect(at('просто текст')).toEqual({ problem: { code: 'vtt_empty' } });
    const many = Array.from({ length: VIDEO_CUES_MAX + 1 }, (_, i) => ({
      start: i,
      end: i + 1,
      text: 'а',
    }));
    expect(parseVideoVtt(videoVtt(many))).toEqual({ problem: { code: 'cues_many' } });
  });

  it('JSON съёмочной группы: лишнее обрезается, неверные фразы пропускаются, время проверяется потом', () => {
    const file = {
      desc: ' О видео ',
      chapters: [
        {
          start: 0,
          title: 'А'.repeat(200),
          text: 'т',
          steps: ['один', '', 5],
          stepIds: ['k1', 'нет такого', 5, 'k1'],
        },
        { start: 'ой', title: 'Б', text: 'т', stepIds: ['k1', 'k2'] },
        { start: 9, title: 'В', text: 'т', stepIds: 'k2' },
      ],
      cues: [
        { start: 5, end: 6, text: 'вторая' },
        { start: 1, end: 2, text: 'первая' },
        { start: 3, end: 3, text: 'пустая' },
        null,
      ],
    };
    const steps = new Set(['k1', 'k2']);
    const r = parseVideoGuideJson(JSON.stringify(file), steps);
    if ('problem' in r) throw new Error(r.problem);
    expect(r.description).toBe('О видео');
    expect(r.chapters[0]).toMatchObject({ start: 0, steps: ['один', '5'] });
    expect(r.chapters[0]!.title).toHaveLength(80);
    // Шаг урока — у одного раздела видео: неизвестные коды и повторы отбрасываются (прототип v220).
    expect(r.chapters[0]!.stepIds).toEqual(['k1']);
    expect(r.chapters[1]).toEqual({
      start: null,
      title: 'Б',
      text: 'т',
      steps: [],
      stepIds: ['k2'],
    });
    expect(r.chapters[2]).toEqual({ start: 9, title: 'В', text: 'т', steps: [] });
    expect(r.cues.map((c) => c.text)).toEqual(['первая', 'вторая']);
    expect(parseVideoGuideJson('{', steps)).toEqual({ problem: 'json_bad' });
    expect(parseVideoGuideJson('null', steps)).toEqual({ problem: 'json_chapters' });
    expect(parseVideoGuideJson('{"chapters":1}', steps)).toEqual({ problem: 'json_chapters' });
  });

  it('шаги уроков у разделов: неизвестные и повторы убираются, пустой список не хранится', () => {
    const c = (start: number, stepIds?: string[]) => ({ start, ...(stepIds ? { stepIds } : {}) });
    expect(
      videoChapterSteps(
        [c(0, ['a', 'x', 'a']), c(5, ['a', 'b']), c(9, ['x']), c(12)],
        new Set('ab'),
      ),
    ).toEqual([c(0, ['a']), c(5, ['b']), c(9), c(12)]);
  });

  it('проверка разделов: первая ошибка, её раздел и поле', () => {
    const c = (start: number | null, title = 'Т', text = 'П') => ({
      start,
      title,
      text,
      steps: [],
    });
    expect(videoChapterProblem([], 100)).toBeNull();
    expect(videoChapterProblem([c(0), c(50)], 100)).toBeNull();
    // Длительность неизвестна (YouTube до первого запуска) — конец видео не проверяется.
    expect(videoChapterProblem([c(0), c(5000)], null)).toBeNull();
    const code = (list: ReturnType<typeof c>[]) => {
      const p = videoChapterProblem(list, 100);
      return p && `${p.index}:${p.field}:${p.code}`;
    };
    expect(code([c(null)])).toBe('0:start:chapter_time');
    expect(code([c(3)])).toBe('0:start:chapter_first');
    expect(code([c(0), c(0)])).toBe('1:start:chapter_order');
    expect(code([c(0), c(100)])).toBe('1:start:chapter_late');
    expect(code([c(0, ' ')])).toBe('0:title:chapter_title');
    expect(code([c(0, 'Т', '')])).toBe('0:text:chapter_text');
    expect(code(Array.from({ length: VIDEO_CHAPTERS_MAX + 1 }, (_, i) => c(i)))).toBe(
      `${VIDEO_CHAPTERS_MAX}:start:chapters_many`,
    );
  });

  it('проверка фраз: по порядку, конец позже начала, не за концом видео', () => {
    const q = (start: number, end: number) => ({ start, end, text: 'а' });
    expect(videoCueProblem([q(0, 2), q(1, 3)], 10)).toBeNull();
    expect(videoCueProblem([q(2, 2)], 10)).toMatchObject({ index: 0, code: 'cue_time' });
    expect(videoCueProblem([q(2, 3), q(1, 2)], 10)).toMatchObject({ index: 1, code: 'cue_time' });
    expect(videoCueProblem([q(10, 11)], 10)).toMatchObject({ code: 'cue_late' });
    expect(videoCueProblem([q(10, 11)], null)).toBeNull();
  });
});
