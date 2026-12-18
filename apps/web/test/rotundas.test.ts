/**
 * Rotunda (perímetro) e meia rotunda (arco) sobre a ortofoto (v0.24.0): fluxo na aplicação,
 * metadados guardados (imagem, ano, resolução, zoom, incerteza), regras da imagem (só a ortofoto
 * DGT 2025 ou 2021; a OrtoSat2023 é só consulta), exportação e servidor com a migração 0011.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, geodesicDistance, type LonLat } from '@roadmeasure/geo';
import { applyMigration, asUser, createDb, createUser } from '../../../db/test/pg';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { isOrthoMeta, measureDb, quantities, type Measurement } from '../src/features/measure/db';
import { buildOrthoMeta, orthoBlocker, ORTHO_HARD_MIN_ZOOM } from '../src/features/measure/orthoMeasure';
import { measurementsToGeoJSON } from '../src/features/measure/exportGeoJSON';
import { IMAGERY } from '../src/map/basemaps';
import { useMapStore } from '../src/store/mapStore';
import { toServer } from '../src/features/sync/syncEngine';
import type { OpResult, PullResult, ServerOp } from '../src/features/sync/remote';

const C: LonLat = [-8.6291, 41.1579]; // centro de uma rotunda fictícia (Porto)
const ring = (r: number, az: number[]) => az.map((a) => geodesicDestination(C, a, r));

beforeEach(async () => {
  await measureDb.measurements.clear();
  useMeasureStore.getState().cancel();
  const m = useMapStore.getState();
  m.setBaseMode('map');
  m.setImagery('dgt-ortosat2023');
  m.setZoom(19);
  await useMeasureStore.getState().load();
});

describe('imagens: licença e resolução', () => {
  it('só as ortofotos DGT (25 cm) servem para medir; a OrtoSat2023 (licença Airbus/DGT) é só consulta', () => {
    const o21 = IMAGERY.find((i) => i.id === 'dgt-ortos2021')!;
    expect(IMAGERY.find((i) => i.id === 'dgt-ortos2025')).toMatchObject({ measurable: true, year: 2025, gsd: 0.25 });
    const s23 = IMAGERY.find((i) => i.id === 'dgt-ortosat2023')!;
    expect(o21).toMatchObject({ measurable: true, year: 2021, gsd: 0.25 });
    expect(s23).toMatchObject({ measurable: false, year: 2023, gsd: 0.3 });
  });

  it('bloqueios: mapa sem imagem, imagem de consulta, zoom insuficiente', () => {
    expect(orthoBlocker('map', 'dgt-ortos2021', 19)).toMatch(/Satélite/);
    expect(orthoBlocker('satellite', 'dgt-ortosat2023', 19)).toMatch(/só de consulta/);
    expect(orthoBlocker('hybrid', 'dgt-ortos2021', ORTHO_HARD_MIN_ZOOM - 0.5)).toMatch(/Aproxime/);
    expect(orthoBlocker('satellite', 'dgt-ortos2021', 18)).toBeNull();
    // serviço da DGT em falha (ex.: certificado expirado): não se mede sem ver a imagem
    expect(orthoBlocker('satellite', 'dgt-ortos2021', 19, 'dgt-ortos2021')).toMatch(/não está a carregar/);
    expect(orthoBlocker('satellite', 'dgt-ortos2021', 19, 'dgt-ortosat2023')).toBeNull();
    // fora da cobertura (Funchal) não há ortofoto
    expect(orthoBlocker('satellite', 'dgt-ortos2021', 19, null, [[-16.91, 32.65]])).toMatch(/Fora da cobertura/);
    expect(orthoBlocker('satellite', 'dgt-ortos2021', 19, null, [C])).toBeNull();
  });
});

describe('rotunda na aplicação', () => {
  it('iniciar põe o mapa na ortofoto mais recente (modo Satélite)', () => {
    useMeasureStore.getState().startDraw('rotunda');
    expect(useMapStore.getState()).toMatchObject({ baseMode: 'satellite', imagery: 'dgt-ortos2025' });
  });

  it('guardar: tipo, pontos marcados, perímetro e metadados da estimativa', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('rotunda');
    for (const p of ring(14, [0, 60, 120, 180, 240, 300])) st.addVertex(p);
    const saved = (await st.finish())!;
    expect(saved).toMatchObject({ kind: 'rotunda', name: 'Rotunda 1', origin: 'desenho' });
    expect(saved.coords).toHaveLength(6);
    const q = quantities(saved);
    expect(q.main.unit).toBe('m');
    expect(q.main.value).toBeCloseTo(2 * Math.PI * 14, 2);
    expect(q.main.formula).toMatch(/perímetro .* m, na ortofoto/);
    expect(isOrthoMeta(saved.route)).toBe(true);
    const meta = saved.route as Extract<Measurement['route'], { metodo: 'ortofoto-circulo' }>;
    expect(meta).toMatchObject({ estimativa: true, imagem: { id: 'dgt-ortos2025', ano: 2025, resolucaoM: 0.25 }, zoom: 19, incertezaPontoM: 0.25 });
    expect(meta.comprimentoM).toBeCloseTo(2 * Math.PI * 14, 2);
    expect(meta.incertezaM).toBeGreaterThan(0);
    expect(meta.anguloGraus).toBeCloseTo(300, 0);
  });

  it('corrigir um ponto (editar a geometria) recalcula o perímetro e os metadados', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('rotunda');
    for (const p of ring(14, [0, 72, 144, 216, 288])) st.addVertex(p);
    const saved = (await st.finish())!;
    useMeasureStore.getState().editGeometry(saved.id);
    useMeasureStore.getState().setCoords(ring(16, [0, 72, 144, 216, 288]));
    const edited = (await useMeasureStore.getState().finish())!;
    expect(quantities(edited).main.value).toBeCloseTo(2 * Math.PI * 16, 2);
    expect((edited.route as { comprimentoM: number }).comprimentoM).toBeCloseTo(2 * Math.PI * 16, 2);
  });

  it('cancelar não guarda nada', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('rotunda');
    for (const p of ring(14, [0, 120, 240])) st.addVertex(p);
    st.cancel();
    expect(await measureDb.measurements.count()).toBe(0);
  });
});

describe('meia rotunda na aplicação', () => {
  it('arco de 180° marcado por ordem: comprimento πR', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('meia-rotunda');
    for (const p of ring(18, [90, 135, 180, 225, 270])) st.addVertex(p);
    const saved = (await st.finish())!;
    expect(saved).toMatchObject({ kind: 'meia-rotunda', name: 'Meia rotunda 1' });
    expect(quantities(saved).main.value).toBeCloseTo(Math.PI * 18, 2);
    expect((saved.route as { anguloGraus: number }).anguloGraus).toBeCloseTo(180, 0);
  });
});

describe('metadados e exportação', () => {
  it('a incerteza guardada diminui com o zoom até ao limite da imagem', () => {
    const pts = ring(20, [0, 45, 90, 135, 180, 225, 270, 315]);
    const z15 = buildOrthoMeta('rotunda', pts, 15, 'dgt-ortos2021');
    const z19 = buildOrthoMeta('rotunda', pts, 19, 'dgt-ortos2021');
    expect(z15.incertezaPontoM).toBeGreaterThan(1);
    expect(z19.incertezaPontoM).toBe(0.25);
    expect(z15.incertezaM).toBeGreaterThan(z19.incertezaM);
    expect(z15.comprimentoM).toBe(z19.comprimentoM);
  });

  it('GeoJSON/GeoPackage: o círculo ajustado como linha, com os pontos marcados e os metadados', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('rotunda');
    for (const p of ring(14, [0, 90, 180, 270])) st.addVertex(p);
    const saved = (await st.finish())!;
    const [f] = measurementsToGeoJSON([saved]).features;
    expect(f.geometry.type).toBe('LineString');
    const line = (f.geometry as { coordinates: LonLat[] }).coordinates;
    expect(geodesicDistance(line[0], line[line.length - 1])).toBeLessThan(0.001);
    for (const p of line) expect(geodesicDistance(C, p)).toBeCloseTo(14, 2);
    expect(f.properties).toMatchObject({ tipo: 'rotunda', unidade: 'm', calculo_estrada: null });
    expect(f.properties!.ortofoto).toMatchObject({ metodo: 'ortofoto-circulo', imagem: { ano: 2025 } });
    expect(f.properties!.pontos_marcados).toHaveLength(4);
  });
});

describe('servidor: migração 0011', () => {
  const U = '00000000-0000-4000-8000-00000000e011';
  const P = crypto.randomUUID();
  let db: PGlite;
  const push = async (ops: ServerOp[]) => {
    await asUser(db, U);
    return (await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)])).rows[0].r;
  };
  const pull = async () => {
    await asUser(db, U);
    return (await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', ['0', null])).rows[0].r;
  };
  const roundaboutOp = () => {
    const m: Measurement = {
      id: crypto.randomUUID(), name: 'Rotunda 1', kind: 'rotunda', coords: ring(14, [0, 90, 180, 270]), origin: 'desenho', width: null,
      multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), projectId: P, rev: 1, deviceId: 'd', createdBy: 'teste',
      updatedBy: 'teste', deletedAt: null, calcVersion: 1, breaks: null, trackId: null,
      route: buildOrthoMeta('rotunda', ring(14, [0, 90, 180, 270]), 19, 'dgt-ortos2021'),
    };
    return { op_id: crypto.randomUUID(), entity: 'measurement' as const, id: m.id, base_rev: null, data: toServer(m, P) };
  };

  beforeAll(async () => {
    db = await createDb('0010');
    await createUser(db, U, 'Utilizador 0011 (teste)');
    const [r] = await push([{ op_id: crypto.randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'Rotundas (teste)', deviceId: 'd' } }]);
    expect(r.status).toBe('aplicada');
  }, 120000);

  it('sem a 0011: a rotunda é recusada e fica na fila (nada se perde no aparelho)', async () => {
    const [r] = await push([roundaboutOp()]);
    expect(r.status).toBe('recusada');
  });

  it('com a 0011 (repetível): aceite, com os pontos, o perímetro e os metadados da ortofoto', async () => {
    await applyMigration(db, '0011_rotundas.sql');
    await applyMigration(db, '0011_rotundas.sql');
    const op = roundaboutOp();
    const [r] = await push([op]);
    expect(r.status).toBe('aplicada');
    const got = (await pull()).changes.find((c) => c.id === op.id)!;
    expect(got.data).toMatchObject({ kind: 'rotunda', route: { metodo: 'ortofoto-circulo', imagem: { ano: 2021 } } });
    expect((got.data as { coords: LonLat[] }).coords).toHaveLength(4);
    expect((got.data as { calc: { length_m: number } }).calc.length_m).toBeCloseTo(2 * Math.PI * 14, 2);
  });

  it('as regras dos tipos existentes não mudam (2 pontos continua a exigir exatamente 2)', async () => {
    const op = roundaboutOp();
    const [r] = await push([{ ...op, data: { ...op.data, kind: 'distancia' } }]);
    expect(r.status).toBe('recusada');
  });
});
