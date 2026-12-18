# RoadMeasure — Arquitetura recomendada (Etapa 2)

Data: 2026-12-12 · Estado: **proposta para aprovação** — nada foi implementado nem ativado.
Base: [AUDITORIA_ESTADO_ATUAL.md](AUDITORIA_ESTADO_ATUAL.md).

## 1. Princípios

1. **O cálculo é do RoadMeasure.** PK, medições, quantidades e validações correm no pacote `@roadmeasure/geo` (TypeScript puro), igual no navegador e no servidor. Nenhum serviço externo calcula.
2. **Local primeiro.** Cada alteração é gravada no IndexedDB antes de qualquer rede. O servidor é a fonte de verdade **depois de confirmar** a gravação.
3. **Fornecedores substituíveis.** Mapas = configuração; base de dados = PostgreSQL/PostGIS padrão (sem funcionalidades exclusivas de um fornecedor na lógica de negócio); alojamento = ficheiros estáticos.
4. **Custo zero obrigatório.** Só planos gratuitos, sem cartão de crédito associado, para que não possa haver cobrança automática.
5. **Etapas pequenas e reversíveis**, cada uma com testes.

## 2. Vista geral

```
┌──────────────── Navegador / telemóvel (PWA) ─────────────────┐
│ React + TypeScript (apps/web — já existe)                     │
│  mapa: MapLibre GL (já existe) ── fontes: DGT, OpenFreeMap,   │
│        RRN própria; adaptador = basemaps.ts                   │
│  @roadmeasure/geo: geodesia, PT-TM06, PK, medições (já existe)│
│  IndexedDB (Dexie): dados locais + fila de sincronização      │
│  Service worker: app offline (novo)                           │
└──────────────┬────────────────────────────────────────────────┘
               │ HTTPS · JWT do utilizador
┌──────────────▼────────────────────────────────────────────────┐
│ Supabase (plano Free) — recomendado na 1.ª fase               │
│  Auth (contas individuais, JWT)                               │
│  PostgreSQL + PostGIS  ← fonte de verdade                     │
│    · Row Level Security por projeto                           │
│    · funções SQL de sincronização (push/pull) — portáveis     │
│  Storage: ficheiros (fotografias, percursos GPS brutos, PDF)  │
└───────────────────────────────────────────────────────────────┘
┌───────────────────────────────────────────────────────────────┐
│ Cloudflare Workers (Free) — ficheiros estáticos da app e      │
│ envio de notificações push (apps/push, só /api/*)             │
│ GitHub (privado) — código + backup agendado da base (pg_dump) │
└───────────────────────────────────────────────────────────────┘
```

### 2.1 Porque não um servidor Fastify já na 1.ª fase

O pedido indica Node.js + Fastify. A análise mostra:

- **Cloudflare Workers não executa Fastify** (ambiente próprio, não Node completo; 10 ms de CPU por pedido no plano gratuito).
- Os alojamentos Node gratuitos que existem desligam o servidor por inatividade ou mudam de condições; nenhum foi encontrado com garantia de funcionamento contínuo sem cartão de crédito.
- As operações necessárias (autenticação, permissões, leitura/escrita, sincronização) **são resolvidas pelo PostgreSQL** com Row Level Security e funções SQL, que o Supabase expõe por HTTPS sem servidor próprio.

**Proposta:** não criar o servidor Fastify agora. A lógica de sincronização fica em **funções SQL padrão** (PL/pgSQL), que correm em qualquer PostgreSQL. Quando houver servidor próprio (ou necessidade comprovada, ex. geração de PDF no servidor), cria-se `apps/api` em Fastify que chama as mesmas funções — sem reescrever o modelo de dados.
Esta é uma **decisão a aprovar** (secção 7).

### 2.2 Onde corre cada coisa

| Função | Onde | Notas |
|---|---|---|
| Desenho, medições, PK calculados | Navegador (`@roadmeasure/geo`) | Já existe; funciona offline |
| Validação de referências PK | Navegador + reverificação opcional no servidor | O mesmo código TS pode correr num script de verificação |
| Percurso GPS (gravação, filtros) | Navegador | Grava no IndexedDB ponto a ponto |
| Armazenamento definitivo | PostgreSQL/PostGIS | Após confirmação do servidor |
| Autenticação | Supabase Auth | E-mail + palavra-passe ou ligação mágica |
| Permissões | RLS no PostgreSQL | Por projeto (dono/editor/leitor) |
| Ficheiros | Supabase Storage | Políticas iguais às da base |
| Relatórios PDF/Excel | Navegador (bibliotecas livres) | Sem servidor; guardados no Storage se o utilizador quiser |
| Mapas base | DGT WMS, OpenFreeMap | Sem chave; substituíveis |
| Rede RRN | Ficheiro estático (como hoje) e tabela `road_axes` | Ficheiro para o mapa; tabela para consultas no servidor |

## 3. Cartografia

- **Biblioteca:** MapLibre GL JS (já em uso, BSD-3).
- **Fontes:** DGT (ortos 2021, satélite 2023; sem custos declarados, atribuição DGT), OpenFreeMap (OSM, ODbL), RRN da IP (CC-BY 4.0). Comparação de fontes em [PLANO_CLOUD_GRATUITA.md §5](PLANO_CLOUD_GRATUITA.md).
- **Adaptador:** as fontes já são configuração (`basemaps.ts`). As camadas de dados usam a API MapLibre; uma interface de abstração completa só se justifica se houver troca efetiva de biblioteca — fica registada como opção, não como tarefa.
- **Uso responsável:** cache local limitada por área e por zoom; nada de descarregamentos em massa dos servidores públicos. Possibilidade futura: alojar mosaicos próprios (PMTiles num armazenamento de objetos).
- **ArcGIS:** só a página experimental, desligada por omissão. Não é dependência de execução; recomenda-se isolar o pacote `@arcgis/core` (ver auditoria §5).

## 4. Motor de PK

Mantém-se integralmente (`linref.ts`, `pkrefs.ts`). Alterações previstas só nos **dados**:

| Tipo | Origem | Guardado como |
|---|---|---|
| Observado | Utilizador (IPKm, marco) | `pk_refs` com `classification = 'observado'` |
| Calculado | Motor RoadMeasure | **Não é guardado como verdade**; recalculado a partir das referências (pode ser guardado em cache com a versão das referências usadas) |
| Oficial | Só com fonte institucional/documental | `pk_refs` ou `pk_datasets` com `classification = 'oficial'`, entidade e referência documental obrigatórias |

Pendente no motor (independente da cloud): calibração através de rotundas e descontinuidades.

## 5. Medições

| Tipo | Estado | Cálculo |
|---|---|---|
| Linear | Existe | Soma geodésica dos segmentos (GRS80) |
| Área | Existe | Área e perímetro geodésicos |
| Contagem de pontos | Existe | Unidades |
| **Distância entre dois pontos** (novo) | A criar | Geodésica direta (Karney) — distinta da distância ao longo da estrada |
| **Percurso GPS** (novo) | A criar | Soma dos segmentos **válidos** da trajetória, depois dos filtros |

### 5.1 Percurso GPS — desenho técnico

```
watchPosition ─► filtro ─► IndexedDB (ponto a ponto, imediato) ─► mapa (trajetória em tempo real)
                   │
                   ├─ precisão > limite (ex.: 15 m a pé, 25 m de carro) → "impreciso" (guardado, não conta)
                   ├─ duplicado (mesma posição/tempo) → descartado
                   ├─ distância < mínimo (ex.: 2 m a pé, 5 m de carro) → não regista
                   ├─ velocidade implícita > máximo (ex.: 15 km/h a pé, 180 km/h de carro) → "salto" (não conta)
                   └─ intervalo sem posições > X s → "perda de sinal" (lacuna marcada; não se une com reta)
```

- Todos os pontos recebidos ficam guardados com a sua classificação; só os **válidos** entram na distância. O utilizador pode rever, eliminar, mover ou acrescentar pontos e o total é recalculado.
- Estados: a gravar → em pausa → terminado (ou **incompleto**, se a app foi interrompida: retoma-se ao reabrir).
- Parâmetros configuráveis por modo (intervalo, distância mínima, precisão máxima, velocidade máxima). Os valores acima são **propostas iniciais**, a validar em campo.
- Limitação conhecida: em iOS a gravação com o ecrã bloqueado/app em segundo plano não é garantida por uma app web — documentar e avisar o utilizador (manter ecrã ligado via Wake Lock API quando suportada).

## 6. Sincronização (local ↔ servidor)

Baseada no que já funciona nos pacotes de PK (`rev`, `deviceId`, histórico, conflitos):

1. Cada registo tem `id` UUID gerado no cliente, `rev`, `updated_at`, `device_id`.
2. Cada alteração local cria uma **operação** na fila (`outbox`) com `op_id` UUID.
3. **Envio (push):** a função `sync_push(ops)` aplica cada operação só se `rev` base = `rev` no servidor; caso contrário devolve **conflito** (nada é sobrescrito). `op_id` já aplicado → devolve o mesmo resultado (idempotente, sem duplicados).
4. A operação só sai da fila e o registo só passa a “sincronizado” quando o servidor **confirma**.
5. **Receção (pull):** `sync_pull(desde)` devolve as alterações dos projetos a que o utilizador tem acesso desde o último cursor.
6. Conflitos ficam visíveis ao utilizador (como hoje nas referências PK) com “manter a minha / usar a recebida / juntar”.
7. Nunca se apaga fisicamente: eliminação = `deleted_at` + histórico.

## 7. Decisões pedidas ao cliente

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Backend na 1.ª fase: Supabase (sem servidor próprio) vs. Fastify alojado | Supabase + funções SQL; Fastify mais tarde se necessário |
| D2 | Referências PK partilhadas por toda a equipa ou por projeto | Partilhadas por toda a equipa (como hoje), com autoria |
| D3 | Pontos brutos dos percursos: base de dados vs. ficheiro no Storage | Ficheiro comprimido no Storage + trajetória simplificada na base (ver plano cloud §4) |
| D4 | Isolar ou remover `@arcgis/core` | Isolar num pacote separado até decisão sobre o estudo ArcGIS |
| D5 | Criar repositório GitHub privado (conta do cliente) | Sim, antes da Etapa 3 |

## 8. Documentos relacionados

[MODELO_DADOS_POSTGIS.md](MODELO_DADOS_POSTGIS.md) · [PLANO_CLOUD_GRATUITA.md](PLANO_CLOUD_GRATUITA.md) · [CUSTOS_E_LICENCAS.md](CUSTOS_E_LICENCAS.md) · [PLANO_MIGRACAO.md](PLANO_MIGRACAO.md) · [PLANO_IMPLEMENTACAO.md](PLANO_IMPLEMENTACAO.md)
