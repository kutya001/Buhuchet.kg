import { expect, type APIRequestContext } from '@playwright/test';
import { E2E_SUBSCRIPTION, ownerPassword, platformAdmin, uniqueInn } from './admin';
import { signIn, uniqueLogin } from './helpers';

// Общее для сквозных тестов запросов администратору платформы (доработки 28.11.2026): демо-организация
// запросы не отправляет — у теста своя организация и свой администратор платформы.

export interface Org {
  owner: string;
  password: string;
  admin: string;
}

/** Новая организация с подпиской; сеанс владельца — в `api`, администратор — свой (логин в ответе). */
export async function ownOrg(
  admin: APIRequestContext,
  api: APIRequestContext,
  origin: string,
): Promise<Org> {
  const adminLogin = await platformAdmin(admin, origin);
  const owner = uniqueLogin('e2e-rq');
  const temporary = ownerPassword();
  const created = await admin.post('/api/admin/organizations', {
    headers: { origin },
    data: {
      name: `ОсОО «${owner}»`,
      inn: uniqueInn(),
      ownerFullName: 'Запросова Сквозная',
      ownerLogin: owner,
      temporaryPassword: temporary,
      subscription: E2E_SUBSCRIPTION,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  await signIn(api, origin, owner, temporary);
  const password = ownerPassword();
  const changed = await api.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporary, newPassword: password },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return { owner, password, admin: adminLogin };
}
