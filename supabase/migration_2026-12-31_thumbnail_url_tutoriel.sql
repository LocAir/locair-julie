-- Miniature optionnelle pour chaque vidéo tutoriel (bibliothèque transporteur).
-- Affichée en carte bento dans l'appli ; URL d'une image publique (CDN, Supabase Storage…).
ALTER TABLE tutoriel_videos ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;
