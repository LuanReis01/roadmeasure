# Integrações externas

Registo de todas as fontes externas usadas pela aplicação. Uma integração só é dada como **ativa** depois de testada.

| # | Integração | Estado | Última verificação |
|---|---|---|---|
| 1 | DGT — WMS Ortos2021 | ✅ Ativa | 11/12/2026 |
| 2 | DGT — WMS OrtoSat2023 | ✅ Ativa | 11/12/2026 |
| 3 | OpenFreeMap (estilo `liberty`) | ✅ Ativa | 11/12/2026 |
| 4 | Nominatim (OSM) | ✅ Ativa | 11/12/2026 |
| 5 | IP — Rede Rodoviária Nacional (dados.gov.pt) | ✅ Ativa (dados estáticos) | 11/12/2026 |
| 6 | IPKm (Infraestruturas de Portugal) | ❌ Sem integração (sem API pública) — usado apenas por consulta manual do utilizador | 11/12/2026 |
| 7 | Google Maps Platform | ⏸️ Não implementada (decisão pendente + chave) | — |
| 8 | Importação de PK (ficheiros autorizados) | ✅ Ativa (CSV e GeoJSON testados no browser; KML em testes automáticos; Shapefile ZIP ainda sem teste) | 11/12/2026 |
| 9 | Geolocalização do browser (GPS) | ✅ Implementada — testada com posição simulada; falta teste de campo em telemóvel | 11/12/2026 |
| 10 | Pacotes de sincronização de referências PK (entre utilizadores) | ✅ Ativa (ficheiro JSON; testada em testes automáticos e no browser) — sem servidor | 11/12/2026 |

---

## 1. DGT — Ortofotomapas 2021 (WMS)

- **Endpoint:** `https://cartografia.dgterritorio.gov.pt/wms/ortos2021`
- **Camada:** `Ortos2021-RGB` · CRS usado: `EPSG:3857` · formato `image/jpeg` · mosaicos 512 px
- **Condições (GetCapabilities):** `AccessConstraints: None`, `Fees: no conditions apply`. Atribuição "© DGT".
- **CORS:** `Access-Control-Allow-Origin: *` (necessário para WebGL) — verificado.
- **Cobertura:** Portugal Continental. A zoom < 9 o serviço devolve imagem vazia; a app só pede mosaicos a partir do zoom 9.
- **Código:** `apps/web/src/map/basemaps.ts`
- **Offline (Fase 5):** permitido guardar mosaicos em cache (sem restrições declaradas).

## 2. DGT — OrtoSat 2023 (WMS)

- **Endpoint:** `https://ortos.dgterritorio.gov.pt/wms/ortosat2023`
- **Camada:** `ortoSat2023-CorVerdadeira` (também existe `ortoSat2023-FalsaCor`)
- Restantes condições idênticas a (1).
- Nota: os endpoints `ortos.dgterritorio.gov.pt/wms/ortos2021` e `/ortos2018` devolvem 404; o Ortos2021 está em `cartografia.dgterritorio.gov.pt`.

## 3. OpenFreeMap

- **Estilo:** `https://tiles.openfreemap.org/styles/liberty` (vetorial, esquema OpenMapTiles)
- **Uso:** modo "Mapa"; no modo "Híbrido" mantêm-se só as camadas de estradas e nomes sobre a imagem; nos modos Satélite/Híbrido serve de fundo até ao zoom 9.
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
- **Também disponível:** "Rede Nacional de Autoestradas 1:10 000" via WFS INSPIRE (ArcGIS Online) — ainda não avaliado.

## 6. IPKm

- App móvel da IP que indica o PK a partir do GPS (rede rodoviária e ferroviária sob gestão da IP).
- **Não foi encontrada API pública, serviço WMS/WFS, nem conjunto de dados de PK em dados.gov.pt.**
- **Estado do pedido à IP (11/12/2026):** ainda não foi feito — depende do cliente. Pedir: (1) marcos quilométricos georreferenciados (estrada, PK, coordenadas) ou eixos calibrados (com PK inicial/final ou valores M); (2) licença/condições de utilização; (3) periodicidade de atualização. Contacto sugerido: área de dados abertos / SIG da IP (via dados.gov.pt ou geral@infraestruturasdeportugal.pt).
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

## 7. Google Maps Platform

- **Não implementada nesta fase**, por três razões: (a) sem chave de API para testar; (b) os Termos proíbem cache/offline e criação de conteúdo derivado (digitalizar sobre as imagens), o que entra em conflito com medir sobre a imagem; (c) os ortofotomapas DGT são abertos e de melhor resolução em Portugal Continental.
- **Para ativar no futuro:** chave restringida por *HTTP referrer* (chave de browser, nunca chave de servidor no frontend), variável `VITE_GOOGLE_MAPS_API_KEY`, com Map Tiles API (2D) como nova entrada em `basemaps.ts`, apenas para consulta.
