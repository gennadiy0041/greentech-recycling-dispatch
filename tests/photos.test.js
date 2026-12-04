// Фото бака при вывозе: отметка заполнения едет в записи заезда через проверку смены и план,
// без фото запись не меняется, а сводка по фото прошлых вывозов даёт заполнение для следующей смены.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  markCompleted,
  nearestLevel,
  normalizePhoto,
  parseShift,
  photoPointKey,
  planShift,
  summarizePhotos,
  undoCompleted,
  validateShift,
} from '../src/core/index.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/presets/${name}.json`, import.meta.url), 'utf8'));
const AT = '2026-12-05T10:00:00+05:00';
const PHOTO = { id: 'ph-test-1', level: 'full', at: AT };

test('фото бака сохраняется в записи заезда, переживает проверку смены и попадает в план', () => {
  const two = load('control-two-trucks');
  const done = markCompleted(two, 'A', 'M1', AT, { photo: PHOTO });
  assert.deepEqual(done.completed[0].photo, PHOTO);

  const checked = validateShift(done);
  assert.ok(checked.ok);
  assert.deepEqual(checked.shift.completed[0].photo, PHOTO, 'перезагрузка страницы фото не теряет');

  const m1 = planShift(checked.shift).trucks.find((t) => t.id === 'M1');
  assert.deepEqual(m1.completed.find((c) => c.id === 'A').photo, PHOTO, 'диспетчер видит фото у выполненного заезда');
});

test('без фото запись заезда прежняя: поля photo нет', () => {
  const done = markCompleted(load('control-two-trucks'), 'A', 'M1', AT);
  assert.equal('photo' in done.completed[0], false);
  assert.equal('photo' in parseShift(done).completed[0], false);
});

test('негодная отметка фото отбрасывается, а заезд остаётся', () => {
  const two = load('control-two-trucks');
  for (const photo of [{ id: 'ph-1', level: 'почти' }, { level: 'full' }, { id: '', level: 'half' }, 'фото']) {
    const shift = { ...two, completed: [{ pointId: 'A', truckId: 'M1', photo }] };
    const checked = validateShift(shift);
    assert.ok(checked.ok, 'ошибка фото не блокирует расчёт');
    assert.equal('photo' in checked.shift.completed[0], false);
  }
  assert.equal(normalizePhoto(null), null);
  assert.deepEqual(normalizePhoto({ id: ' ph-2 ', level: 'over', extra: 1 }), { id: 'ph-2', level: 'over', at: null });
});

test('отмена отметки убирает фото из истории смены', () => {
  const done = markCompleted(load('control-two-trucks'), 'A', 'M1', AT, { photo: PHOTO });
  assert.equal(undoCompleted(done, 'A').completed.length, 0);
});

test('сводка по фото: медиана последних пяти, более полное состояние при равенстве', () => {
  const at = (h) => `2026-12-0${h}T09:00:00+05:00`;
  assert.equal(summarizePhotos([]), null);
  assert.equal(summarizePhotos(undefined), null);

  // Обычно наполовину: одно случайное «переполнен» оценку не сдвигает.
  const half = summarizePhotos([
    { level: 'half', at: at(1) },
    { level: 'half', at: at(2) },
    { level: 'over', at: at(3) },
  ]);
  assert.deepEqual(half, { count: 3, used: 3, fill: 50, level: 'half', lastLevel: 'over', lastAt: at(3) });

  // Берутся только последние пять: старые «пусто» не тянут оценку вниз.
  const recent = summarizePhotos([
    { level: 'empty', at: at(1) },
    { level: 'empty', at: at(2) },
    { level: 'full', at: at(3) },
    { level: 'full', at: at(4) },
    { level: 'over', at: at(5) },
    { level: 'full', at: at(6) },
    { level: 'half', at: at(7) },
  ]);
  assert.equal(recent.count, 7);
  assert.equal(recent.used, 5);
  assert.equal(recent.fill, 90);
  assert.equal(recent.level, 'full');

  // Чётное число фото: середина между «наполовину» и «полный» — 70 %, ближе к полному не хуже.
  const even = summarizePhotos([
    { level: 'half', at: at(1) },
    { level: 'full', at: at(2) },
  ]);
  assert.equal(even.fill, 70);
  assert.equal(even.level, 'full');
  assert.equal(nearestLevel(27.5).key, 'half');
  assert.equal(nearestLevel(5).key, 'empty');
});

test('площадка узнаётся в разных сменах по коду и названию', () => {
  assert.equal(photoPointKey({ id: ' A ', name: 'Корпус 1 ' }), 'A|Корпус 1');
  assert.notEqual(photoPointKey({ id: 'A', name: 'Корпус 1' }), photoPointKey({ id: 'A', name: 'Корпус 2' }));
});
