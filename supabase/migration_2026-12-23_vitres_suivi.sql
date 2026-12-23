-- Suivi des clients « vitres de villa » (23/12/2026).
-- vitres_clients : une ligne par demande ou client. vitres_passages : les
-- passages prévus ou faits. vitres_reglages : une seule ligne, l'interrupteur
-- des SMS automatiques (éteint tant que le gérant n'a pas validé les textes).
create table if not exists vitres_clients (
  id             bigint generated always as identity primary key,
  nom            text not null,
  tel            text not null,
  ville          text,
  adresse        text,
  forfait        text not null default 'devis' check (forfait in ('annee','une','devis')),
  prix           int,                    -- € par passage, fixé à la signature
  statut         text not null default 'demande' check (statut in ('demande','signe','perdu')),
  source         text,
  code           text not null unique,   -- lien à donner à un voisin : /vitres?v=<code>
  parrain_id     bigint references vitres_clients(id),
  stop_sms       boolean not null default false,
  sans_reponse_at timestamptz,           -- on a appelé, pas de réponse
  signe_at       timestamptz,
  sms_relance_at timestamptz,            -- chacun de ces SMS ne part qu'une fois
  sms_avis_at    timestamptz,
  sms_voisin_at  timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists vitres_clients_statut_idx on vitres_clients (statut, created_at desc);
create table if not exists vitres_passages (
  id            bigint generated always as identity primary key,
  client_id     bigint not null references vitres_clients(id),
  date_prevue   date not null,
  heure         int not null default 10 check (heure between 7 and 20),
  statut        text not null default 'prevu' check (statut in ('prevu','fait','annule')),
  sms_rappel_at timestamptz,
  fait_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists vitres_passages_client_idx on vitres_passages (client_id, date_prevue);
create index if not exists vitres_passages_prevu_idx on vitres_passages (date_prevue) where statut = 'prevu';
create table if not exists vitres_reglages (
  id         int primary key default 1 check (id = 1),
  sms_actifs boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into vitres_reglages (id) values (1) on conflict (id) do nothing;
alter table vitres_clients enable row level security;
alter table vitres_passages enable row level security;
alter table vitres_reglages enable row level security;
