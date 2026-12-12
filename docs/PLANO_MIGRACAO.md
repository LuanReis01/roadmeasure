# RoadMeasure — Plano de migração de dados (Etapa 2)

Data: 2026-12-12 · Estado: **plano — nenhuma migração foi executada.**

## 1. Regras

1. **Nada é apagado.** Cada migração acrescenta; os dados de origem ficam intactos até o utilizador confirmar que o servidor os tem.
2. **Cópia antes de migrar:** exportação automática (JSON) do IndexedDB para um ficheiro descarregado pelo utilizador antes de cada migração local.
3. **Migrações versionadas e repetíveis:** Dexie `version(n).upgrade()` no cliente; ficheiros SQL numerados (`db/migrations/0001_*.sql`) no servidor, aplicados por ordem, nunca editados depois de aplicados.
4. **Idempotência:** enviar os mesmos dados duas vezes não duplica (UUID + `op_id`).
5. **Verificação:** contagens e somas (comprimentos, áreas) iguais antes e depois, com teste automático.
6. **Reversível:** cada etapa tem procedimento de recuo.

## 2. Fases

### M1 — Uniformizar o modelo local (sem servidor)

| Base | Alteração | Migração Dexie |
|---|---|---|
| `roadmeasure-measure` v1 → v2 | + `projectId`, `userId`, `rev`, `deviceId`, `deletedAt`; tabela `history`; novos tipos `distancia` e `percurso`; tabela `outbox` | `upgrade`: todas as medições existentes → projeto local “Sem projeto”, `rev = 1`, utilizador = utilizador declarado atual, entrada de histórico “migrada” |
| nova `roadmeasure-tracks` (ou tabela na v2) | percursos GPS: cabeçalho + pontos (gravados ponto a ponto) | nova, sem dados a migrar |
| `roadmeasure-pk` v2 → v3 | + `outbox`; `classification` explícita nas referências | `upgrade`: referências existentes → `observado` |

**Recuo:** o Dexie não permite descer de versão; por isso, antes de M1 é descarregada a cópia JSON (regra 2) e existe um importador dessa cópia.
**Teste:** abrir uma base v1 com dados de teste, migrar, verificar contagens, quantidades e histórico (padrão já usado em `apps/web/test/pkrefs.test.ts` para a migração PK v1 → v2).

### M2 — Criar a base central (vazia)

1. Criar o projeto Supabase (**ação do utilizador**: criar conta — o agente não cria contas).
2. Aplicar `db/migrations/0001_schema.sql` (modelo de [MODELO_DADOS_POSTGIS.md](MODELO_DADOS_POSTGIS.md)), `0002_rls.sql`, `0003_sync.sql`.
3. Importar estradas e eixos da RRN (`scripts/` já lê o shapefile oficial).
4. Testes SQL: permissões (utilizador A não lê projeto de B), sincronização (idempotência, conflitos).

**Recuo:** apagar o projeto Supabase (sem dados de utilizadores ainda).

### M3 — Primeiro envio dos dados locais

1. O utilizador inicia sessão; o dispositivo associa o `deviceId` à conta.
2. A app mostra o resumo: “N medições, M referências PK, K percursos serão enviados”.
3. Envio pela fila (`outbox`) — cada registo só fica marcado “sincronizado” após confirmação do servidor.
4. Referências PK com o mesmo `id` enviadas por vários colegas (pacotes de sincronização já trocados) são reconhecidas como o mesmo registo; diferenças → conflito para decisão (nunca sobrescrita silenciosa).
5. Relatório final: enviados, já existentes, conflitos, erros.

**Recuo:** os dados locais não são apagados; basta desligar a sincronização.

### M4 — Funcionamento normal

Servidor = fonte de verdade para dados sincronizados; IndexedDB = cópia de trabalho + fila. A eliminação local de dados já sincronizados só acontece por ação explícita (“libertar espaço”) e só para registos confirmados.

## 3. Mapeamento de campos

Ver [MODELO_DADOS_POSTGIS.md §6](MODELO_DADOS_POSTGIS.md#6-correspondência-com-o-indexeddb-atual). Pontos de atenção:

| Campo | Situação | Tratamento |
|---|---|---|
| `user` (texto livre) nas referências PK | Pode não corresponder a uma conta | Fica no histórico; `user_id` = quem envia; texto original preservado |
| Referências “oficiais” importadas | Exigem entidade e referência | Restrição `check` na base; registos sem esses campos passam a `observado`, com aviso |
| Medições sem estrada/PK | Normal | Campos nulos |
| Coordenadas | `lon/lat` WGS84 | `ST_SetSRID(ST_MakePoint(lon, lat), 4326)` |

## 4. Riscos

| Risco | Mitigação |
|---|---|
| Navegador apaga o IndexedDB antes do primeiro envio | `navigator.storage.persist()` + cópia JSON antes de M1 |
| Interrupção a meio do envio | Fila com `op_id`; retoma sem duplicar |
| Dois colegas com versões diferentes da mesma referência | Conflito explícito (lógica já existente nos pacotes PK) |
| Limite de 500 MB atingido | Monitorização no painel; percursos brutos no Storage |
