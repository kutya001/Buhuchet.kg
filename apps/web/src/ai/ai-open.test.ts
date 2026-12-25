import { describe, expect, it } from 'vitest';
import { parseAppPath } from '../shell/modules';
import { aiRecordHref } from './ai-open';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('«Открыть» у записанной строки предложения', () => {
  it('записи Админки — поверх своего списка', () => {
    expect(aiRecordHref({ k: 'lead', id: ID })).toBe(`/app/orgs/leads?lead=${ID}`);
    expect(aiRecordHref({ k: 'req', id: ID })).toBe(`/app/reqs/all?rq=${ID}`);
    expect(aiRecordHref({ k: 'nav', id: 'kbadm/news' })).toBe('/app/kbadm/news');
  });

  it('отчёт и задача — своим экраном; адрес существует', () => {
    for (const k of ['report', 'task', 'lead', 'req'] as const) {
      const href = aiRecordHref({ k, id: ID })!;
      expect(href).toContain(ID);
      expect(parseAppPath(href.split('?')[0]!).tabId, k).toBeTruthy();
    }
  });
});
