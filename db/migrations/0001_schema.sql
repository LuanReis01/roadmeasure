-- RoadMeasure — 0001: esquema (PostgreSQL ≥ 15 + PostGIS ≥ 3.3; Supabase, Neon ou servidor próprio)
--
-- Regras:
--   * chaves uuid geradas no cliente (registos criados offline);
--   * geometrias em WGS84 (EPSG:4326), como na aplicação;
--   * comprimentos/áreas calculados pelo motor do RoadMeasure e guardados com a geometria original;
--   * rev + device_id em todas as entidades sincronizáveis; sem eliminação física (deleted_at);
--   * todo o histórico e o registo de alterações são escritos por gatilhos (0003), qualquer que seja
--     o caminho de escrita.
-- Idempotente apenas na criação do esquema: correr uma vez, por ordem (0001, 0002, 0003).

create schema if not exists extensions;
create extension if not exists postgis with schema extensions;

create schema rm;
comment on schema rm is 'RoadMeasure — dados de levantamento e medição de sinalização rodoviária';

-- ─────────────────────────────── utilizadores ───────────────────────────────
-- A autenticação é do Supabase Auth (auth.users). Cada utilizador tem um perfil.
create table rm.profiles (
  id          uuid primary key references auth.users (id) on delete restrict,
  nome        text not null,
  -- pode validar/rejeitar referências PK de outros utilizadores (decisão D2)
  validador   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ─────────────────────────────── projetos ───────────────────────────────
create type rm.member_role as enum ('dono', 'editor', 'leitor');

create table rm.projects (
  id          uuid primary key,
  nome        text not null check (length(trim(nome)) > 0),
  descricao   text not null default '',
  owner_id    uuid not null references rm.profiles (id),
  rev         int not null default 1 check (rev >= 1),
  device_id   text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table rm.project_members (
  project_id  uuid not null references rm.projects (id),
  user_id     uuid not null references rm.profiles (id),
  role        rm.member_role not null,
  added_at    timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index on rm.project_members (user_id);

-- ─────────────────────────────── estradas ───────────────────────────────
-- Geometria pública (ex.: RRN da Infraestruturas de Portugal, CC-BY 4.0). NÃO contém PK.
create table rm.roads (
  code        text primary key,           -- 'A25', 'EN1' (normalizado como no cliente)
  classe      text,                       -- A, IP, IC, EN, ER, RAMO, …
  categoria   text,
  fonte       text not null,
  licenca     text not null
);

create table rm.road_axes (
  id            uuid primary key,
  road_code     text not null references rm.roads (code),
  geom          extensions.geometry(MultiLineString, 4326) not null,
  classe        text,
  categoria     text,
  distrito      text,
  gestao        text,
  estado        text,
  n_vias        text,
  fonte         text not null,
  versao_fonte  text not null,
  importado_em  timestamptz not null default now()
);
create index on rm.road_axes using gist (geom);
create index on rm.road_axes (road_code);

-- ─────────────────────────────── referências PK ───────────────────────────────
-- Base própria de PK observados, partilhada pela equipa. O PK calculado NÃO é guardado como verdade.
create type rm.pk_class as enum ('observado', 'oficial');
create type rm.ref_status as enum ('por-validar', 'validada', 'rejeitada');

create table rm.pk_refs (
  id                uuid primary key,
  road_code         text not null,        -- sem FK: podem existir referências fora da RRN importada
  pk_m              numeric(10, 3) not null check (pk_m >= 0),
  geom              extensions.geometry(Point, 4326) not null,
  accuracy_m        real check (accuracy_m is null or accuracy_m >= 0),
  direction         text check (direction in ('crescente', 'decrescente')),
  heading_deg       real,
  coord_source      text not null check (coord_source in ('gps', 'mapa', 'manual', 'importada')),
  observed_in       text not null check (observed_in in ('IPKm', 'marco', 'outro')),
  -- "oficial" só com fonte institucional ou documental identificada
  classification    rm.pk_class not null default 'observado',
  source_entity     text,
  source_reference  text,
  status            rm.ref_status not null default 'por-validar',
  observed_at       timestamptz not null,
  user_id           uuid not null references rm.profiles (id),
  user_name         text not null default '',  -- nome declarado no dispositivo (antes das contas)
  notes             text not null default '',
  rev               int not null default 1 check (rev >= 1),
  device_id         text not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint pk_oficial_exige_fonte check (
    classification <> 'oficial'
    or (coalesce(trim(source_entity), '') <> '' and coalesce(trim(source_reference), '') <> '')
  )
);
create index on rm.pk_refs using gist (geom);
create index on rm.pk_refs (road_code, pk_m);

-- Dados PK importados de fontes autorizadas (equivalente a datasets/markers/axes do cliente)
create table rm.pk_datasets (
  id           uuid primary key,
  nome         text not null,
  classification text not null check (classification in ('oficial', 'observado', 'nao-oficial', 'manual')),
  entity       text not null default '',
  reference    text not null default '',
  notes        text not null default '',
  file_name    text,
  imported_by  uuid not null references rm.profiles (id),
  imported_at  timestamptz not null default now(),
  constraint dataset_oficial_exige_fonte check (classification <> 'oficial' or (trim(entity) <> '' and trim(reference) <> ''))
);
create table rm.pk_markers (
  id          bigint generated always as identity primary key,
  dataset_id  uuid not null references rm.pk_datasets (id),
  road_code   text not null,
  pk_m        numeric(10, 3) not null,
  geom        extensions.geometry(Point, 4326) not null
);
create index on rm.pk_markers (dataset_id);
create table rm.pk_axes (
  id          bigint generated always as identity primary key,
  dataset_id  uuid not null references rm.pk_datasets (id),
  road_code   text not null,
  pk_start_m  numeric(10, 3),
  pk_end_m    numeric(10, 3),
  geom        extensions.geometry(LineString, 4326) not null
);
create index on rm.pk_axes (dataset_id);

-- ─────────────────────────────── catálogo de sinalização ───────────────────────────────
create table rm.sign_catalog (
  id          uuid primary key,
  tipo        text not null check (tipo in ('horizontal', 'vertical')),
  codigo      text not null,
  designacao  text not null,
  unidade     text not null check (unidade in ('m', 'm2', 'un')),
  largura_m   numeric(6, 3),
  cor         text,
  fonte       text not null,
  confirmado  boolean not null default false   -- códigos oficiais só quando confirmados na fonte
);

-- ─────────────────────────────── medições ───────────────────────────────
create type rm.measure_kind as enum ('linha', 'area', 'pontos', 'distancia', 'percurso');

create table rm.measurements (
  id              uuid primary key,
  project_id      uuid not null references rm.projects (id),
  kind            rm.measure_kind not null,
  name            text not null default '',
  -- geometria original: LineString (linha, distância, percurso), Polygon (área), MultiPoint (pontos)
  geom            extensions.geometry(Geometry, 4326) not null,
  -- percurso: índices i em que o segmento (i-1 → i) não conta (pausas/lacunas)
  breaks          int[],
  origin          text not null check (origin in ('desenho', 'gps', 'pk')),
  -- valores calculados pelo motor do RoadMeasure (geodésicos, WGS84)
  length_m        double precision,
  area_m2         double precision,
  count_un        int,
  quantity        double precision,
  quantity_unit   text check (quantity_unit in ('m', 'm2', 'un')),
  width_m         numeric(6, 3),
  multiplier      numeric(10, 3) not null default 1 check (multiplier > 0),
  sign_id         uuid references rm.sign_catalog (id),
  road_code       text,
  pk_start_m      numeric(10, 3),
  pk_end_m        numeric(10, 3),
  pk_quality      text check (pk_quality in ('oficial', 'observado', 'nao-oficial', 'manual')),
  pk_source       text,
  gps_accuracy_m  real,
  track_id        uuid,
  calc_version    int not null,
  notes           text not null default '',
  created_by      uuid not null references rm.profiles (id),
  created_by_name text not null default '',
  updated_by      uuid references rm.profiles (id),
  rev             int not null default 1 check (rev >= 1),
  device_id       text not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at      timestamptz,
  constraint geom_conforme_tipo check (
    (kind in ('linha', 'percurso') and extensions.GeometryType(geom) = 'LINESTRING' and extensions.ST_NPoints(geom) >= 2)
    or (kind = 'distancia' and extensions.GeometryType(geom) = 'LINESTRING' and extensions.ST_NPoints(geom) = 2)
    or (kind = 'area' and extensions.GeometryType(geom) = 'POLYGON')
    or (kind = 'pontos' and extensions.GeometryType(geom) = 'MULTIPOINT')
  ),
  constraint breaks_so_em_percurso check (breaks is null or kind = 'percurso')
);
create index on rm.measurements using gist (geom);
create index on rm.measurements (project_id, updated_at);

-- Percursos GPS (decisão D3: todos os pontos brutos num ficheiro no Storage; resumo aqui;
-- a trajetória medida está na medição associada).
create table rm.gps_tracks (
  id               uuid primary key,
  project_id       uuid not null references rm.projects (id),
  measurement_id   uuid unique references rm.measurements (id),
  name             text not null default '',
  mode             text not null check (mode in ('pe', 'carro')),
  status           text not null check (status in ('gravando', 'pausado', 'terminado', 'descartado')),
  settings         jsonb not null,           -- limites dos filtros usados
  include_gaps     boolean not null default false,
  started_at       timestamptz not null,
  ended_at         timestamptz,
  points_total     int not null default 0,
  points_used      int not null default 0,
  rejected         jsonb not null default '{}',  -- {"impreciso": n, "salto": n, …}
  raw_file         text,                     -- caminho no Storage (todas as posições recebidas)
  created_by       uuid not null references rm.profiles (id),
  rev              int not null default 1 check (rev >= 1),
  device_id        text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at       timestamptz
);
create index on rm.gps_tracks (project_id);

-- Ficheiros (fotografias, relatórios) — conteúdo no Storage
create table rm.files (
  id              uuid primary key,
  project_id      uuid not null references rm.projects (id),
  measurement_id  uuid references rm.measurements (id),
  path            text not null,
  mime            text not null,
  size_bytes      bigint not null check (size_bytes >= 0),
  created_by      uuid not null references rm.profiles (id),
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz
);

create table rm.reports (
  id          uuid primary key,
  project_id  uuid not null references rm.projects (id),
  user_id     uuid not null references rm.profiles (id),
  tipo        text not null,
  params      jsonb not null,
  file_id     uuid references rm.files (id),
  units       text not null default 'SI (m, m², un)',
  created_at  timestamptz not null default now()
);

-- ─────────────────────────────── auditoria e sincronização ───────────────────────────────
-- Histórico de todas as alterações (escrito por gatilho)
create table rm.history (
  id          bigint generated always as identity primary key,
  entity      text not null,
  entity_id   uuid not null,
  project_id  uuid,                -- null para entidades partilhadas (referências PK)
  rev         int not null,
  user_id     uuid,
  device_id   text,
  at          timestamptz not null default now(),
  action      text not null,
  changes     jsonb not null default '{}',
  reason      text not null default ''
);
create index on rm.history (entity, entity_id, at);

-- Registo de alterações para a receção incremental ("o que mudou desde…").
-- tx = transação que fez a alteração; o cursor do cliente é baseado em tx (ver rm.sync_pull),
-- o que garante que nenhuma alteração confirmada mais tarde com um seq menor é perdida.
create table rm.change_log (
  seq         bigint generated always as identity primary key,
  tx          xid8 not null default pg_current_xact_id(),
  entity      text not null,
  entity_id   uuid not null,
  project_id  uuid,
  rev         int not null,
  at          timestamptz not null default now()
);
create index on rm.change_log (tx);

-- Idempotência: a mesma operação (op_id) nunca é aplicada duas vezes
create table rm.sync_ops (
  op_id       uuid primary key,
  user_id     uuid not null,
  applied_at  timestamptz not null default now(),
  result      jsonb not null
);
