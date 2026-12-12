/**
 * Marcos quilométricos do OpenStreetMap (ficheiro estático gerado por scripts/build-osm-pk.mjs).
 * Fonte NÃO OFICIAL (dados comunitários, ODbL): os PK calculados a partir dela são sempre
 * apresentados como "não oficial" e cedem a prioridade às referências observadas e a dados oficiais.
 */
import type { ObservedRef } from '@roadmeasure/geo';

export const OSM_PK_URL = `${import.meta.env.BASE_URL}data/osm-pk.json`;
export const OSM_SOURCE_ID = 'osm';
export const OSM_SOURCE_NAME = 'OpenStreetMap — marcos quilométricos (não oficial)';
export const OSM_ATTRIBUTION = 'Marcos PK © contribuidores OpenStreetMap (ODbL)';

export interface OsmPkData {
  source: string;
  license: string;
  attribution: string;
  osmTimestamp: string | null;
  generatedAt: string;
  /** [lon, lat, estrada, pk (m), id OSM] */
  markers: [number, number, string, number, number][];
}

let promise: Promise<OsmPkData | null> | null = null;

/** Carrega o ficheiro (uma vez). Sem o ficheiro (ou sem rede e sem cache) devolve null: a aplicação continua sem esta fonte. */
export function loadOsmPk(): Promise<OsmPkData | null> {
  promise ??= fetch(OSM_PK_URL)
    .then((r) => (r.ok ? (r.json() as Promise<OsmPkData>) : null))
    .catch(() => null);
  return promise;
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
