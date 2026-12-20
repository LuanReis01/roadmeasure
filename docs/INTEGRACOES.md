# Integrações externas

Registo de todas as fontes externas usadas pela aplicação. Uma integração só é dada como **ativa** depois de testada.

| # | Integração | Estado | Última verificação |
|---|---|---|---|
| 0 | DGT — WMS Ortos2025 | ✅ Ativa — **única imagem** (CC BY 4.0) | 18/12/2026 |
| 1 | DGT — WMS Ortos2021 | ⛔ Retirada na v0.40.1 (decisão do utilizador: só a mais atual) | 20/12/2026 |
| 2 | DGT — WMS OrtoSat2023 | ⛔ Retirada na v0.40.1 (decisão do utilizador: só a mais atual) | 20/12/2026 |
| 3 | OpenFreeMap (estilo `liberty`) | ✅ Ativa | 11/12/2026 |
| 4 | Nominatim (OSM) | ✅ Ativa | 11/12/2026 |
| 5 | IP — Rede Rodoviária Nacional (dados.gov.pt) | ✅ Ativa (dados estáticos) | 11/12/2026 |
| 6 | IPKm (Infraestruturas de Portugal) | ❌ Sem integração (sem API pública) — usado apenas por consulta manual do utilizador | 11/12/2026 |
| 7 | Google Maps Platform | ⏸️ Não implementada (decisão pendente + chave) | — |
| 8 | Importação de eixos e PK (ficheiros autorizados) | ✅ Ativa — GeoPackage e GeoJSON testados no navegador; Shapefile, DXF, KML e CSV em testes automáticos (§15) | 18/12/2026 |
| 9 | Geolocalização do browser (GPS) | ✅ Implementada — testada com posição simulada; falta teste de campo em telemóvel | 11/12/2026 |
| 10 | Pacotes de sincronização de referências PK (entre utilizadores) | ✅ Ativa (ficheiro JSON; testada em testes automáticos e no browser) — sem servidor | 11/12/2026 |
| 11 | OpenStreetMap — marcos quilométricos (`highway=milestone`) | ✅ Ativa (ficheiro estático; **PK não oficial**) — testada no browser (A22, A1) | 12/12/2026 |

---

## 0. DGT — Ortofotomapas 2025 (WMS) — imagem principal desde a v0.30.0

- **Endpoint:** `https://cartografia.dgterritorio.gov.pt/wms/ortos2025` · **Camada:** `Ortos2025-RGB` · `EPSG:3857` · `image/jpeg` · CORS `*`.
- **Dados:** 25 cm, voos de 29/03/2025 a 26/07/2025 ([dados.gov.pt](https://dados.gov.pt/datasets/ortofotos-25-cm-portugal-continental-2025)).
- **Licença:** CC BY 4.0 (metadados oficiais), com a menção "Fonte: Direção-Geral do Território (DGT)". Permite uso comercial, medir e guardar para uso sem rede.
- **Cobertura verificada a 18/12/2026:** 21 locais de Viana do Castelo a Faro, todos com imagem. Há pequenas zonas desfocadas na própria origem.
- **Escala:** em branco abaixo do zoom 13 (limite de 1:50 000) e lento no 13. A aplicação mostra o mapa até ao zoom 14.

## 1. DGT — Ortofotomapas 2021 (WMS) — retirada na v0.40.1

- **Endpoint:** `https://cartografia.dgterritorio.gov.pt/wms/ortos2021`
- **Camada:** `Ortos2021-RGB` · CRS usado: `EPSG:3857` · formato `image/jpeg` · mosaicos 512 px
- **Condições (GetCapabilities):** `AccessConstraints: None`, `Fees: no conditions apply`. Atribuição "© DGT".
- **CORS:** `Access-Control-Allow-Origin: *` (necessário para WebGL) — verificado.
- **Cobertura:** Portugal Continental. A zoom < 9 o serviço devolve imagem vazia; a app só pede mosaicos a partir do zoom 9.
- **Código:** `apps/web/src/map/basemaps.ts`
- **Offline (Fase 5):** permitido guardar mosaicos em cache (sem restrições declaradas).
- **Medições sobre a imagem:** usada pelas ferramentas Rotunda e Meia rotunda da v0.24.0 à v0.29.0; desde a v0.30.0 usam a de 2025. A licença formal do produto (por exemplo, CC BY 4.0) não aparece no serviço; o GetCapabilities declara apenas "sem restrições" e "sem taxas". **A confirmar por escrito com a DGT** antes de uso comercial.
- **Incidente (17/12/2026, ≈ 12:54 de Lisboa):** os certificados TLS de `cartografia.dgterritorio.gov.pt` e `ortos.dgterritorio.gov.pt` expiraram (válidos até 17/12/2026 12:54:30 GMT). O navegador recusa os mosaicos e a imagem não carrega. A aplicação deteta-o (≥ 3 mosaicos recusados em 20 s), mostra um aviso ("o serviço da DGT não está a responder") e impede concluir rotundas sem imagem. **Atualização (18/12/2026):** Certificado renovado a 17/12/2026. A 18/12/2026 a camada de 2021 devolve **imagem em branco** de Santarém e Portalegre para sul (testados 19 locais: 9 bons a norte, 10 em branco); a de 2023 funciona. O servidor responde 200; desde a v0.26.1 a aplicação reconhece a imagem em branco e avisa. A correção depende da DGT.

## 2. DGT — OrtoSat 2023 (WMS) — retirada na v0.40.1

- **Endpoint:** `https://ortos.dgterritorio.gov.pt/wms/ortosat2023`
- **Camada:** `ortoSat2023-CorVerdadeira` (também existe `ortoSat2023-FalsaCor`)
- **Licença (verificada a 17/12/2026, [Termo de utilização](https://www.dgterritorio.gov.pt/sites/default/files/ficheiros-dgt/Termo_de_utilizacao-OrtoSat2023.pdf)):** acordo Airbus Defence and Space / DGT (abril de 2023). Licença limitada, que pode ser sublicenciada só a **entidades públicas portuguesas**. O art. 1.2 a) proíbe obter "qualquer ganho direto ou indireto" com o produto ou com produtos derivados. **Não é compatível com uso comercial.** Na aplicação fica só como imagem de consulta: as ferramentas Rotunda e Meia rotunda recusam-na. Resolução: 30 cm (Pléiades Neo, 2023).
- Nota: o GetCapabilities não declara restrições, mas a licença do produto prevalece.
- Nota: os endpoints `ortos.dgterritorio.gov.pt/wms/ortos2021` e `/ortos2018` devolvem 404; o Ortos2021 está em `cartografia.dgterritorio.gov.pt`.

## 3. OpenFreeMap

- **Estilo:** `https://tiles.openfreemap.org/styles/liberty` (vetorial, esquema OpenMapTiles)
- **Uso:** modo "Mapa"; no modo "Híbrido" ficam só os nomes e as placas das estradas sobre a imagem (desde a v0.40.1, sem as linhas); nos modos Satélite/Híbrido serve de fundo até ao zoom 14.
- **Condições:** gratuito, sem chave, sem limites declarados. Dados © OpenStreetMap (ODbL) — atribuição obrigatória (apresentada automaticamente).
- **Risco:** serviço comunitário sem SLA. Mitigação: auto-alojamento (ficheiros PMTiles/Planetiler) se a app entrar em produção.

## 4. Nominatim (pesquisa de localidades)

- **Endpoint:** `https://nominatim.openstreetmap.org/search` (`countrycodes=pt`, `accept-language=pt-PT`)
- **Política de uso:** máx. 1 pedido/segundo, sem autocomplete, identificação da aplicação (o browser envia o `Referer`). A app só pesquisa ao submeter e impõe ≥ 1,1 s entre pedidos (`searchService.ts`).
- **Produção:** para uso intensivo é obrigatório usar instância própria ou fornecedor comercial.

## 5. Infraestruturas de Portugal — Rede Rodoviária Nacional

- **Fonte:** https://dados.gov.pt/datasets/rede-rodoviaria-nacional (Shapefile, PT-TM06/ETRS89, atualizado 15/04/2026)
- **Licença:** CC-BY 4.0 — atribuição "Infraestruturas de Portugal, S.A." (apresentada no mapa e na ficha da estrada).
- **Conteúdo verificado:** 4077 troços; atributos `roadnumber, categoria, distrito, road1–4, estado, gestao, n_vias`; geometria `Polyline` sem valores M.
- **Não contém PK** nem sentido de quilometragem.
- **Processamento:** `npm run data:rrn` → `scripts/build-rrn.mjs` descarrega o ZIP, converte PT-TM06 → WGS84 (proj4), simplifica (tolerância ≈ 1,5 m) e gera `apps/web/public/data/rrn.geojson` (12 MB, ~509 mil vértices) e `rrn-index.json` (879 estradas pesquisáveis, sem ramos de ligação).
- **Também disponível:** "Rede Nacional de Autoestradas 1:10 000" via WFS INSPIRE — **avaliado em 12/12/2026: também não tem PK** (camadas `tn_rn_roadlink`, `road`, `eroad`; sem MarkerPost nem valores M).
- **Pesquisa de fontes de PK (12/12/2026):** os 5 conjuntos da IP no dados.gov.pt (RRN, RFN, estações, ecopistas, autoestradas) não têm PK; pesquisas por "marcos quilométricos", "ponto quilométrico" e "pk estrada" no dados.gov.pt sem resultados; a ANSR não publica dados com localização. Fonte não oficial adotada: secção 11. Pedido formal à IP: [PEDIDO_IP_PK.md](PEDIDO_IP_PK.md).

### 5.1 Traçados atualizados com o OpenStreetMap (v0.31.0)

- **Porquê:** a rede da IP (15/04/2026) ainda traz o traçado antigo onde a estrada foi refeita. Exemplo: nó do IC8 com a EN237, em Ansião.
- **Como:** `scripts/atualizar-tracados.mjs` compara cada estrada com as vias OSM com o mesmo número. Só troca um troço se a estrada atual passar a mais de 15 m (25 m nas autoestradas) e a menos de 400 m, se já não houver outra estrada no traçado antigo e se o novo ligar as duas pontas.
- **Resultado:** 163 zonas, 35.5 km antigos substituídos por 86.4 km (inclui as duas faixas e os ramos). Dados OSM de 2026-12-17. Mais 285 zonas com diferenças sem prova suficiente ficaram como estavam.
- **Nada se apaga:** em `rrn.geojson`, `sit: 'antigo'` marca a linha da IP fora de uso e `sit: 'osm'` a nova. A rede tal como a IP a publica está em `scripts/dados/rrn-original.geojson.gz` e é a que segue para a base central.
- **PK:** calibrados só com as linhas originais da IP. Na parte nova só há PK até 60 m da linha antiga.
- **Licença:** as linhas `osm` são ODbL, © contribuidores OpenStreetMap.
- **Atualizar:** a tarefa diária do GitHub publica `mapa/rrn-atual.geojson` e `mapa/rrn-relatorio.json`. Rever, copiar o primeiro para `apps/web/public/data/rrn.geojson` e correr os testes.
- A Overpass não serve para isto: recusa uso automatizado.

## 6. IPKm

- App móvel da IP que indica o PK a partir do GPS (rede rodoviária e ferroviária sob gestão da IP).
- **Não foi encontrada API pública, serviço WMS/WFS, nem conjunto de dados de PK em dados.gov.pt.**
- **Estado do pedido à IP (12/12/2026):** texto pronto em [PEDIDO_IP_PK.md](PEDIDO_IP_PK.md); envio pelo responsável do projeto. Pedir: (1) marcos quilométricos georreferenciados (estrada, PK, coordenadas) ou eixos calibrados (com PK inicial/final ou valores M); (2) licença/condições de utilização; (3) periodicidade de atualização. Contacto sugerido: área de dados abertos / SIG da IP (via dados.gov.pt ou geral@infraestruturasdeportugal.pt).
- **Alternativa implementada (Fase 2):** importação de dados autorizados — ver secção 8.
- **Fluxo adotado (sistema próprio de referências, v0.3.1):** o utilizador consulta a app IPKm **no seu telemóvel**, no local, e regista no RoadMeasure o PK lido + a posição GPS (botão "Registar referência PK"). O RoadMeasure **não comunica com a IPKm**: não há API privada, extração automática, captura de ecrã nem leitura de dados da app. O campo "PK lido em" (IPKm / marco no terreno / outra) documenta a origem da leitura. Ver docs/PK_REFERENCIAS_RELATORIO.md.

## 8. Importação de dados de PK (Fase 2)

Não é uma ligação externa: os ficheiros são lidos no browser e guardados apenas no dispositivo (IndexedDB `roadmeasure-pk`).

**Formatos aceites:** CSV (`;`, `,` ou tabulação; UTF-8), GeoJSON, KML, Shapefile em ZIP (`.shp` + `.dbf` + `.prj`). Coordenadas WGS84 ou PT-TM06 (EPSG:3763, detetado pelo `crs`/`.prj` ou pela grandeza dos valores).

**Marcos (pontos)** — campos mínimos:

| Campo | Exemplos de nome reconhecido | Valores |
|---|---|---|
| Estrada | `estrada`, `road`, `via`, `ref` | `A1`, `EN125`, `N1` (normalizado para `EN1`) |
| PK | `pk`, `km`, `pk_km` | `100+250`, `100,25` (km) ou `100250` (m — escolher a unidade) |
| Latitude / Longitude | `lat`, `latitude` / `lon`, `lng`, `longitude` | graus decimais |
| X / Y (alternativa) | `x`, `x_tm06`, `este` / `y`, `y_tm06`, `norte` | metros PT-TM06 |

Os nomes são detetados automaticamente (sem acentos, maiúsculas, espaços ou `_`), e podem ser corrigidos no diálogo de importação.

**Eixos (linhas)** — estrada + `pk_inicio` + `pk_fim`; o PK é interpolado ao longo da geometria do eixo.

**Regras:**
- Cada conjunto tem classificação **Oficial** (exige entidade e referência da autorização) ou **Não oficial**. A classificação é sempre mostrada junto do valor de PK. (As antigas "referências manuais" da v0.2 foram migradas automaticamente para a base de referências observadas — secção 10.)
- O diálogo de importação também permite importar pontos **como referências observadas** (separador PK → "Importar CSV/GeoJSON/KML"): entram como "por validar", com histórico.
- Linhas inválidas são rejeitadas e listadas (número da linha e motivo) antes de importar.
- Os marcos são projetados sobre o eixo oficial da RRN (tolerância 50 m); marcos fora de ordem são descartados com aviso; com menos de 2 marcos numa estrada não é calculado PK.
- **Sem extrapolação:** fora do intervalo entre marcos/referências não é apresentado nenhum valor de PK (a ficha indica "fora do intervalo calibrado" e os intervalos disponíveis).
- Ficheiros de exemplo (PK **fictícios**): `docs/exemplos/pk-EXEMPLO-NAO-OFICIAL-A25.{csv,geojson,kml}`, gerados por `node scripts/build-pk-sample.mjs A25`.

## 10. Referências PK observadas — pacote de sincronização

Base própria no dispositivo (IndexedDB `roadmeasure-pk` v2, tabelas `refs` e `refHistory`), partilhada por todos os projetos. A troca entre utilizadores autorizados faz-se por ficheiro (email, pasta partilhada…) até existir servidor (Fase 5).

```json
{
  "format": "roadmeasure-pk-referencias",
  "version": 1,
  "exportedAt": "2026-12-11T16:00:00.000Z",
  "deviceId": "uuid do dispositivo",
  "user": "nome declarado",
  "refs": [{ "id": "uuid", "road": "A25", "pk": 12000, "lon": -7.92, "lat": 40.62, "accuracy": 4,
             "direction": null, "heading": null, "coordSource": "gps", "observedIn": "IPKm",
             "user": "…", "notes": "…", "status": "por-validar", "observedAt": "…", "createdAt": "…",
             "updatedAt": "…", "rev": 1, "deviceId": "…", "conflict": null }],
  "history": [{ "id": "uuid", "refId": "uuid", "at": "…", "user": "…", "deviceId": "…",
                "action": "criada|editada|validada|rejeitada|reposta|importada|conflito|conflito-resolvido",
                "changes": { "pk": { "from": 15000, "to": 14000 } }, "reason": "…" }]
}
```

**Regras de fusão (`mergePackage`, `refsModel.ts`):** referência nova → acrescentada; conteúdo igual → sem alteração; só o remetente tem alterações novas (pelo histórico) → atualizada; só o local tem alterações novas → mantém-se a local; alterações dos dois lados → **conflito** (a local mantém-se, a recebida fica pendente até decisão do utilizador). Histórico = união por identificador. **Nada é apagado**; reimportar o mesmo pacote não duplica dados.

**Exportações:** CSV (`;`, UTF-8 com BOM) e GeoJSON das referências (filtradas), GeoJSON dos PK **calculados** de uma estrada (propriedade `tipo: "PK calculado"`).

## 12. OpenAerialMap — não integrada

- Fonte complementar possível de imagens, licenciadas imagem a imagem (normalmente CC BY 4.0). Em Portugal Continental a cobertura é pontual, e a ortofoto da DGT cobre o território todo a 25 cm.
- **Não integrada na v0.24.0.** Para integrar, cada imagem teria de ser escolhida com a licença confirmada, e a sua resolução e data guardadas com a medição (os campos já existem em `route.imagem`).

## 13. Atualização do OpenStreetMap (v0.25.0): opções avaliadas

| Opção | Conclusão |
|---|---|
| OpenFreeMap | **Em uso.** Gratuito, sem chave nem limite declarado; sem garantia de serviço. Versão semanal |
| Geofabrik (extrato de Portugal e diffs diários) | **Em uso**, no GitHub Actions: um extrato completo na primeira vez (cerca de 430 MB), depois só diffs. O telemóvel nunca o contacta |
| Overpass API | **Não usada em funcionamento.** Servidores partilhados, com quotas e falhas (502 e 406 nos testes de 17 e 18/12/2026) |
| Diffs por minuto do planet.osm.org | Desnecessários: o diff diário de Portugal chega e é muito mais leve |
| osm2pgsql / imposm + PostGIS | Adequados com servidor próprio. No Supabase gratuito não cabem (500 MB de base) |
| Nominatim | O servidor público continua só para a pesquisa (1 pedido/s). Instância própria exige servidor |
| Alojamento próprio do mapa (Planetiler + PMTiles) | É o plano B se o OpenFreeMap falhar ou o uso crescer muito. Precisa de alojamento para um ficheiro grande (o R2 exige cartão), por isso não foi ativado |

- O ficheiro `mapa/recentes.json` é derivado do OSM: **ODbL**, atribuição no mapa.
- O GitHub desativa tarefas agendadas após 60 dias sem atividade no repositório. Reativam-se em Actions. O mapa semanal não depende delas.
- Endereço alternativo do ficheiro: variável de compilação `VITE_MAP_DATA_URL`.

## 7. Google Maps Platform

- **Reavaliada a 18/12/2026, a pedido do utilizador ("as mesmas ferramentas do Google Earth"): continua de fora.** As [regras do Map Tiles](https://developers.google.com/maps/documentation/tile/policies) proíbem guardar os mosaicos e decalcar elementos da imagem de satélite, que é o que a aplicação faz. Há 100 000 pedidos grátis por mês e depois paga-se. Só serviria para consulta, com chave e decisão do utilizador.
- **Não implementada nesta fase**, por três razões: (a) sem chave de API para testar; (b) os Termos proíbem cache/offline e criação de conteúdo derivado (digitalizar sobre as imagens), o que entra em conflito com medir sobre a imagem; (c) os ortofotomapas DGT são abertos e de melhor resolução em Portugal Continental.
- **Para ativar no futuro:** chave restringida por *HTTP referrer* (chave de browser, nunca chave de servidor no frontend), variável `VITE_GOOGLE_MAPS_API_KEY`, com Map Tiles API (2D) como nova entrada em `basemaps.ts`, apenas para consulta.

## 11. OpenStreetMap — marcos quilométricos (fonte NÃO OFICIAL)

- **O que é:** nós `highway=milestone` do OpenStreetMap em Portugal, com `ref` (estrada) e `distance` (km). São marcos no terreno registados por voluntários; **não são dados da IP**.
- **Licença:** ODbL 1.0 — atribuição "© contribuidores OpenStreetMap" (no rodapé do mapa e no painel). A base derivada mantém a ODbL.
- **Processamento:** `npm run data:osm-pk` → `scripts/build-osm-pk.mjs` faz **uma** consulta à Overpass API e gera `apps/web/public/data/osm-pk.json` (≈ 76 KB). Normaliza `A 1`→`A1`, `N 2`→`EN2`, `R 222`→`ER222`; aceita `12,5`, `12.5 km`, `100+250`; rejeita o resto (contado no ficheiro). Atualização manual (sugestão: mensal). `--input ficheiro.json` reprocessa uma resposta guardada sem rede.
- **A aplicação nunca consulta a Overpass em funcionamento** — usa só o ficheiro estático (incluído na cache sem rede).
- **No motor de PK:** os marcos passam pela mesma validação das referências observadas (sequência, duplicados, afastamento ao eixo ≤ 50 m, escala PK/geometria). PK **calculado só entre marcos, nunca extrapolado**; classificado **Não oficial**; rótulo "(não oficial)" nas marcas de 100 m; o cartão de identificação mostra a qualidade do troço e os marcos que o delimitam. As referências observadas e os dados oficiais têm prioridade.
- **Dados de 18/12/2026:** 1 764 marcos → 1 639 com estrada e PK válidos → 985 usados na calibração; ≈ 1 665 km com PK em 76 estradas (antes da v0.29.0: 722 marcos, 1 436 km, 49 estradas) (sobretudo A1, A4, A22, A25, A17, A29). Muitos marcos são rejeitados por duplicados (os dois sentidos) ou longe do eixo da RRN.
- **Atualização manual (v0.10.1):** basta registar **um** PK (botão PK) para a ferramenta recalcular tudo o que for possível: a referência registada entra nos troços OSM, **substitui o marco OSM do mesmo quilómetro** (diferença de PK < 500 m) e prolonga a cobertura até ela (sem extrapolar além). Com 2 ou mais referências na mesma estrada forma-se também o troço "observado", que tem prioridade. Os marcos OSM nunca são editados — o ficheiro estático mantém-se; referências rejeitadas ou com erro de validação são ignoradas.
- **Desligar:** separador Camadas → "Marcos quilométricos do OpenStreetMap".

## 14. Eixos rodoviários e PK: fontes investigadas (18/12/2026)

Todas foram consultadas com pedidos reais. Um serviço que só serve para ver no mapa não conta como integrado.

| Fonte | Tem | Cobertura e escala | CRS | Formato | Atualização | Licença | Estado |
|---|---|---|---|---|---|---|---|
| IP — Rede Rodoviária Nacional (dados.gov.pt) | Eixos e designação, **sem PK** | Rede nacional do Continente | EPSG:3763 | Shapefile | 15/04/2026 | CC-BY | **Integrada** (§5) |
| OpenStreetMap — `highway=milestone` | **PK, não oficial** | 1639 marcos válidos, 985 usados; ≈ 1665 km em 76 estradas | EPSG:4326 | JSON | 18/12/2026 | ODbL | **Integrada** (§11) |
| IP — Autoestradas 1:10 000 (INSPIRE) | Só eixos | Autoestradas | declarado no serviço | WFS | 21/01/2025 | CC-BY | Não integrada: nada acrescenta à RRN |
| DGT — `estradas` (OGC API) | Só eixos | Continente, 48 399 linhas, 1:200 000 | EPSG:4326 na API | GeoJSON | não indicada | CC-BY | Não integrada: escala grosseira para estimar PK |
| DGT — `srup_rede_viaria` | Polígonos de servidão | Parcial | — | GeoJSON | não indicada | CC-BY | Não serve: sem eixos nem PK |
| Madeira — Eixos de Via RAM | Só eixos | Madeira e Porto Santo, 5168 km | EPSG:5016 | GeoPackage | 01/10/2026 | **não indicada** | Importável pelo utilizador; não distribuída com a aplicação |
| CIM Alto Tâmega — rede viária | Só eixos | 4260 km | EPSG:3763 | GeoPackage | 17/03/2023 | CC-BY | Importável. Não distribuída: a estrutura sugere origem comercial, a confirmar |
| Municípios (Vila Franca de Xira, Santa Maria da Feira, Oeiras, Covilhã, Loulé) | Eixos locais | Município | varia | CSV, WFS, outros | varia | CC-BY nos casos de V. F. Xira e Loulé; confirmar nos restantes | Importável |
| SNIG — cartografia de concessões e troços da IP | Em catálogo | — | — | — | — | — | **Exige pedido** |
| Ascendi, Brisa, IP e outras concessionárias | Eixos e PK de projeto | Concessão | varia | varia | — | Reservada | **Exige cedência.** Pedido à IP: [PEDIDO_IP_PK](PEDIDO_IP_PK.md) |

- Não se encontrou nenhuma fonte **oficial, aberta e com PK**. Pesquisas em dados.gov.pt por "marcos quilométricos", "ponto quilométrico", "sublanços" e "sinistralidade": sem dados utilizáveis.
- Não verificadas: EuroGlobalMap, Overture e TEN-T (escala ou conteúdo sem interesse para PK).
- Consequência: fora das 76 estradas com marcos OSM só há PK com ficheiros cedidos ou com PK confirmados no local.

## 15. Importação de eixos e PK (v0.27.0)

- **Formatos:** GeoPackage, GeoJSON, Shapefile (ZIP), DXF (texto), KML e CSV, até 80 MB e 20 000 eixos por conjunto. DWG e DXF binário: exportar primeiro para DXF de texto.
- **Passos:** ficheiro e camadas → campos (com exemplos) → sistema de coordenadas e vista no mapa → verificação (repetidos, conflitos, rejeitados) → origem e licença → guardar.
- **Coordenadas:** EPSG 3763, 4326, 4258, 25829, 32629, 27493 (Datum 73), 20790 e 20791 (Datum Lisboa), 5014, 5015, 5016 e 3857. Se o ficheiro não indicar o sistema, ou se as posições caírem fora de Portugal, a importação só avança depois de o utilizador confirmar no mapa.
- **Precisão da conversão:** ≈ 3 m no Datum 73 e ≈ 5 m no Datum Lisboa (transformação por parâmetros, sem grelha). Os sistemas ETRS89 não perdem precisão.
- **Guardado:** ficheiro original, formato, sistema, entidade, licença, data dos dados, versão, conjunto que substitui e impressão digital SHA-256.
- **Onde fica:** só neste aparelho, até quem importou o partilhar com os membros de um projeto (v0.28.0, migração 0014). O ficheiro original nunca é enviado.
- **Verificado:** ficheiros reais da Madeira (45 310 eixos) e do Alto Tâmega (26 445 eixos) em testes; extrato da Madeira importado na aplicação, sem rede. **Não há ficheiro real da Ascendi para testar.**
