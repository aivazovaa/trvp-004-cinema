// Правило расписания: в одном зале показы A и B совместимы, если
// конец A + M ≤ начало B или конец B + M ≤ начало A. Сравниваются моменты времени, а не часы на циферблате.
const MINUTE = 60_000;

const overlaps = (a, b, pause) => a.end + pause > b.start && b.end + pause > a.start;

/**
 * @param {Array<{start: Date, durationMinutes: number}>} shows остальные показы этого зала
 * @returns {null | { show: object, before: Date | null, after: Date | null }}
 *   show: мешающий показ, before и after: ближайшие допустимые начала до и после запрошенного
 */
export function findConflict(shows, start, durationMinutes, pauseMinutes) {
  const pause = pauseMinutes * MINUTE;
  const length = durationMinutes * MINUTE;
  const busy = shows
    .map((show) => ({
      show, start: show.start.getTime(), end: show.start.getTime() + show.durationMinutes * MINUTE,
    }))
    .sort((a, b) => a.start - b.start);
  const wanted = { start: start.getTime(), end: start.getTime() + length };
  const conflict = busy.find((other) => overlaps(wanted, other, pause));
  if (!conflict) return null;

  // Ближайшее окно всегда примыкает к какому-то показу: сразу после него или прямо перед ним.
  const fits = (time) => !busy.some((other) => overlaps({ start: time, end: time + length }, other, pause));
  const before = busy.map((b) => b.start - pause - length).filter((t) => t < wanted.start && fits(t));
  const after = busy.map((b) => b.end + pause).filter((t) => t > wanted.start && fits(t));
  return {
    show: conflict.show,
    before: before.length ? new Date(Math.max(...before)) : null,
    after: after.length ? new Date(Math.min(...after)) : null,
  };
}
