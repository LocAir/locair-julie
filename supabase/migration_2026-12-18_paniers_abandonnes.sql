-- Paniers abandonnés : quelqu'un commence une réservation mais ne paie pas.
-- Un SMS est envoyé 1h après l'abandon pour rappeler que le créneau est dispo.

CREATE TABLE IF NOT EXISTS paniers_abandonnes (
  id            UUID         DEFAULT gen_random_uuid() PRIMARY KEY,
  telephone     TEXT         NOT NULL,
  prenom        TEXT,
  type          TEXT         NOT NULL DEFAULT 'livraison',
  code_postal   TEXT,
  date_debut    DATE,
  duree         INTEGER,
  nb_appareils  INTEGER      DEFAULT 1,
  created_at    TIMESTAMPTZ  DEFAULT NOW(),
  sms_envoye_at TIMESTAMPTZ,
  converti      BOOLEAN      DEFAULT FALSE,
  converti_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_paniers_ab_tel     ON paniers_abandonnes(telephone);
CREATE INDEX IF NOT EXISTS idx_paniers_ab_pending ON paniers_abandonnes(converti, sms_envoye_at, created_at);
