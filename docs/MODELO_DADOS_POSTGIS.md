# RoadMeasure — Modelo de dados PostgreSQL/PostGIS (Etapa 2)

Data: 2026-12-12 · Estado: **substituído pelas migrações** [db/migrations/](../db/migrations/) (Etapa 3b, testadas em PostgreSQL + PostGIS local). Este documento fica como desenho original; em caso de diferença, valem as migrações (ex.: pk_refs.road_code sem chave estrangeira, measurements.breaks, histórico e registo de alterações escritos por gatilhos, cursor de receção por transação).
Compatível com PostgreSQL ≥ 15 + PostGIS ≥ 3.3 (Supabase, Neon ou servidor próprio).

## 1. Convenções

| Regra | Motivo |
|---|---|
| Chaves primárias `uuid` geradas **no cliente** | Criar offline sem colisões; a sincronização reconhece o mesmo registo |
| Geometrias em `geometry(..., 4326)` (WGS84) | Igual ao que a aplicação já guarda; PT-TM06 (3763) calculado quando preciso (`ST_Transform`) |
| Comprimentos/áreas **calculados pelo RoadMeasure** e guardados com a geometria original | O valor apresentado ao utilizador é o do motor próprio; o servidor pode verificar com `ST_Length(geom::geography)` (elipsoide) |
| `rev integer`, `updated_at`, `device_id` em todas as entidades sincronizáveis | Deteção de conflitos (já usado nas referências PK) |
| Sem `DELETE` físico: `deleted_at` + histórico | Nunca perder dados silenciosamente |
| Unidades explícitas nos nomes (`_m`, `_m2`) | Relatórios sem ambiguidade |
| Esquema próprio `rm` (não `public`); PostGIS no esquema `extensions` | Recomendação do Supabase; portável |

## 2. Diagrama

```
auth.users ─1:1─ rm.profiles
rm.projects ─1:N─ rm.project_members ─N:1─ rm.profiles
rm.projects ─1:N─ rm.measurements ─1:0..1─ rm.gps_tracks
                       │ N:1 rm.sign_catalog
                       │ 1:N rm.files (fotografias)
rm.roads ─1:N─ rm.road_axes
rm.roads ─1:N─ rm.pk_refs            (partilhadas pela equipa — decisão D2)
rm.pk_datasets ─1:N─ rm.pk_markers / rm.pk_axes   (dados importados autorizados)
rm.reports (por projeto)
rm.history  (todas as entidades)     rm.sync_ops (idempotência)   rm.change_log (cursor de receção)
```

## 3. DDL proposto

```sql
create schema if not exists rm;
create extension if not exists postgis with schema extensions;

-- Utilizadores (a autenticação é do Supabase Auth: auth.users)
create table rm.profiles (
  id          uuid primary key references auth.users(id),
  nome        text not null,
  created_at  timestamptz not null default now()
);

-- Projetos e permissões
create type rm.member_role as enum ('dono', 'editor', 'leitor');
create table rm.projects (
  id uuid primary key, nome text not null, descricao text not null default '',
  owner_id uuid not null references rm.profiles(id),
  rev int not null default 1, device_id text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create table rm.project_members (
  project_id uuid references rm.projects(id), user_id uuid references rm.profiles(id),
  role rm.member_role not null, added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- Estradas e eixos (geometria pública, ex. RRN da IP — NÃO contém PK)
create table rm.roads (
  code text primary key,                  -- 'A25', 'EN1' (normalizado por normalizeRoadRef)
  categoria text, classe text,             -- A, IP, IC, EN, ER, …
  fonte text not null, licenca text not null
);
create table rm.road_axes (
  id uuid primary key, road_code text not null references rm.roads(code),
  geom geometry(LineString, 4326) not null,
  papel text not null check (papel in ('principal','gemeo','ramo','outro')),
  fonte text not null, versao_fonte text not null, importado_em timestamptz not null default now()
);
create index on rm.road_axes using gist (geom);

-- Referências PK observadas/oficiais (o PK calculado NÃO é guardado como verdade)
create type rm.pk_class as enum ('observado', 'oficial');
create type rm.ref_status as enum ('por-validar', 'validada', 'rejeitada');
create table rm.pk_refs (
  id uuid primary key, road_code text not null references rm.roads(code),
  pk_m numeric(10,3) not null check (pk_m >= 0),
  geom geometry(Point, 4326) not null,
  accuracy_m real, direction text check (direction in ('crescente','decrescente')), heading_deg real,
  coord_source text not null check (coord_source in ('gps','mapa','manual','importada')),
  observed_in text not null check (observed_in in ('IPKm','marco','outro')),
  classification rm.pk_class not null default 'observado',
  source_entity text, source_reference text,       -- obrigatórios se 'oficial'
  status rm.ref_status not null default 'por-validar',
  observed_at timestamptz not null, user_id uuid not null references rm.profiles(id),
  notes text not null default '',
  rev int not null default 1, device_id text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (classification <> 'oficial' or (source_entity is not null and source_reference is not null))
);
create index on rm.pk_refs using gist (geom);
create index on rm.pk_refs (road_code, pk_m);

-- Dados PK importados de fontes autorizadas (já existe no IndexedDB: datasets/markers/axes)
create table rm.pk_datasets (
  id uuid primary key, nome text not null, classification text not null,
  entity text not null default '', reference text not null default '', notes text not null default '',
  file_name text, imported_by uuid references rm.profiles(id), imported_at timestamptz not null default now()
);
create table rm.pk_markers (
  id bigserial primary key, dataset_id uuid not null references rm.pk_datasets(id),
  road_code text not null, pk_m numeric(10,3) not null, geom geometry(Point, 4326) not null
);
create table rm.pk_axes (
  id bigserial primary key, dataset_id uuid not null references rm.pk_datasets(id),
  road_code text not null, pk_start_m numeric(10,3), pk_end_m numeric(10,3),
  geom geometry(LineString, 4326) not null
);

-- Catálogo de sinalização
create table rm.sign_catalog (
  id uuid primary key, tipo text not null check (tipo in ('horizontal','vertical')),
  codigo text not null, designacao text not null,
  unidade text not null check (unidade in ('m','m2','un')),
  largura_m numeric(6,3), cor text,
  fonte text not null, confirmado boolean not null default false   -- códigos oficiais só se confirmados
);

-- Medições (todas as ferramentas)
create type rm.measure_kind as enum ('linha', 'area', 'pontos', 'distancia', 'percurso');
create table rm.measurements (
  id uuid primary key, project_id uuid not null references rm.projects(id),
  user_id uuid not null references rm.profiles(id),
  kind rm.measure_kind not null, nome text not null default '',
  geom geometry(Geometry, 4326) not null,          -- geometria original desenhada/recolhida
  origin text not null check (origin in ('desenho','gps','pk','percurso')),
  length_m double precision, area_m2 double precision, perimeter_m double precision, count_un int,
  width_m numeric(6,3), multiplier numeric(8,3) not null default 1,
  sign_id uuid references rm.sign_catalog(id),
  road_code text, pk_start_m numeric(10,3), pk_end_m numeric(10,3),
  pk_quality text, pk_source text, gps_accuracy_m real,
  calc_version text not null,                       -- versão do @roadmeasure/geo que calculou
  notes text not null default '',
  rev int not null default 1, device_id text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index on rm.measurements using gist (geom);
create index on rm.measurements (project_id, updated_at);

-- Percursos GPS (decisão D3: pontos brutos num ficheiro; trajetória válida na base)
create table rm.gps_tracks (
  id uuid primary key, measurement_id uuid unique references rm.measurements(id),
  project_id uuid not null references rm.projects(id), user_id uuid not null references rm.profiles(id),
  mode text not null check (mode in ('pe','carro')),
  status text not null check (status in ('gravando','pausado','terminado','incompleto')),
  started_at timestamptz not null, ended_at timestamptz,
  settings jsonb not null,                          -- intervalo, distância mínima, limites de precisão/velocidade
  geom geometry(LineStringZM, 4326),                -- pontos válidos: Z = altitude, M = tempo (epoch s)
  length_m double precision,
  points_total int not null default 0, points_valid int not null default 0,
  points_rejected jsonb not null default '{}',      -- {"impreciso": n, "salto": n, "duplicado": n}
  gaps jsonb not null default '[]',                 -- perdas de sinal [{inicio, fim}]
  raw_file text,                                    -- caminho no Storage (CSV comprimido com todos os pontos)
  rev int not null default 1, device_id text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
-- Alternativa para servidor próprio sem limite de espaço: tabela ponto a ponto
-- rm.gps_track_points(track_id, seq, t, geom Point 4326, alt_m, accuracy_m, speed_ms, heading_deg, flag)

-- Ficheiros (fotografias, relatórios) — conteúdo no Storage
create table rm.files (
  id uuid primary key, project_id uuid not null references rm.projects(id),
  measurement_id uuid references rm.measurements(id),
  path text not null, mime text not null, size_bytes bigint not null,
  created_by uuid not null references rm.profiles(id), created_at timestamptz not null default now()
);
create table rm.reports (
  id uuid primary key, project_id uuid not null references rm.projects(id),
  user_id uuid not null references rm.profiles(id),
  tipo text not null, params jsonb not null, file_id uuid references rm.files(id),
  units text not null default 'SI (m, m², un)', created_at timestamptz not null default now()
);

-- Histórico genérico (mesma forma que o refHistory atual)
create table rm.history (
  id uuid primary key, entity text not null, entity_id uuid not null, rev int not null,
  user_id uuid references rm.profiles(id), device_id text, at timestamptz not null default now(),
  action text not null, changes jsonb not null default '{}', reason text not null default ''
);
create index on rm.history (entity, entity_id, at);

-- Sincronização
create table rm.sync_ops (                         -- idempotência: a mesma operação nunca é aplicada 2 vezes
  op_id uuid primary key, user_id uuid not null, applied_at timestamptz not null default now(),
  result jsonb not null
);
create table rm.change_log (                       -- cursor para "o que mudou desde…"
  seq bigserial primary key, entity text not null, entity_id uuid not null, rev int not null,
  project_id uuid, at timestamptz not null default now()
);
```

## 4. Permissões (Row Level Security)

```sql
alter table rm.measurements enable row level security;
create function rm.can_read(p uuid) returns boolean language sql stable as $$
  select exists (select 1 from rm.project_members m where m.project_id = p and m.user_id = auth.uid())
$$;
create function rm.can_write(p uuid) returns boolean language sql stable as $$
  select exists (select 1 from rm.project_members m where m.project_id = p and m.user_id = auth.uid()
                 and m.role in ('dono','editor'))
$$;
create policy ler     on rm.measurements for select using (rm.can_read(project_id));
create policy inserir on rm.measurements for insert with check (rm.can_write(project_id) and user_id = auth.uid());
create policy alterar on rm.measurements for update using (rm.can_write(project_id));
-- sem política de DELETE: eliminação = deleted_at
```

Mesmo padrão para `gps_tracks`, `files`, `reports`, `projects`. `pk_refs` e `road_axes`: leitura para todos os utilizadores autenticados da equipa; escrita de `pk_refs` pelo autor ou por um validador (decisão D2). `auth.uid()` é do Supabase; num PostgreSQL próprio é substituída por uma função equivalente que lê o utilizador do JWT.

## 5. Funções de sincronização (resumo)

| Função | Entrada | Comportamento |
|---|---|---|
| `rm.sync_push(ops jsonb)` | lista de `{op_id, entity, id, base_rev, data}` | por operação: se `op_id` existe → devolve o resultado guardado; se `base_rev` = `rev` atual → aplica, `rev+1`, histórico, `change_log`; senão → `conflito` com a versão do servidor. Transação por operação |
| `rm.sync_pull(since bigint)` | cursor | registos alterados com `seq > since` nos projetos acessíveis + novo cursor |

## 6. Correspondência com o IndexedDB atual

| IndexedDB | PostGIS | Notas de migração |
|---|---|---|
| `roadmeasure-pk.refs` | `rm.pk_refs` | `lon/lat` → `geom`; `user` (texto) → `user_id` do utilizador que fizer o envio, texto original guardado em `notes`/histórico |
| `roadmeasure-pk.refHistory` | `rm.history` (`entity='pk_ref'`) | Mesma estrutura |
| `roadmeasure-pk.datasets/markers/axes` | `rm.pk_datasets/pk_markers/pk_axes` | Direto |
| `roadmeasure-measure.measurements` | `rm.measurements` | Sem projeto → projeto “Sem projeto” do utilizador; `rev = 1` |
| `public/data/rrn.geojson` | `rm.roads` + `rm.road_axes` | Importação por script (`scripts/build-rrn.mjs` já lê o shapefile) |

## 7. Volume estimado

| Dados | Tamanho aproximado |
|---|---|
| RRN (≈ 4 000 troços simplificados) | 15–30 MB com índices |
| 1 000 referências PK + histórico | < 1 MB |
| 10 000 medições (linhas/áreas) | ≈ 5–10 MB |
| Percurso de 1 h de carro (1 ponto/s, 3 600 pontos) | ≈ 0,1 MB na base (trajetória simplificada) + ≈ 0,1 MB comprimido no Storage |
| Mesmo percurso guardado ponto a ponto na base | ≈ 0,5 MB (linhas + índice) |

Valores estimados por cálculo (tamanho de linha + índice), **não medidos** — a confirmar na Etapa 3 com dados reais.

## 8. Exportação e recuperação

- `pg_dump` completo (esquema `rm` + `auth.users` quando permitido) agendado no GitHub Actions para um repositório privado, ou executado manualmente.
- Exportação de projeto em GeoJSON + CSV a partir da app (sem depender do fornecedor).
- O modelo usa só PostgreSQL/PostGIS padrão: restaura-se em qualquer servidor com `pg_restore`.

## Calibrações de PK (migração 0013)

`rm.pk_calibrations`: um registo por alteração (confirmação, correção, validação, reversão, reposição), ligado a `rm.pk_refs`. Só se acrescenta: um gatilho recusa alterar ou apagar, e a aplicação só chega lá por `rm.pk_calib_push` (repetir não duplica) e `rm.pk_calib_pull` (por ordem de chegada, `seq`).

| Tipo de PK | Onde está |
|---|---|
| Original | Conjuntos importados, no aparelho (`datasets`, `axes`, `markers`, `files` em `roadmeasure-pk`). Nunca é alterado |
| Confirmado no terreno | `refs` no aparelho, `rm.pk_refs` na base central |
| Estimado e recalibrado | Não se guardam como dados: são calculados a partir dos dois anteriores. O histórico guarda o valor antes e depois, o troço, o método e as referências usadas |

## Conjuntos de PK partilhados (migração 0014)

`rm.shared_datasets`: projeto, conjunto, resumo, quem partilhou e quando, e quem retirou e quando. Os dados estão no contentor privado `conjuntos-pk`, em `<projeto>/<conjunto>.json.gz`. As permissões do ficheiro vêm de `rm.dataset_file_ok`.

## Produção de sinalização horizontal (migração 0015)

- `paint_catalog` (versão atual) e `paint_catalog_versions` (todas); `paint_images` por SHA-256; `catalog_managers`.
- `prod_settings` e `prod_functions`: passos e funções por empreitada.
- `prod_docs`: folha ou diário; `prod_lines`: medições, com `area_m2` calculada pela base (fator × quantidade); `prod_links`: folhas de cada diário.
- `prod_revisions`, `prod_events`, `prod_approvals`: só aceitam acrescentos.

A migração 0016 só cria versões novas de 24 elementos do catálogo, com os códigos do RST.

A migração 0017 só cria versões novas de 31 elementos, com os fatores da folha de medições da empresa.

## Documentos do projeto e cargos (migrações 0022 e 0023)

- `project_docs` (lista de preços e auto), `project_doc_revisions` (só acrescentos) e `project_files` (ficheiro original).
- `company_roles`: um cargo por conta (administrador, coordenador, utilizador). Sem administrador, os cargos não contam.
- `company_role_log`: quem mudou que cargo e quando; só acrescentos.
- `personal_projects`: o "Projeto local" de cada pessoa, que o administrador não vê.
- `rm.role_of(projeto, pessoa)` junta o cargo e o papel no projeto; é o que as regras de acesso usam.

Regras e permissões: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).
