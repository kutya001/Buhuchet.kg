import { PHOTO_SOURCE_MAX_BYTES } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import {
  centerSquare,
  employeePhotoSrc,
  photoPickProblem,
  photoReadErrorKey,
} from './profile-photo';

/** Фото профиля в браузере (доработки 20.12.2026, П6; прототип v214 `pfPhotoPick`, `empAva`). */
describe('фото профиля: выбор файла и обрезка', () => {
  const file = (type: string, name: string, size = 1000) => ({ type, name, size });

  it('JPG, PNG, WEBP, HEIC до 10 МБ — можно; не фото и больше 10 МБ — нельзя', () => {
    expect(photoPickProblem(file('image/jpeg', 'a.jpg'))).toBeNull();
    expect(photoPickProblem(file('image/png', 'a.png'))).toBeNull();
    expect(photoPickProblem(file('image/webp', 'a.webp'))).toBeNull();
    expect(photoPickProblem(file('image/heic', 'a.heic'))).toBeNull();
    // HEIC без типа (браузер его не знает) — по расширению.
    expect(photoPickProblem(file('', 'IMG_0001.HEIC'))).toBeNull();
    expect(photoPickProblem(file('application/pdf', 'a.pdf'))).toBe('type');
    expect(photoPickProblem(file('image/svg+xml', 'a.svg'))).toBe('type');
    expect(photoPickProblem(file('image/gif', 'a.gif'))).toBe('type');
    expect(photoPickProblem(file('', 'a.jpg'))).toBe('type');
    expect(photoPickProblem(file('image/jpeg', 'a.jpg', PHOTO_SOURCE_MAX_BYTES))).toBeNull();
    expect(photoPickProblem(file('image/jpeg', 'a.jpg', PHOTO_SOURCE_MAX_BYTES + 1))).toBe('size');
  });

  it('не прочиталось: HEIC — совет сохранить как JPG, остальное — «файл повреждён»', () => {
    expect(photoReadErrorKey(file('image/heic', 'a.heic'))).toBe('profile.photo.err.heic');
    expect(photoReadErrorKey(file('', 'a.HEIF'))).toBe('profile.photo.err.heic');
    expect(photoReadErrorKey(file('image/png', 'a.png'))).toBe('profile.photo.err.read');
  });

  it('квадрат по центру — по меньшей стороне', () => {
    expect(centerSquare(4000, 3000)).toEqual({ x: 500, y: 0, k: 3000 });
    expect(centerSquare(1080, 1920)).toEqual({ x: 0, y: 420, k: 1080 });
    expect(centerSquare(512, 512)).toEqual({ x: 0, y: 0, k: 512 });
  });

  it('адрес фото — с меткой версии; нет фото — инициалы', () => {
    const id = '00000000-0000-4000-8000-000000000002';
    expect(employeePhotoSrc(id, '0123456789ab')).toBe(`/api/staff/${id}/photo?v=0123456789ab`);
    expect(employeePhotoSrc(id, null)).toBeNull();
    expect(employeePhotoSrc(id, undefined)).toBeNull();
  });
});
