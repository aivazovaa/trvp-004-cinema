import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, dayKey, fromWall, timeText, toZonedIso } from '../shared/time.js';
import { findConflict } from '../server/schedule.js';

test('местное время не сдвигается при записи и чтении', () => {
  for (const zone of ['Europe/Moscow', 'Asia/Vladivostok', 'America/New_York', 'UTC']) {
    for (const time of ['00:00', '01:14', '18:00', '23:30']) {
      const date = fromWall('2026-12-27', time, zone);
      const restored = new Date(toZonedIso(date, zone));
      assert.equal(restored.getTime(), date.getTime());
      assert.equal(`${dayKey(restored, zone)} ${timeText(restored, zone)}`, `2026-12-27 ${time}`);
    }
  }
  assert.equal(toZonedIso(fromWall('2026-12-27', '18:00', 'Europe/Moscow'), 'Europe/Moscow'), '2026-12-27T18:00:00+03:00');
});

test('несуществующие дата и время отклоняются', () => {
  assert.equal(fromWall('2026-02-30', '10:00', 'Europe/Moscow'), null);
  assert.equal(fromWall('2026-12-27', '24:00', 'Europe/Moscow'), null);
  assert.equal(fromWall('2026-12-27', '9:75', 'Europe/Moscow'), null);
  assert.equal(fromWall('2026-03-08', '02:30', 'America/New_York'), null, 'час пропущен при переводе стрелок');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('подсказка времени учитывает оба соседних показа', () => {
  const at = (time) => new Date(`2026-12-27T${time}:00Z`);
  const shows = [{ start: at('10:00'), durationMinutes: 60 }, { start: at('12:30'), durationMinutes: 60 }];
  // Между 11:15 и 12:15 помещается ровно час, а час с минутой уже нет.
  assert.equal(findConflict(shows, at('11:15'), 60, 15), null);
  assert.deepEqual(findConflict(shows, at('11:00'), 60, 15).after, at('11:15'));
  assert.deepEqual(findConflict(shows, at('11:15'), 61, 15).after, at('13:45'));
});
