# RoadMeasure

Levantamento, medição e quantificação de sinalização rodoviária horizontal e vertical em Portugal.

**Estado:** v0.11.0 — **entrega desta fase: [docs/ENTREGA.md](docs/ENTREGA.md)**. Medições, percurso GPS, referências PK (com marcos do OpenStreetMap como fonte não oficial), base central (Supabase) com projetos partilhados e sincronização, uso sem rede (aplicação instalável) e relatórios PDF/Excel e cópias de segurança diárias. Progresso e registos: [docs/PLANO_IMPLEMENTACAO.md](docs/PLANO_IMPLEMENTACAO.md) · testes manuais: [docs/GUIA_TESTES.md](docs/GUIA_TESTES.md).

**Aplicação publicada (para telemóvel):** https://roadmeasure.engluanreis.workers.dev/ (antigo: https://luanreis01.github.io/roadmeasure/) — atualizada automaticamente a cada envio para o ramo `main` (GitHub Actions → GitHub Pages; [.github/workflows/pages.yml](.github/workflows/pages.yml)).

## Requisitos

- Node.js ≥ 22 (instalado em `%USERPROFILE%\.roadmeasure-tools\node-v22.24.0-win-x64`; acrescentar ao `PATH`)

## Comandos

```powershell
npm install          # dependências
npm run dev          # servidor de desenvolvimento em http://localhost:5173
npm test             # testes automatizados (Vitest)
npm run typecheck    # verificação de tipos
npm run build        # build de produção (apps/web/dist)
npm run data:rrn     # regenera a camada oficial da Rede Rodoviária Nacional (IP)
npm run data:osm-pk  # atualiza os marcos quilométricos do OpenStreetMap (fonte não oficial)
node scripts/build-pk-sample.mjs A25   # ficheiros de PK de EXEMPLO (fictícios) em docs/exemplos
```

## Medições

Botão **Medir** na barra à direita do mapa: Linha, 2 pontos (segue a estrada), Área, Contar, Percurso GPS. Clique para colocar pontos, arraste para mover, clique num ponto intermédio para inserir; Desfazer / Refazer / Apagar (Ctrl+Z / Ctrl+Y, Delete), Enter (concluir), Esc. Comprimentos e áreas são geodésicos (WGS84, GeographicLib). A lista, a largura da marca, o multiplicador, a medição **entre PK** e a exportação GeoJSON estão no separador **Medições** do painel lateral.

## PK (pontos quilométricos)

Os dados abertos da IP não têm PK. A app tem uma **base própria de referências observadas**:

1. No local, consulte o PK na app IPKm (ou num marco) e carregue em **PK** (barra à direita do mapa). A posição vem do GPS e pode ser ajustada no mapa ou introduzida à mão; antes de guardar é apresentado um resumo com verificações automáticas.
2. Com 2 ou mais referências válidas na mesma estrada, os PK intermédios são **calculados** a cada 100 m, ao longo do eixo oficial — sempre identificados como "calculado", nunca como observados, e **sem extrapolação** fora do intervalo entre referências.
3. Separador **PK** do painel lateral: cobertura por estrada, filtros, correção (com motivo e histórico), validação/rejeição (nada é apagado), exportação CSV/GeoJSON, importação e **pacotes de sincronização** entre utilizadores.

**Marcos do OpenStreetMap** (fonte **não oficial**, ≈ 1 665 km, sobretudo autoestradas): ligados por omissão em Camadas → PK. Basta registar **um** PK para a ferramenta recalcular os troços à volta (substitui o marco OSM do mesmo quilómetro e prolonga a cobertura). Ver [docs/INTEGRACOES.md](docs/INTEGRACOES.md) §11.

Continua disponível a importação de dados autorizados (painel **Camadas → Importar dados de PK…**, formato em [docs/INTEGRACOES.md](docs/INTEGRACOES.md#8-importação-de-dados-de-pk-fase-2)).

## Documentação

- [Plano técnico](docs/PLANO_TECNICO.md): arquitetura, bibliotecas, custos, riscos e funcionamento offline
- [Integrações externas](docs/INTEGRACOES.md): DGT, OpenFreeMap, Nominatim, IP, IPKm, Google e formato dos pacotes de sincronização de PK
- [Referências PK observadas](docs/PK_REFERENCIAS_RELATORIO.md): funcionamento, testes, limitações e critérios de aceitação
- [Entrega desta fase](docs/ENTREGA.md): o que está feito, uso no terreno, manutenção e pendências
- [Cópias de segurança](docs/COPIAS_SEGURANCA.md): ativação e recuperação

## Atribuições

Ortofotos © DGT · Rede Rodoviária Nacional © Infraestruturas de Portugal, S.A. (CC-BY 4.0) · Mapa © OpenFreeMap, © OpenMapTiles, dados © colaboradores do OpenStreetMap (ODbL) · Marcos PK © contribuidores OpenStreetMap (ODbL) · Pesquisa: Nominatim.
