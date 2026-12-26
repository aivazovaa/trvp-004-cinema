// Кадры для фильмов из начального расписания.
// У нового названия кадра нет, клиент рисует для него типографическую обложку.
import { textKey } from '../shared/text.js';

export const FILMS = Object.freeze({
  geomod: { title: 'Дьявол носит Геомод', image: 'geomod', position: 45 },
  evm: { title: 'Восстание ЭВМ', image: 'evm', position: 44 },
  mimapr: { title: 'Проходя МиМАПР', image: 'mimapr', cover: 'mimapr-cover', position: 62, coverPosition: 45 },
  grafika: { title: 'Графика Монте-Кристо', image: 'grafika', position: 24 },
  trvp: { title: 'ТРВПение и труд', image: 'trvp', position: 68 },
});

const byKey = new Map(Object.values(FILMS).map((film) => [textKey(film.title), film]));

export function filmImages(filmKey) {
  const film = byKey.get(filmKey);
  if (!film) return null;
  return {
    still: `/img/${film.image}-thumb.jpg`,
    cover: `/img/${film.cover ?? film.image}.jpg`,
    stillPosition: film.position,
    coverPosition: film.coverPosition ?? film.position,
  };
}
