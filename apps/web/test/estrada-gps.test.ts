/** Estrada e PK da posição GPS: continuidade, dúvida, escolha e novo cálculo. Dados FICTÍCIOS. */
import { beforeEach, describe, expect, it } from 'vitest';
import { SegmentIndex, geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { PkEngine } from '../src/features/pk/pkEngine';
import { useRoadMatch, usableHeading, type MatchInput } from '../src/features/gps/roadMatchStore';
import type { PkAxisRow, PkDataset } from '../src/features/pk/db';
import type { RrnProps } from '../src/features/pk/rrnData';

const at = (m: number, side = 0): LonLat => {
  const p = geodesicDestination([-8.5, 40], 0, m);
  return side ? geodesicDestination(p, 90, side) : p;
};
const line = (side: number) => Array.from({ length: 51 }, (_, i) => at(i * 100, side));
const props = (ref: string): RrnProps => ({ ref, cat: '', cls: 'A', distrito: null, gestao: null, estado: null, n_vias: null });
const [a, b] = [line(0), line(16)];
const rrn = { index: new SegmentIndex([{ coords: a, props: props('A9') }, { coords: b, props: props('EN9') }], 0.01), roadLines: new Map([['A9', [a]], ['EN9', [b]]]) };
const set: PkDataset = { id: 'c', name: 'c', classification: 'oficial', entity: 'x', reference: 'r', notes: '', fileName: '', importedAt: '', markerCount: 0, axisCount: 1, enabled: true };
const ax: PkAxisRow = { id: 1, datasetId: 'c', road: 'A9', pkStart: 10000, pkEnd: 15000, coords: a };
const engine = () => PkEngine.build(rrn, [set], [], [ax], [], null).engine;
const fix = (p: LonLat, o: Partial<MatchInput> = {}): MatchInput => ({ lonLat: p, accuracy: 5, heading: null, speed: 0, ...o });
const S = () => useRoadMatch.getState();

beforeEach(() => S().update(null, null));

describe('estrada e PK por GPS', () => {
  it('em cima da estrada: estrada, PK e sentido de circulação', () => {
    const e = engine();
    S().update(fix(at(1000), { speed: 20, heading: 0 }), e);
    expect(S().match).toMatchObject({ key: 'A9', ambiguous: false });
    expect(S().ident?.pk?.pk).toBeCloseTo(11000, 0);
    expect(S().direction).toBe('crescente');
    S().update(fix(at(900), { speed: 20, heading: 180 }), e);
    expect(S().direction).toBe('decrescente');
  });

  it('a meio de duas paralelas: pede a escolha e respeita-a nas posições seguintes', () => {
    const e = engine();
    S().update(fix(at(1000, 8), { accuracy: 15 }), e);
    expect(S().match?.ambiguous).toBe(true);
    S().choose('A9');
    expect(S().match).toMatchObject({ key: 'A9', ambiguous: false });
    S().update(fix(at(1050, 9), { accuracy: 15 }), e);
    expect(S().match?.key).toBe('A9');
  });

  it('PK recalculados com a mesma posição: atualiza o PK sem contar uma posição nova', () => {
    const f = fix(at(1000));
    S().update(f, engine());
    const before = S().internal;
    const e2 = PkEngine.build(rrn, [set], [], [{ ...ax, pkStart: 20000, pkEnd: 25000 }], [], null).engine;
    S().update(f, e2);
    expect(S().ident?.pk?.pk).toBeCloseTo(21000, 0);
    expect(S().internal).toBe(before);
  });

  it('longe de qualquer estrada: nada é sugerido', () => {
    S().update(fix(at(1000, 900)), engine());
    expect(S().match?.key ?? null).toBeNull();
    expect(S().ident).toBeNull();
  });

  it('parado, o rumo do GPS não é usado', () => {
    expect(usableHeading({ heading: 90, speed: 0.4 })).toBeNull();
    expect(usableHeading({ heading: 90, speed: 10 })).toBe(90);
  });
});
