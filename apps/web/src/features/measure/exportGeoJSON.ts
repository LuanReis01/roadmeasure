/**
 * Exportação provisória das medições em GeoJSON (RFC 7946, WGS84). Os relatórios completos
 * (PDF, XLSX, CSV, KML) são da Fase 6.
 */
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { formatPk, isOrthoKind, openRing, orthoOutline } from '@roadmeasure/geo';
import { splitAtBreaks } from '../../map/measureLayer';
import { roleOf } from './lineRole';
import { isOrthoMeta, isRouteMeta, quantities, type Measurement } from './db';

export function measurementsToGeoJSON(list: Measurement[]): FeatureCollection {
  const features: Feature[] = list.map((m) => {
    const q = quantities(m);
    const ring = openRing(m.coords);
    const geometry: Geometry =
      isOrthoKind(m.kind)
        ? { type: 'LineString', coordinates: orthoOutline(m.kind, m.coords) }
        : m.kind === 'linha' || m.kind === 'distancia'
        ? { type: 'LineString', coordinates: m.coords }
        : m.kind === 'percurso'
          ? { type: 'MultiLineString', coordinates: splitAtBreaks(m.coords, m.breaks ?? []).filter((p) => p.length >= 2) }
        : m.kind === 'area'
          ? { type: 'Polygon', coordinates: [[...ring, ring[0]]] }
          : { type: 'MultiPoint', coordinates: m.coords };
    return {
      type: 'Feature',
      id: m.id,
      geometry,
      properties: {
        nome: m.name,
        tipo: m.kind,
        origem: m.origin,
        // E5: metadados do cálculo pela estrada (null nas outras origens)
        calculo_estrada: m.origin === 'estrada' && isRouteMeta(m.route) ? m.route : null,
        posicao: roleOf(m),
        // rotundas: estimativa por ortofoto (imagem, ano, resolução, incerteza) e os pontos marcados
        ortofoto: isOrthoMeta(m.route) ? m.route : null,
        pontos_marcados: isOrthoKind(m.kind) ? m.coords : null,
        comprimento_m: m.kind === 'pontos' ? null : round(q.geo.length, 3),
        nao_contado_m: m.kind === 'percurso' ? round(q.geo.excludedLength, 3) : null,
        area_m2: m.kind === 'area' ? round(q.geo.area, 3) : null,
        largura_m: m.width,
        multiplicador: m.multiplier,
        quantidade: round(q.main.value, 3),
        unidade: q.main.unit,
        area_pintada_m2: q.extra ? round(q.extra.value, 3) : null,
        estrada: m.road,
        pk_inicio: m.pkStart !== null ? formatPk(m.pkStart) : null,
        pk_fim: m.pkEnd !== null ? formatPk(m.pkEnd) : null,
        pk_classificacao: m.pkQuality,
        pk_fonte: m.pkSource,
        gps_precisao_m: m.gpsAccuracy,
        observacoes: m.notes,
        projeto: m.projectId,
        utilizador: m.createdBy,
        revisao: m.rev,
        versao_calculo: m.calcVersion,
        criado: m.createdAt,
        alterado: m.updatedAt,
        metodo: 'geodésico WGS84 (Karney / GeographicLib)',
      },
    };
  });
  return { type: 'FeatureCollection', features };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export function downloadGeoJSON(list: Measurement[], baseName: string) {
  const blob = new Blob([JSON.stringify(measurementsToGeoJSON(list), null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName.replace(/[^\w\-+ ]+/g, '_').trim() || 'medicoes'}.geojson`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
