# RoadMeasure — Entrega da fase atual (v0.11.0, 2026-12-12)

**Aplicação:** https://luanreis01.github.io/roadmeasure/ (instalável no telemóvel; funciona sem rede).
**Código:** https://github.com/LuanReis01/roadmeasure, publicado automaticamente a cada envio, com 254 testes automáticos.
**Conclusão estimada:** ≈ 86 %. Quase tudo o que falta é **teste de campo** ou **decisão/dados do cliente** (§4).

---

## 1. O que a aplicação faz

| Área | Funcionalidades |
|---|---|
| **Mapa** | Ortofotos DGT 2021 (25 cm) e satélite DGT 2023; mapa vetorial; Rede Rodoviária Nacional da IP; pesquisa de estrada, PK, localidade ou coordenadas; barra flutuante à direita (Medir, GPS, PK, zoom, norte). |
| **Medições** | Linha, **2 pontos pela estrada** (segue curvas e rotundas; em linha reta se não houver caminho, com aviso), área, contagem de pontos; desfazer, refazer e apagar; encaixe no eixo; largura e multiplicador; medição entre PK. Cálculo geodésico (WGS84). |
| **Percurso GPS** | A pé e de carro; pausa e retoma; filtros de precisão, saltos e duplicados; revisão e recuperação de percursos interrompidos. |
| **PK** | Referências registadas no terreno (botão **PK**, posição GPS); PK **calculado** a cada 100 m entre referências, **nunca extrapolado**; marcos do **OpenStreetMap** como fonte **não oficial** (≈ 1 436 km, sobretudo autoestradas). **Basta registar um PK** para a ferramenta recalcular os troços à volta. Importação de dados autorizados (CSV, GeoJSON, KML, Shapefile) como "Oficial" ou "Não oficial". |
| **Projetos e equipa** | Contas (e-mail), projetos, mudar o nome, eliminar e repor, partilha com papéis dono/editor/leitor, autor de cada medição, histórico. |
| **Sincronização** | Tudo fica primeiro no dispositivo e é enviado quando há rede. Os conflitos são mostrados e nunca sobrepostos em silêncio. |
| **Sem rede** | Aplicação instalável; mapa e imagem já vistos ficam guardados (com limite); medições e PK guardados localmente até haver rede. |
| **Relatórios** | PDF e Excel no dispositivo: projeto, utilizador, data, unidades, totais por tipo e estrada, mapa e notas. |
| **Cópias de segurança** | Ensaio diário de cópia e restauro (aprovado); pedido diário para o Supabase não pausar; cópia real cifrada assim que forem definidos 2 segredos (§3). |

Custos: **0 €**. Tudo usa serviços gratuitos (GitHub Pages e Actions, Supabase Free, DGT, OpenFreeMap, OSM). Não há serviços pagos ativos.

## 2. Uso no terreno (resumo)

1. Abrir o endereço no telemóvel → menu do navegador → **Instalar aplicação** (ou "Adicionar ao ecrã principal" no iPhone).
2. **Entrar** com a conta e escolher o **projeto** no topo.
3. **PK:** junto a um marco, ou com a app IPKm, tocar em **PK** na barra → confirmar estrada e PK → guardar. As marcas de 100 m à volta são recalculadas logo.
4. **Medir:** **Medir** na barra → escolher a ferramenta. Com **2 pontos**, o 2.º toque conclui e a linha segue a estrada.
5. Sem rede continua a funcionar. Quando houver rede, a sincronização é automática (ícone no topo).
6. **Relatórios:** separador Medições → PDF ou Excel.

Guia completo de testes: [GUIA_TESTES.md](GUIA_TESTES.md).

## 3. Manutenção

| Tarefa | Como | Quando |
|---|---|---|
| Ativar a cópia real | Definir os segredos `SUPABASE_DB_URL` e `BACKUP_PASSPHRASE` no GitHub ([COPIAS_SEGURANCA.md](COPIAS_SEGURANCA.md)) | **Uma vez, já** |
| Atualizar os marcos OSM | `npm run data:osm-pk`, depois enviar para o GitHub | Mensal (opcional) |
| Atualizar a RRN da IP | `npm run data:rrn`, depois enviar para o GitHub | Quando a IP publicar uma nova versão |
| Ver se as cópias correm | GitHub → Actions → "Cópia de segurança" (verde) | De vez em quando |
| Recuperar a base | [COPIAS_SEGURANCA.md](COPIAS_SEGURANCA.md) §Recuperar | Só em caso de desastre |

Segurança: o frontend só tem a chave **pública** (verificada a cada publicação). A chave de serviço e a palavra-passe da base de dados nunca estão no código. O acesso aos projetos é controlado no servidor (RLS, testado).

## 4. O que falta (e quem decide)

| # | Pendência | Quem | Porquê não está feito |
|---|---|---|---|
| 1 | Testes no telemóvel e tablet (GUIA_TESTES, Partes 1–3 e 6, passos 6.0b–6.0e, 3.5–3.6) | Utilizador | Exige o aparelho, GPS real e HTTPS no terreno |
| 2 | Teste real com 2 contas (partilha, conflitos) | Utilizador | Exige 2 pessoas/contas reais |
| 3 | Teste de campo do percurso GPS (a pé e de carro) e afinação dos filtros | Utilizador | Só no terreno |
| 4 | Registar PK no terreno | Utilizador | Planeado: "vou adicionar o PK quando estiver em campo" |
| 5 | Ativar a cópia real (2 segredos) | Dono do repositório | Envolve a palavra-passe da base, que não pode passar pelo chat |
| 6 | Pedido de dados de PK à IP ([PEDIDO_IP_PK.md](PEDIDO_IP_PK.md)) | Utilizador envia | Mensagem em nome do utilizador |
| 7 | Validar o modelo de relatório | Cliente | Decisão do cliente |
| 8 | Catálogo de sinalização (horizontal/vertical) e áreas por tipo | Cliente fornece o catálogo | Sem catálogo não há tipos oficiais |
| 9 | Validação do sistema de referências PK ([PK_REFERENCIAS_RELATORIO.md](PK_REFERENCIAS_RELATORIO.md)) | Cliente | Critérios de aceitação |
| 10 | Decisão sobre o ArcGIS ([ARCGIS_ESTUDO.md](ARCGIS_ESTUDO.md)) | Cliente | Hoje não é usado nem necessário |
| 11 | RRN na base central (14 partes SQL, `scripts/rrn-to-sql.mjs`) | Opcional | A aplicação já usa a RRN no dispositivo; só é útil para relatórios no servidor |
| 12 | Mosaicos próprios para zonas sem rede prévia (PMTiles) | Avaliação futura | Só se o uso sem rede em zonas novas for necessário |

## 5. Documentos

[PLANO_IMPLEMENTACAO.md](PLANO_IMPLEMENTACAO.md) (registo de todas as etapas) · [GUIA_TESTES.md](GUIA_TESTES.md) · [INTEGRACOES.md](INTEGRACOES.md) · [COPIAS_SEGURANCA.md](COPIAS_SEGURANCA.md) · [SUPABASE_INSTALACAO.md](SUPABASE_INSTALACAO.md) · [PEDIDO_IP_PK.md](PEDIDO_IP_PK.md) · [PK_REFERENCIAS_RELATORIO.md](PK_REFERENCIAS_RELATORIO.md)
