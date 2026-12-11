import { describe, expect, it } from 'vitest';
import { logPath } from './log-path';

describe('путь запроса в журнале сервера', () => {
  it('ключ ссылки «Задать пароль» заменяется шаблоном, остальные пути — как есть', () => {
    expect(logPath(`/api/auth/setup/${'A'.repeat(43)}`)).toBe('/api/auth/setup/:token');
    expect(logPath('/api/auth/setup/')).toBe('/api/auth/setup/:token');
    expect(logPath('/api/auth/login')).toBe('/api/auth/login');
    expect(logPath('/api/admin/organizations/1/owner-setup')).toBe(
      '/api/admin/organizations/1/owner-setup',
    );
  });
  it('адрес ссылки на дашборд не попадает в журнал — ни в одном из её путей', () => {
    const slug = 'Ab3dEf7hIj9kLm1nOp3qRs';
    expect(logPath(`/api/d/${slug}`)).toBe('/api/d/:slug');
    expect(logPath(`/api/d/${slug}/code`)).toBe('/api/d/:slug/code');
    expect(logPath(`/api/d/${slug}/data`)).toBe('/api/d/:slug/data');
    expect(logPath(`/api/d/${slug}/leave`)).toBe('/api/d/:slug/leave');
    expect(logPath('/api/dm/dash/data')).toBe('/api/dm/dash/data');
  });
});
