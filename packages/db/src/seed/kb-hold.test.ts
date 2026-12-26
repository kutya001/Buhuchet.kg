import { describe, expect, it } from 'vitest';
import { readSpecJson } from '../spec-data';
import { ARTICLE_HOLDS, holdArticle, holdSection, STEP_HOLDS, UI_HOLDS } from './kb-hold';

const refDB = await readSpecJson<{
  kbArticles: { id: string; html: string }[];
  kbSteps: { id: string }[];
  kbShows: { id: string }[];
  kbUi: Record<string, Record<string, unknown>>;
}>('data/refDB.json');

describe('Инструкция не обещает того, что выйдет второй сборкой версии 223', () => {
  it('каждый придержанный кусок есть в копии прототипа', () => {
    for (const [id, holds] of Object.entries(ARTICLE_HOLDS)) {
      const html = refDB.kbArticles.find((a) => a.id === id)!.html;
      for (const h of holds) expect(html.includes(h.from), `${id}: ${h.from}`).toBe(true);
    }
    for (const s of STEP_HOLDS) {
      expect(refDB.kbSteps.some((x) => x.id === s)).toBe(true);
      expect(refDB.kbShows.some((x) => x.id === `sh-${s}`)).toBe(true);
    }
    for (const [part, names] of Object.entries(UI_HOLDS))
      for (const n of names) expect(refDB.kbUi[part], `${part}: ${n}`).toHaveProperty([n]);
  });

  it('в статьях, уроках и подсказках о заместителе, перерегистрации и списках ни слова', () => {
    const rest = JSON.stringify(
      ['kbArticles', 'kbSteps', 'kbShows', 'kbUi'].map((k) =>
        holdSection(k, refDB[k as keyof typeof refDB]),
      ),
    );
    for (const word of [
      /заместител/i,
      /замеща/i,
      /перерегистр/i,
      /Сведения по месяцам/,
      /см\. 7\.1[567]/,
    ])
      expect(rest.match(new RegExp(`.{0,60}${word.source}`, word.flags))?.[0]).toBeUndefined();
  });

  it('разметка статей цела: списки закрыты, пустых списков нет', () => {
    for (const a of refDB.kbArticles) {
      const html = holdArticle(a.id, a.html);
      for (const tag of ['ul', 'ol', 'li', 'p', 'h4', 'h5'])
        expect(html.split(`<${tag}>`).length, `${a.id} ${tag}`).toBe(
          html.split(`</${tag}>`).length,
        );
      expect(html).not.toMatch(/<[uo]l>\s*<\/[uo]l>/);
    }
  });
});
