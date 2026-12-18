/**
 * Marcos quilométricos do OpenStreetMap (ficheiro estático gerado por scripts/build-osm-pk.mjs).
 * Fonte NÃO OFICIAL (dados comunitários, ODbL): os PK calculados a partir dela são sempre
 * apresentados como "não oficial" e cedem a prioridade às referências observadas e a dados oficiais.
 */
import { geodesicDistance, type ObservedRef } from '@roadmeasure/geo';

export const OSM_PK_URL = `${import.meta.env.BASE_URL}data/osm-pk.json`;
export const OSM_SOURCE_ID = 'osm';
export const OSM_SOURCE_NAME = 'OpenStreetMap — marcos quilométricos (não oficial)';
/** Opções da calibração dos marcos OSM (processo principal e Web Worker). */
export const OSM_CALIB_OPTS = { sourceName: OSM_SOURCE_NAME, quality: 'nao-oficial' as const, sourceId: OSM_SOURCE_ID };
export const OSM_ATTRIBUTION = 'Marcos PK © contribuidores OpenStreetMap (ODbL)';

export interface OsmPkData {
  source: string;
  license: string;
  attribution: string;
  osmTimestamp: string | null;
  generatedAt: string;
  /** [lon, lat, estrada, pk (m), id OSM, nome no OSM se a rede da IP lhe chamar outro (EN240 → ER240)] */
  markers: [number, number, string, number, number, string?][];
}

let promise: Promise<OsmPkData | null> | null = null;

/** Carrega o ficheiro (uma vez). Sem o ficheiro (ou sem rede e sem cache) devolve null: a aplicação continua sem esta fonte. */
export function loadOsmPk(): Promise<OsmPkData | null> {
  promise ??= fetch(OSM_PK_URL)
    .then((r) => (r.ok ? (r.json() as Promise<OsmPkData>) : null))
    .catch(() => null);
  return promise;
}

/** Diferença de PK (m) até à qual uma referência observada substitui o marco OSM da mesma estrada (o "mesmo quilómetro"). */
export const OSM_REPLACE_PK = 500;

/** Abaixo desta diferença de PK (m) é o mesmo marco. */
const OSM_SAME_PK = 150;
/**
 * Um marco OSM próximo mantém-se se for coerente com a referência: a distância entre os dois bate com a
 * diferença de PK (± 15 %). Sem isto, confirmar 5+550 apagava o marco 6+000 e a correção estendia-se
 * até ao marco seguinte. Numa curva a distância em linha reta é menor: na dúvida, vale a referência.
 */
function coherent(o: ObservedRef, r: ObservedRef): boolean {
  const dPk = Math.abs(r.pk - o.pk);
  if (dPk < OSM_SAME_PK) return false;
  const ratio = dPk / geodesicDistance(o.lonLat, r.lonLat);
  return ratio >= 0.85 && ratio <= 1.15;
}

/**
 * Junta as referências observadas (registadas à mão) aos marcos do OpenStreetMap: cada referência
 * observada SUBSTITUI os marcos OSM da mesma estrada com PK a menos de `OSM_REPLACE_PK` m (salvo os coerentes com ela), e
 * acrescenta-se aos restantes. Assim, uma única referência corrige ou prolonga o troço OSM;
 * duas ou mais formam ainda o seu próprio troço "observado", com prioridade.
 */
export function mergeObservedIntoOsm(osmRefs: ObservedRef[], observed: ObservedRef[]): { refs: ObservedRef[]; replaced: number } {
  const active = observed.filter((r) => r.status !== 'rejeitada');
  const kept = osmRefs.filter((o) => !active.some((r) => r.road === o.road && Math.abs(r.pk - o.pk) < OSM_REPLACE_PK && !coherent(o, r)));
  return { refs: [...kept, ...active], replaced: osmRefs.length - kept.length };
}

/** Converte os marcos em referências para o motor de calibração (validação de sequência, duplicados, escala). */
export function osmToRefs(d: OsmPkData): ObservedRef[] {
  return d.markers.map(([lon, lat, road, pk, id]) => ({
    id: `osm:${id}`,
    road,
    pk,
    lonLat: [lon, lat],
    accuracy: null,
    direction: null,
    heading: null,
    status: 'por-validar',
    createdAt: d.osmTimestamp ?? d.generatedAt,
  }));
}
