-- One row per address: which phone it is for, and when it joined.
CREATE TABLE waitlist (
  email     TEXT PRIMARY KEY,
  platform  TEXT NOT NULL CHECK (platform IN ('android', 'iphone')),
  joined_at TEXT NOT NULL
);
