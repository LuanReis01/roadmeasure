# Fase 1 — Estrutura e Mapa · Relatório

Data: 11/12/2026

## Conclusão do projeto total: ~10 %

(Fase 1 de 7. A Fase 1 está concluída, salvo a integração Google, que depende de uma decisão do cliente.)

## Funcionalidades implementadas

- Monorepo npm workspaces: `apps/web` (React 19 + TS + Vite 7 + Tailwind 4) e `packages/geo` (núcleo geoespacial partilhado).
- Mapa MapLibre GL 5 com navegação livre: zoom, rotação, inclinação (3D), escala métrica, atribuições.
- Três modos de mapa base: **Satélite**, **Híbrido** (imagem + estradas e nomes) e **Mapa** (cartográfico).
- Duas imagens oficiais DGT selecionáveis: Ortos2021 (25 cm) e OrtoSat2023.
- Camada oficial **Rede Rodoviária Nacional (IP)**, com cores por classe (A, IP, IC, EN, ER, ramos), rótulos, legenda e ativação/desativação.
- Ficha da estrada ao clicar: designação, categoria, distrito, gestão, estado, n.º de vias e coordenadas do ponto (WGS84, DMS, PT-TM06). O PK aparece como "Indisponível", sem valores inventados.
- Pesquisa unificada:
  - coordenadas decimais (ponto ou vírgula decimal), DMS (N/S/E/W/O) e PT-TM06 (explícito ou implícito);
  - estradas da rede oficial ("A 25", "N1" → EN1, "IP3"…): enquadra e realça a estrada;
  - localidades e moradas (Nominatim, limitado a Portugal).
- Barra inferior com as coordenadas do cursor em WGS84, DMS e PT-TM06, e o zoom.
- Vista partilhável por URL (`#mapa=zoom/lat/lon`).
- Preferências (modo, imagem, camadas) guardadas no browser.
- Interface responsiva: painel lateral fixo no computador e deslizante no telemóvel.
- Script de dados reprodutível `npm run data:rrn`.

## Funcionalidades testadas

| Teste | Método | Resultado |
|---|---|---|
| Conversões PT-TM06 ↔ WGS84 (origem, ida e volta < 1 mm, escala) | Vitest | ✅ |
| Interpretação de coordenadas (decimal, DMS, PT-TM06, rejeições) | Vitest | ✅ |
| Normalização/classificação de designações de estradas | Vitest | ✅ |
| Typecheck (geo + web) e build de produção | tsc / vite build | ✅ |
| Carregamento do mapa e da camada IP | Browser (1024×768) | ✅ |
| Ortofoto DGT 2021 a zoom 18 (Coimbra, EN1) | Browser | ✅ |
| Satélite DGT 2023 a zoom 17,5 (Lisboa) | Browser | ✅ |
| Clique numa estrada → ficha (EN1, Coimbra, Município, 2 vias) | Browser | ✅ |
| Pesquisa "a 25" → A25 enquadrada e realçada | Browser | ✅ |
| Pesquisa DMS → mapa centrado em 40,203306, −8,410306, com marcador | Browser | ✅ |
| Pesquisa "Mealhada" → resultados Nominatim | Browser | ✅ |
| Persistência das preferências | Browser (localStorage) | ✅ |
| Vista partilhável por URL após recarregar | Browser | ✅ (após correção) |
| Layout em telemóvel (375×812) | Browser (emulação) | ✅ |

**Testes automatizados: 17 aprovados, 0 reprovados.**

## Problemas encontrados (e estado)

1. **Os dados abertos da IP não têm PK** — impede PK oficiais sem dados adicionais. *Pendente: pedido à IP (ação do cliente).*
2. **IPKm sem API pública** — ver `docs/INTEGRACOES.md`.
3. WMS DGT devolve imagem vazia a zoom < 9 — *corrigido* (mapa vetorial abaixo do zoom 9).
4. O contentor do mapa ficava com altura 0 (o MapLibre impõe `position: relative`) — *corrigido*.
5. A vista do URL perdia-se ao recarregar (o MapLibre limpa o hash no duplo arranque do StrictMode) — *corrigido*.
6. Uma pesquisa Nominatim devolveu "Failed to fetch" uma vez e não se repetiu — falha transitória; a mensagem de erro é apresentada ao utilizador.
7. `rrn.geojson` tem 12 MB (cerca de 3–4 MB com gzip). Aceitável em computador; *a otimizar* (mosaicos vetoriais PMTiles) antes do uso móvel intensivo.
8. Bundle JS de 1,4 MB (413 kB gzip), sobretudo MapLibre — *a otimizar* com divisão de código na Fase 7.
9. Ambiente: Node.js não estava instalado; foi instalado o Node 22 LTS portátil em `%USERPROFILE%\.roadmeasure-tools`. Git e PostgreSQL ainda não estão instalados.

## Não implementado nesta fase (de propósito)

- **Google Maps**: falta a chave e a decisão do cliente (ver Plano Técnico §2.1). Não foi criado nenhum botão para esta opção.
- **Pesquisa de PK**: depende dos dados de PK (Fase 2). Não há botão sem função.
- **Nome do projeto / Guardar / Exportar** no painel superior: Fases 5 e 6.

## Ficheiros criados

```
package.json, .gitignore, README.md, .claude/launch.json
docs/PLANO_TECNICO.md, docs/INTEGRACOES.md, docs/FASE1_RELATORIO.md
scripts/build-rrn.mjs
packages/geo/{package.json, tsconfig.json}
packages/geo/src/{index.ts, crs.ts, coords.ts, roads.ts}
packages/geo/test/geo.test.ts
apps/web/{package.json, tsconfig.json, vite.config.ts, index.html}
apps/web/public/data/{rrn.geojson, rrn-index.json}   (gerados)
apps/web/src/{main.tsx, App.tsx, index.css}
apps/web/src/map/{MapView.tsx, basemaps.ts, rrnLayer.ts}
apps/web/src/store/mapStore.ts
apps/web/src/features/search/{SearchBox.tsx, searchService.ts}
apps/web/src/features/layers/{LayersPanel.tsx, RoadInfoCard.tsx}
apps/web/src/components/StatusBar.tsx
```

## Próximas tarefas (Fase 2 — PK e GPS)

1. Modelo de dados de referenciação linear em `packages/geo`: eixo calibrado (linha + PK nos vértices/marcos), projeção de um ponto sobre o eixo (distância ao longo da linha, sentido), interpolação do PK.
2. Interface `PkProvider` + importador de ficheiros (GeoJSON, KML, CSV, Shapefile) com validação e indicação da origem e autorização dos dados.
3. Camada de PK com rótulos dependentes do zoom ("A1 — PK 100") e ficha ao clicar.
4. Identificação automática estrada + PK no clique e no GPS, rotulada como Oficial / Importado / Estimativa / Manual.
5. Botão GPS: posição em tempo real, precisão, velocidade, estado do sinal, data e hora, e modo seguir/navegação livre.
6. Pesquisa de PK no painel superior (ex.: "A1 PK 100+250").

## Critérios de aceitação da Fase 2

- [ ] Testes automatizados da referenciação linear: ponto sobre o eixo → PK com erro < 1 m num eixo de teste com geometria conhecida; sentido crescente/decrescente correto; pontos fora do eixo devolvem a distância perpendicular.
- [ ] Importar um ficheiro de PK de exemplo, rotulado **"exemplo — não oficial"**, em pelo menos 2 formatos, com rejeição de ficheiros inválidos e mensagens claras.
- [ ] Sem dados importados, a app nunca mostra um PK como oficial: só "Indisponível", "Estimativa" ou "Manual".
- [ ] Camada de PK ativável/desativável e visível só a partir de um zoom configurável.
- [ ] GPS funciona em computador e telemóvel (HTTPS ou localhost), mostra precisão, velocidade e hora, segue a posição ou deixa navegar livremente, e trata permissão negada ou sinal fraco.
- [ ] Pesquisa por PK funcional quando há dados importados.
- [ ] Documentação do formato de importação e do estado do pedido à IP.
- [ ] Todos os testes anteriores continuam a passar e o build de produção continua válido.
