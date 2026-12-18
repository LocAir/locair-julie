-- État persistant des crons (clé-valeur, une ligne par cron).
-- Utilisé par cron-chaleur pour ne SMS que lors d'un changement de niveau.
CREATE TABLE IF NOT EXISTS cron_etat (
  cle        TEXT PRIMARY KEY,
  valeur     TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
