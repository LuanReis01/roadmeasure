# RoadMeasure — Plano de infraestrutura cloud gratuita (Etapa 2)

Data: 2026-12-12 · Estado: **análise — nenhum serviço foi ativado, nenhuma conta foi criada.**
Limites consultados nas páginas oficiais em 2026-12-12 (fontes no fim). Os fornecedores mudam os planos gratuitos: **confirmar antes de ativar**.

## 1. Pressupostos de utilização

Equipa de 2–10 colegas; uso de trabalho (dias úteis); medições, referências PK, alguns percursos GPS e fotografias. Sem utilização pública.

## 2. Comparação dos serviços

### 2.1 Alojamento da aplicação (ficheiros estáticos)

| | Cloudflare Pages (Free) |
|---|---|
| Largura de banda / pedidos estáticos | Ilimitados (página oficial do produto) |
| Builds | 500 por mês, 1 de cada vez, máx. 20 min |
| HTTPS / domínio próprio | Sim (100 domínios por projeto) |
| Adequação | ✅ Serve a app e o `rrn.geojson` (11,5 MB) sem consumir a quota da base de dados |
| Migração | Trivial — são ficheiros de `npm run build` (qualquer servidor web) |

### 2.2 Execução de código no servidor

| | Cloudflare Workers (Free) |
|---|---|
| Pedidos | 100 000 por dia (erro 1027 acima disso) |
| CPU | 10 ms por pedido |
| Node.js / Fastify | **Não executa Fastify** |
| Adequação | ❌ Não é necessário na 1.ª fase (ver Arquitetura §2.1). Útil só para tarefas pequenas (ex. proxy de mosaicos) |

### 2.3 Base de dados PostgreSQL + PostGIS

| | Supabase Free | Neon Free |
|---|---|---|
| PostGIS | ✅ (extensão) | ✅ (3.3–3.6 conforme versão PG) |
| Espaço | 500 MB por projeto | 1 GB por projeto (20 GB no total) |
| Projetos | 2 | 100 |
| Computação | Instância partilhada; **pausa após 1 semana sem atividade** | 100 CU-hora/mês por projeto; desliga quando inativo e arranca no pedido seguinte |
| Tráfego | 5 GB + 5 GB em cache por mês (por organização) | 5 GB por mês |
| Ao exceder | Limites do plano | Escritas que aumentam o espaço falham; computação suspensa até ao mês seguinte; dados não são apagados; **sem cobrança** |
| Autenticação | ✅ Supabase Auth, 50 000 utilizadores ativos/mês | ❌ (precisa de outro serviço) |
| Ficheiros | ✅ Storage 1 GB | ❌ |
| API HTTP + permissões por linha (RLS) | ✅ incluídas | ❌ (precisaria de servidor próprio) |
| Backups automáticos | ❌ **não incluídos no Free** (segundo a tabela de preços) | Histórico de restauro limitado (confirmar) |

### 2.4 Armazenamento de ficheiros

| | Supabase Storage (Free) | Cloudflare R2 (Free) |
|---|---|---|
| Espaço | 1 GB | 10 GB-mês |
| Operações | — | 1 M escrita (classe A) + 10 M leitura (classe B) por mês |
| Integração com permissões da base | ✅ mesmas regras (RLS) | ❌ precisa de código próprio para assinar URLs |
| Risco de custo | Nenhum no Free | R2 exige ativação de faturação na conta Cloudflare (confirmar) — **não recomendado sem autorização** |

### 2.5 Código e backups

| | GitHub (Free) |
|---|---|
| Repositórios privados | ✅ |
| GitHub Actions | Minutos gratuitos por mês em repositórios privados (confirmar quota atual na conta) |
| Uso | Código-fonte; tarefa agendada de `pg_dump` da base (backup que o Supabase Free não oferece) |

## 3. Combinação recomendada (custo 0 €)

| Componente | Serviço | Porquê |
|---|---|---|
| App (PWA) | **Cloudflare Pages** | Ilimitado em tráfego; o ficheiro da RRN não pesa na quota da base |
| Base + PostGIS + autenticação + permissões + ficheiros | **Supabase Free** (1 projeto) | Um só serviço cobre 4 necessidades; sem servidor próprio |
| Código + backup diário da base | **GitHub privado + Actions** | Compensa a falta de backups no Supabase Free |
| Plano B da base | Neon Free (só PostgreSQL) ou servidor próprio com Docker | Restauro direto do `pg_dump` |

**Não necessários agora:** Cloudflare Workers, R2, MinIO (só se houver servidor próprio).

## 4. Capacidade face aos limites

| Recurso | Limite | Consumo estimado (5 utilizadores) | Folga |
|---|---|---|---|
| Base de dados | 500 MB | RRN 15–30 MB + medições/PK < 20 MB/ano | Muitos anos |
| Percursos GPS (trajetória simplificada na base) | idem | ≈ 0,1 MB por hora gravada | ≈ 4 000 h de gravação |
| Storage | 1 GB | Percursos brutos ≈ 0,1 MB/h; fotografias ≈ 0,3 MB cada (comprimidas no telemóvel) | ≈ 3 000 fotografias — **é o primeiro limite a ser atingido** |
| Tráfego da base | 5 GB/mês | Sincronização de texto/geometria: dezenas de MB/mês | Folgado (a RRN vem do Pages) |
| Utilizadores | 50 000 MAU | 2–10 | Folgado |
| Inatividade | Pausa após 7 dias | Férias/paragens | **Risco** — ver §6 |

Estimativas por cálculo; a validar com dados reais na Etapa 3.

## 5. Fontes cartográficas e de dados

| Fonte | Licença | Cobertura | Atualização | Limitações |
|---|---|---|---|---|
| DGT — Ortos 2021 (WMS) | Sem restrições declaradas; atribuição DGT | Continente | Edições periódicas (2021) | Sem SLA; imagem datada |
| DGT — OrtoSat 2023 (WMS) | Idem | Continente | 2023 | Idem |
| OpenFreeMap (vetorial OSM) | Dados ODbL (atribuição obrigatória); serviço gratuito | Mundial | Frequente | Sem SLA; uso razoável; pode ser auto-alojado |
| Mosaicos `tile.openstreetmap.org` | ODbL + política de uso | Mundial | Contínua | **Proibido uso intensivo** e descarga em massa — não usar como base da app |
| Rede Rodoviária Nacional (IP, dados.gov.pt) | CC-BY 4.0 | Rede da IP | Irregular | **Não tem PK**; troços sem ordem nem sentido |
| OpenStreetMap (dados de estradas) | ODbL | Mundial | Contínua | Tem `ref` das estradas, sem PK oficiais; obrigação de partilha de bases derivadas (ODbL) se distribuídas |
| Nominatim público | ODbL + política de uso | Mundial | Contínua | Máx. 1 pedido/s, sem autocompletar |
| IPKm (IP) | — | — | — | **Sem API pública**: só consulta manual |

Cartografia própria futura: gerar mosaicos vetoriais (Planetiler → PMTiles) e servi-los como ficheiros estáticos (Pages ou outro armazenamento), removendo a dependência do OpenFreeMap.

## 6. Problemas dos planos gratuitos e alternativas

| Problema | Impacto | Mitigação |
|---|---|---|
| Supabase pausa o projeto após 7 dias sem atividade | App sem servidor até reativação manual; **dados locais continuam a funcionar** (local primeiro) | Tarefa agendada (GitHub Actions) que faz um pedido leve diário + o backup diário; reativação no painel |
| Supabase Free sem backups automáticos | Perda de dados em caso de erro | `pg_dump` diário para GitHub privado (Etapa 3) |
| Sem SLA em nenhum serviço gratuito | Indisponibilidades | Local primeiro; restauro noutro fornecedor documentado |
| Storage 1 GB | Fotografias | Compressão no cliente; plano B: servidor próprio (MinIO) ou passar a plano pago **só com autorização** |
| Limites mudam sem aviso | Imprevisível | Rever limites a cada etapa; nenhum serviço com cartão associado |

**Alternativa sem cloud:** um computador da equipa (ou servidor interno) com Docker: PostgreSQL + PostGIS + MinIO + a mesma app estática. Custo 0 €, mas disponibilidade, cópias de segurança e acesso HTTPS externo ficam a cargo da equipa.

## 7. Migração entre fornecedores

| De → Para | Como |
|---|---|
| Supabase → Neon / servidor próprio | `pg_dump` / `pg_restore`; substituir `auth.uid()` pela função equivalente; Auth: exportar utilizadores ou pedir nova palavra-passe |
| Cloudflare Pages → qualquer servidor web | Copiar `apps/web/dist` |
| Supabase Storage → MinIO / R2 | Ferramenta compatível com S3 (cópia de ficheiros) + atualizar caminhos em `rm.files` |

## Fontes

- [Supabase — Pricing](https://supabase.com/pricing) · [Egress](https://supabase.com/kb/faqs/platform/egress-cost) · [Limite de 0,5 GB](https://supabase.com/changelog/33121-relaxing-database-size-limit-on-free-plan-0-5-gb-database-size-per-project) · [PostGIS](https://supabase.com/docs/guides/database/extensions/postgis) · [Production checklist](https://supabase.com/docs/guides/deployment/going-into-prod)
- [Neon — Pricing](https://neon.com/pricing) · [Free plan limits](https://neon.com/faqs/free-plan-limits-and-quotas) · [PostGIS](https://neon.com/docs/extensions/postgis)
- [Cloudflare Workers — Limits](https://developers.cloudflare.com/workers/platform/limits/) · [Workers — Pricing (R2)](https://developers.cloudflare.com/workers/platform/pricing/) · [Pages — Limits](https://developers.cloudflare.com/pages/platform/limits/) · [Cloudflare Pages](https://pages.cloudflare.com/)
