/** Exportação das referências observadas e dos PK calculados (CSV, GeoJSON). */
import { formatPk } from '@roadmeasure/geo';
import type { FeatureCollection } from 'geojson';
import type { PkEngine } from './pkEngine';
import type { PkReference } from './refsModel';

const CSV_COLS = ['id', 'estrada', 'pk', 'pk_m', 'latitude', 'longitude', 'precisao_m', 'sentido', 'origem_posicao', 'pk_lido_em', 'utilizador', 'data_observacao', 'estado', 'revisao', 'problemas', 'observacoes'] as const;

const esc = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function issuesText(engine: PkEngine | null, id: string): string {
  return (engine?.issuesByRef.get(id) ?? []).map((i) => `${i.severity}: ${i.message}`).join(' | ');
}

/** CSV (separador ";", UTF-8 com BOM para abrir corretamente no Excel). */
export function refsToCsv(refs: PkReference[], engine: PkEngine | null): string {
  const rows = refs.map((r) =>
    [
      r.id,
      r.road,
      formatPk(r.pk),
      r.pk,
      r.lat.toFixed(7),
      r.lon.toFixed(7),
      r.accuracy ?? '',
      r.direction ?? '',
      r.coordSource,
      r.observedIn,
      r.user,
      r.observedAt,
      r.status,
      r.rev,
      issuesText(engine, r.id),
      r.notes,
    ]
      .map(esc)
      .join(';'),
  );
  return '﻿' + [CSV_COLS.join(';'), ...rows].join('\r\n');
}

export function refsToGeoJSON(refs: PkReference[], engine: PkEngine | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: refs.map((r) => ({
      type: 'Feature',
      id: r.id,
      geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
      properties: {
        tipo: 'PK observado',
        estrada: r.road,
        pk: formatPk(r.pk),
        pk_m: r.pk,
        precisao_m: r.accuracy,
        sentido: r.direction,
        origem_posicao: r.coordSource,
        pk_lido_em: r.observedIn,
        utilizador: r.user,
        data_observacao: r.observedAt,
        estado: r.status,
        revisao: r.rev,
        usada_no_calculo: engine?.refCalib.used.has(r.id) ?? null,
        problemas: issuesText(engine, r.id),
        observacoes: r.notes,
      },
    })),
  };
}

/** PK CALCULADOS (a cada 100 m) a partir das referências observadas. */
export function calculatedToGeoJSON(engine: PkEngine, road?: string): FeatureCollection {
  const t = engine.ticksGeoJSON(100);
  return {
    type: 'FeatureCollection',
    features: t.features
      .filter((f) => f.properties!.quality === 'observado' && (!road || f.properties!.road === road))
      .map((f) => ({
        type: 'Feature',
        geometry: f.geometry,
        properties: { tipo: 'PK calculado', estrada: f.properties!.road, pk: f.properties!.label, pk_m: f.properties!.pk, qualidade_calibracao: f.properties!.calib, metodo: 'interpolação linear ao longo do eixo entre referências observadas' },
      })),
  };
}

export function download(content: string, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
