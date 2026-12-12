import { describe, expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { detectFields, extractPkData, lonLatToPtTm06 } from '@roadmeasure/geo';
import { kmlToFeatures, normalizeGeoJson } from '../src/features/pk/fileImport';

describe('KML', () => {
  it('Placemarks com ExtendedData → marcos', () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>A25 1+000</name>
    <ExtendedData><Data name="estrada"><value>A25</value></Data><Data name="pk"><value>1+000</value></Data></ExtendedData>
    <Point><coordinates>-8.5,40.6,0</coordinates></Point></Placemark>
  <Placemark><name>sem pk</name>
    <ExtendedData><Data name="estrada"><value>A25</value></Data></ExtendedData>
    <Point><coordinates>-8.49,40.6,0</coordinates></Point></Placemark>
</Document></kml>`;
    const features = kmlToFeatures(text, new DOMParser());
    expect(features).toHaveLength(2);
    const mapping = detectFields(Object.keys(features[0].properties ?? {}));
    const r = extractPkData(features, { mapping, pkUnit: 'km' });
    expect(r.markers).toEqual([expect.objectContaining({ road: 'A25', pk: 1000, lonLat: [-8.5, 40.6] })]);
    expect(r.issues).toHaveLength(1);
  });

  it('KML inválido é rejeitado', () => {
    expect(() => kmlToFeatures('<kml><Placemark>', new DOMParser())).toThrow();
  });
});

describe('GeoJSON', () => {
  it('WGS84 inalterado', () => {
    const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-8, 40] } }] };
    expect(normalizeGeoJson(fc).note).toBeUndefined();
  });

  it('PT-TM06 convertido para WGS84', () => {
    const xy = lonLatToPtTm06([-8.4, 40.2]);
    const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: xy } }] };
    const r = normalizeGeoJson(fc);
    expect(r.note).toContain('PT-TM06');
    const c = (r.features[0].geometry as { coordinates: number[] }).coordinates;
    expect(c[0]).toBeCloseTo(-8.4, 7);
    expect(c[1]).toBeCloseTo(40.2, 7);
  });

  it('rejeita conteúdo que não é GeoJSON', () => {
    expect(() => normalizeGeoJson({ foo: 1 })).toThrow();
    expect(() =>
      normalizeGeoJson({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [5e6, 5e6] } }] }),
    ).toThrow();
  });
});
