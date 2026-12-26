-- Залы. Заполняются при создании базы и из интерфейса не меняются.
CREATE TABLE halls (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL CHECK (capacity > 0)
) STRICT;

-- Сеансы. starts_at хранит момент времени вместе со смещением от UTC,
-- например 2026-12-27T18:00:00+03:00: запись однозначна и читается как местное время.
CREATE TABLE sessions (
  id               TEXT PRIMARY KEY,
  film_title       TEXT NOT NULL CHECK (length(trim(film_title)) > 0),
  starts_at        TEXT NOT NULL CHECK (unixepoch(starts_at) IS NOT NULL),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  hall_id          TEXT NOT NULL REFERENCES halls (id) ON DELETE RESTRICT,
  film_key         TEXT NOT NULL
) STRICT;

CREATE INDEX sessions_by_hall ON sessions (hall_id);
CREATE INDEX sessions_by_film ON sessions (film_key);

-- Брони. Один человек (full_name_key) встречается на сеансе не более одного раза.
CREATE TABLE bookings (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions (id) ON DELETE RESTRICT,
  full_name     TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  tickets       INTEGER NOT NULL CHECK (tickets >= 1),
  full_name_key TEXT NOT NULL,
  UNIQUE (session_id, full_name_key)
) STRICT;

-- ID не меняются даже при прямом UPDATE.
CREATE TRIGGER sessions_id_is_immutable BEFORE UPDATE OF id ON sessions
WHEN NEW.id <> OLD.id BEGIN SELECT RAISE(ABORT, 'ID сеанса менять нельзя'); END;

CREATE TRIGGER bookings_id_is_immutable BEFORE UPDATE OF id ON bookings
WHEN NEW.id <> OLD.id BEGIN SELECT RAISE(ABORT, 'ID брони менять нельзя'); END;
