-- Lecture publique des miniatures (images) des tutoriels dans le bucket 'missions'.
-- Nécessaire pour que getPublicUrl() retourne une URL accessible sans token
-- dans l'appli transporteur (cards bento).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='storage' AND tablename='objects' AND policyname='Public read tuto thumbnails'
  ) THEN
    CREATE POLICY "Public read tuto thumbnails"
    ON storage.objects FOR SELECT
    TO anon
    USING (bucket_id = 'missions' AND name LIKE 'tutoriels/thumbnails/%');
  END IF;
END$$;
