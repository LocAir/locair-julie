-- Demandes reçues par le site (28/12/2026) : devis rafraîchisseur, rappel
-- PortaSplit, nettoyage de clim, déshumidificateur, sites d'artisans.
-- Lues et traitées dans l'admin, onglet Notifications (api/admin-demandes.js).
-- details : liste de [libellé, valeur], affichée telle quelle.
create table if not exists demandes_site (
  id          bigint generated always as identity primary key,
  source      text not null,
  titre       text not null,
  nom         text not null,
  tel         text,
  email       text,
  details     jsonb not null default '[]'::jsonb,
  statut      text not null default 'nouveau' check (statut in ('nouveau','en_cours','gagne','perdu')),
  note        text,
  traite_par  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists demandes_site_statut_idx on demandes_site (statut, created_at desc);
alter table demandes_site enable row level security;
