import { describe, expect, it } from 'vitest';
import { CRS_LIST, crsByEpsg, epsgFromText, geodesicDistance, inPortugal, lonLatToPtTm06, plausibleCrs, toLonLatFn, type LonLat } from '../src';

describe('sistemas de coordenadas', () => {
  it('cada sistema leva a sua origem conhecida para o sítio certo', () => {
    // ponto central do PT-TM06 (parâmetros oficiais)
    const o = toLonLatFn(3763)!([0, 0]);
    expect(o[0]).toBeCloseTo(-8.13310833, 7);
    expect(o[1]).toBeCloseTo(39.66825833, 7);
    // valores de um conversor externo (ArcGIS Geometry Service, 18/12/2026) para −8,4368 / 40,2167 e −16,91 / 32,65
    const ref: [number, number[], LonLat, number][] = [
      [3763, [-25851.2595, 60939.6504], [-8.4368, 40.2167], 0.01],
      [25829, [547922.4001, 4451961.3309], [-8.4368, 40.2167], 0.01],
      [20791, [-25851.6675, 60940.6934], [-8.4368, 40.2167], 0.01],
      [20790, [174148.3325, 360940.6934], [-8.4368, 40.2167], 0.01],
      [27493, [-25850.499, 60940.9667], [-8.4368, 40.2167], 1.5],
      [27493, [20717.69, -285062.16], [-7.9, 37.1], 1.5],
      [5016, [320860.6514, 3614098.2594], [-16.91, 32.65], 0.01],
    ];
    for (const [epsg, xy, ll, tol] of ref) expect(geodesicDistance(toLonLatFn(epsg)!(xy), ll), `EPSG:${epsg}`).toBeLessThan(tol);
  });

  it('PT-TM06 igual ao conversor já existente', () => {
    const p = lonLatToPtTm06([-8.4368, 40.2167]);
    const back = toLonLatFn(3763)!(p);
    expect(geodesicDistance(back, [-8.4368, 40.2167])).toBeLessThan(0.001);
  });

  it('propõe só sistemas plausíveis e reconhece ambiguidade', () => {
    expect(plausibleCrs([[-8.4, 40.2]]).map((c) => c.epsg)).toEqual([4326, 4258]);
    const tm = plausibleCrs([[-25900, 61070]]).map((c) => c.epsg);
    expect(tm).toContain(3763);
    expect(tm).toContain(27493); // a grandeza dos valores não chega para os distinguir
    expect(plausibleCrs([[320000, 3615000]]).map((c) => c.epsg)).toEqual([5016]);
    expect(plausibleCrs([[1e9, 1e9]])).toEqual([]);
  });

  it('lê o código declarado no ficheiro', () => {
    expect(epsgFromText('urn:ogc:def:crs:EPSG::3763')).toBe(3763);
    expect(epsgFromText('EPSG:25829')).toBe(25829);
    expect(epsgFromText('urn:ogc:def:crs:OGC:1.3:CRS84')).toBe(4326);
    expect(epsgFromText('PROJCS["ETRS_1989_Portugal_TM06",GEOGCS["GCS_ETRS_1989"]]')).toBe(3763);
    expect(epsgFromText('PROJCS["ETRS89 / Portugal TM06",GEOGCS["ETRS89",AUTHORITY["EPSG","4258"]],AUTHORITY["EPSG","3763"]]')).toBe(3763);
    expect(epsgFromText('PROJCS["Datum_73_Hayford_Gauss_IPCC"]')).toBe(27493);
    expect(epsgFromText('PROJCS["Lisboa_Hayford_Gauss_IGeoE"]')).toBeNull(); // duas variantes: escolha explícita
    expect(crsByEpsg(900913)?.epsg).toBe(3857);
    expect(new Set(CRS_LIST.map((c) => c.epsg)).size).toBe(CRS_LIST.length);
    expect(inPortugal([2, 48])).toBe(false);
  });
});
