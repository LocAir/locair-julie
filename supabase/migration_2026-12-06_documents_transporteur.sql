-- Kbis + attestation de vigilance (06/12/2026, demandé par Aly) : un nouveau
-- transporteur doit déposer ces deux documents à sa première connexion
-- (voir transporteur-documents.js et le blocage dans transporteur/index.html,
-- écran "documents-screen"). Jamais destructif, toujours if not exists.
alter table transporteurs add column if not exists kbis_path text;
alter table transporteurs add column if not exists attestation_vigilance_path text;
alter table transporteurs add column if not exists documents_fournis_at timestamptz;
