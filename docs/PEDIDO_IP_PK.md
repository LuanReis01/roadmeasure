# Pedido à Infraestruturas de Portugal — dados georreferenciados de PK

Rascunho para envio pelo responsável do projeto. O RoadMeasure não envia este pedido automaticamente.

**Canais possíveis (escolher um):**
- pedido de dados no portal dados.gov.pt, na página da organização Infraestruturas de Portugal (fica público);
- contacto institucional da IP para dados abertos e reutilização de informação (ver a página "acesso gratuito a dados digitais" no site da IP);
- ao abrigo da Lei n.º 26/2016 (acesso aos documentos administrativos e reutilização), se não houver resposta pelos canais anteriores.

---

**Assunto:** Pedido de disponibilização de dados de pontos quilométricos (PK) georreferenciados da rede rodoviária

Exmos. Senhores,

Estou a desenvolver o RoadMeasure, uma aplicação web para levantamento e medição de sinalização rodoviária em Portugal, que usa referências de pontos quilométricos (PK) para localizar elementos na via.

Já usamos o conjunto "Rede Rodoviária Nacional" publicado pela IP no dados.gov.pt (CC-BY 4.0) e o serviço WFS INSPIRE da rede de autoestradas. Verificámos que nenhum dos dois inclui a referenciação quilométrica: não há marcos (MarkerPost), PK inicial e final dos troços nem valores de medida (M) nos eixos. O IPKm permite consultar PK individualmente, mas não disponibiliza dados para reutilização.

Vimos por isso pedir, se possível em formato aberto:

1. **Marcos quilométricos georreferenciados** (por estrada: designação, PK, coordenadas e, se existir, o sentido ou lado da via); **ou**
2. **Eixos da rede com referenciação linear**: PK inicial e final de cada troço, ou geometria com valores M (por exemplo, Shapefile/GeoPackage PolylineM, ou um serviço WFS/ArcGIS com a camada de rotas calibradas).

Pedimos também que nos indiquem:
- a **licença** de reutilização (de preferência CC-BY 4.0, como a da RRN);
- a **data de referência** e a **periodicidade de atualização** dos dados;
- o **sistema de coordenadas** e a precisão posicional esperada;
- se os dados abrangem toda a rede sob gestão da IP e quais as subconcessões ou concessões que estão excluídas.

Os dados seriam usados apenas para localizar medições e inventário de sinalização. Seriam identificados na aplicação como **dados oficiais da IP**, com a atribuição e a data indicadas por V. Exas., e substituiriam as aproximações que usamos hoje: referências observadas no terreno e marcos comunitários do OpenStreetMap, ambos classificados como "não oficial".

Agradecemos desde já a atenção e ficamos disponíveis para qualquer esclarecimento.

Com os melhores cumprimentos,

[Nome]
[Função / entidade]
[Contacto]

---

**Depois da resposta:** se os dados forem disponibilizados, importam-se como conjunto **Oficial** (separador Camadas → Importar dados de PK, com entidade e referência do documento), ou acrescenta-se um script em `scripts/` como o `build-rrn.mjs`. Ver `docs/INTEGRACOES.md` §6.
