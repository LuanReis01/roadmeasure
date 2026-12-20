# Cópias de segurança da base central

Workflow: `.github/workflows/backup.yml`. Gratuito: GitHub Actions num repositório público, sem serviços pagos.

## O que corre todos os dias (03:17 UTC)

| Tarefa | O que faz | Precisa de |
|---|---|---|
| **ensaio** | Cria uma base vazia com as migrações reais, mete dados fictícios, faz a cópia, repõe-na noutra base vazia e confirma que as contagens são iguais em todas as tabelas. Corre também a cada alteração de `db/`. | nada |
| **manter-ativo** | Pedido leve à base central com a chave **pública**, para reduzir o risco de pausa do plano gratuito do Supabase (pausa após ~7 dias sem atividade). | variáveis já existentes (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) |
| **copia** | Copia os dados reais (esquema `rm` + utilizadores), **verifica por restauro** numa base vazia, **cifra** (AES-256) e guarda 30 dias como artefacto da execução. | 2 segredos (abaixo) |

Sem os segredos, a tarefa **copia** é saltada com um aviso. Nada falha.

## Ativar a cópia real (só o dono do repositório)

No GitHub: repositório → **Settings → Secrets and variables → Actions → New repository secret**:

1. **`SUPABASE_DB_URL`**: no Supabase, botão **Connect** → *Session pooler*, copiar a ligação (`postgresql://postgres.<projeto>:[PASSWORD]@aws-…pooler.supabase.com:5432/postgres`) e substituir `[PASSWORD]` pela palavra-passe da base de dados.
   - Usar o *Session pooler* e não a ligação direta: o GitHub Actions não tem IPv6.
   - A palavra-passe fica só neste segredo cifrado do GitHub. Não a escreva no chat nem em ficheiros.
2. **`BACKUP_PASSPHRASE`**: uma frase longa à sua escolha, guardada num gestor de palavras-passe. **Sem ela não é possível abrir as cópias.**

Depois: **Actions → Cópia de segurança → Run workflow**. A execução deve terminar a verde, com o artefacto `roadmeasure-copia-AAAAMMDD-HHMM`.

> Os artefactos de um repositório público podem ser descarregados por qualquer pessoa com conta GitHub. Por isso a cópia é **sempre cifrada** antes de sair da máquina do GitHub.

## O que a cópia inclui (e o que não inclui)

- **Inclui:** todos os dados do esquema `rm` (projetos, membros, medições, percursos, referências PK, histórico, registo de alterações e conjuntos de PK) e a lista de utilizadores (id, e-mail, nome).
- **Não inclui:**
  - palavras-passe (ficam no Supabase Auth);
  - os ficheiros brutos dos percursos GPS no Storage (`gps-percursos`). Os percursos processados estão na base; os ficheiros brutos também ficam no dispositivo de quem gravou;
  - a RRN (dados públicos, recriam-se com `npm run data:rrn`).
- O **esquema** não é copiado: recria-se com `db/migrations` (versão do repositório).

## Recuperar (desastre)

1. Descarregar o artefacto e decifrar:
   ```bash
   gpg --decrypt roadmeasure-copia-….tar.gz.gpg > copia.tar.gz
   tar -xzf copia.tar.gz -C copia
   ```
2. Projeto Supabase novo → SQL Editor → aplicar todas as migrações de `db/migrations`, por ordem (como em `docs/SUPABASE_INSTALACAO.md`).
3. Recriar os utilizadores **com os mesmos ids**: Auth → convidar ou criar pelo painel (ou API de administração com `id`), usando `utilizadores.csv`.
4. Repor os dados (cliente PostgreSQL 17):
   ```bash
   db/backup/repor.sh "<ligação Session pooler do projeto novo>" copia --sem-utilizadores
   ```
   O script esvazia primeiro o que as migrações preencheram (catálogo de pinturas) e recusa-se a correr se a base já tiver projetos.
   Termina com "Restauro verificado: contagens iguais" ou falha a indicar a tabela com diferenças.
5. Atualizar `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (variáveis do GitHub) e publicar de novo.

Os dados de cada dispositivo continuam também guardados localmente (IndexedDB) até serem enviados: o que estiver por enviar não se perde se a base central falhar.

## Estado (2026-12-20)

- Ensaio de cópia e restauro: automático no CI. **Falhou de 18 a 20/12/2026**: desde a migração 0015 as próprias migrações preenchem o catálogo de pinturas, e a reposição encontrava registos repetidos. Corrigido a 20/12/2026 (`db/backup/esvaziar.sql`).
- Pedido diário: testado a partir deste computador (`auth/v1/health` → 200; consulta anónima à base → 401, o esperado sem sessão).
- **Cópia real: por ativar.** Faltam os 2 segredos. Não foi testada contra a base real.
