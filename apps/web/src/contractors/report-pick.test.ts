import { describe, expect, it } from 'vitest';
import { pickOverlay } from './report-pick';

describe('«Подбор отчётов»: свой выбор поверх свежих данных (аудит 06.12, Н-18)', () => {
  it('добавленные и снятые галочки ложатся на свежие назначения, основания — свои, если менялись', () => {
    const st = pickOverlay(
      { assigned: ['nds', 'soc', 'new'], bases: ['b1'] },
      { add: ['t1m'], remove: ['soc'], bases: ['b2'], forced: new Map([['soc', 'ОНР']]) },
    );
    expect([...st.sel].sort()).toEqual(['nds', 'new', 't1m']);
    expect(st.bases).toEqual(['b2']);
    expect([...st.forced]).toEqual([['soc', 'ОНР']]);
  });
  it('основания не менялись — свежие с сервера; снятие уже снятого другим — без ошибки', () => {
    const st = pickOverlay(
      { assigned: ['nds'], bases: ['b1'] },
      { add: [], remove: ['soc'], bases: null, forced: new Map([['x', 'y']]) },
    );
    expect([...st.sel]).toEqual(['nds']);
    expect(st.bases).toEqual(['b1']);
    expect(st.forced.size).toBe(0);
  });
});
