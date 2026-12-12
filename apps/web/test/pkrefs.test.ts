/**
 * Base de referências de PK observadas: registo, correção, histórico, persistência, migração,
 * sincronização entre utilizadores e cálculo dos PK intermédios a partir da base.
 * DADOS FICTÍCIOS — estrada "A99" inventada; utilizadores "Utilizador A/B (teste)".
 * Corre sobre o código real (Dexie) com IndexedDB em memória (fake-indexeddb), sem rede.
 */
import './browser-env';
import Dexie from 'dexie';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Route, calibrateReferences, geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { pkDb } from '../src/features/pk/db';
import {
  createReference,
  exportPackage,
  importPackage,
  listReferences,
  referenceHistory,
  resolveConflict,
  setReferenceStatus,
  updateReference,
  historyTimestamp,
  type NewReference,
} from '../src/features/pk/refsDb';
import { setUserName } from '../src/features/pk/identity';
import { diff, mergePackage, toObserved, validateInput, type PkReference, type SyncPackage } from '../src/features/pk/refsModel';

const AXIS: LonLat[] = [[-8.4, 40.0], [-8.4, 40.02], [-8.4, 40.05]];
const axis = new Route(AXIS);
const lines = new Map<string, LonLat[][]>([['A99', [AXIS]]]);

/** Referência fictícia a `along` m do início do eixo, 3 m para leste (como se registada por GPS). */
function input(pk: number, along: number, o: Partial<NewReference> = {}): NewReference {
  const [lon, lat] = geodesicDestination(axis.pointAt(along), 90, 3);
  return {
    road: 'A99',
    pk,
    lon,
    lat,
    accuracy: 4,
    direction: null,
    heading: null,
    coordSource: 'gps',
    observedIn: 'IPKm',
    user: 'Utilizador A (teste)',
    notes: 'TESTE — dados fictícios',
    observedAt: '2026-12-11T10:00:00.000Z',
    ...o,
  };
}

/** "Trocar de dispositivo": guarda o estado atual e repõe outro (base limpa + importação do pacote). */
async function snapshot(): Promise<SyncPackage> {
  return exportPackage();
}
async function restore(pkg: SyncPackage | null, user: string, device: string) {
  await pkDb.refs.clear();
  await pkDb.refHistory.clear();
  localStorage.setItem('roadmeasure.deviceId', device);
  setUserName(user);
  if (pkg) await importPackage(pkg);
}

describe('migração v1 → v2 (referências manuais da v0.2)', () => {
  beforeAll(async () => {
    // base antiga, como ficou na v0.2, com uma referência manual e um conjunto importado
    const v1 = new Dexie('roadmeasure-pk');
    v1.version(1).stores({ datasets: 'id, classification, importedAt', markers: '++id, datasetId, road', axes: '++id, datasetId, road' });
    await v1.table('datasets').bulkAdd([
      { id: 'manual', name: 'Referências manuais', classification: 'manual' },
      { id: 'ds1', name: 'Conjunto importado (teste)', classification: 'nao-oficial' },
    ]);
    await v1.table('markers').bulkAdd([
      { datasetId: 'manual', road: 'A99', pk: 5000, lon: -8.4, lat: 40.001, createdAt: '2026-01-01T00:00:00.000Z' },
      { datasetId: 'ds1', road: 'A99', pk: 7000, lon: -8.4, lat: 40.02 },
    ]);
    v1.close();
  });

  it('converte as referências manuais em referências observadas por validar, sem perder dados importados', async () => {
    await pkDb.open();
    const refs = await listReferences();
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ road: 'A99', pk: 5000, status: 'por-validar', coordSource: 'mapa' });
    const h = await referenceHistory(refs[0].id);
    expect(h[0].reason).toMatch(/Migração automática/);
    expect(await pkDb.markers.where('datasetId').equals('manual').count()).toBe(0);
    expect(await pkDb.markers.where('datasetId').equals('ds1').count()).toBe(1);
    expect(await pkDb.datasets.get('manual')).toBeUndefined();
    expect(await pkDb.datasets.get('ds1')).toBeDefined();
  });
});

describe('registo, correção e histórico', () => {
  beforeEach(() => restore(null, 'Utilizador A (teste)', 'dispositivo-A'));

  it('registo por GPS: guarda PK, posição, precisão, utilizador, data e estado "por validar"', async () => {
    const r = await createReference(input(12450, 1450));
    const [stored] = await listReferences();
    expect(stored).toEqual(r);
    expect(stored).toMatchObject({ road: 'A99', pk: 12450, accuracy: 4, coordSource: 'gps', observedIn: 'IPKm', status: 'por-validar', rev: 1, deviceId: 'dispositivo-A' });
    const h = await referenceHistory(r.id);
    expect(h.map((x) => x.action)).toEqual(['criada']);
    expect(h[0].user).toBe('Utilizador A (teste)');
  });

  it('coordenadas introduzidas manualmente', async () => {
    const r = await createReference(input(12000, 1000, { coordSource: 'manual', accuracy: null, lon: -8.39996, lat: 40.009 }));
    expect(r).toMatchObject({ coordSource: 'manual', accuracy: null, lon: -8.39996, lat: 40.009 });
  });

  it('rejeita dados inválidos (sem utilizador, PK inválido, fora de Portugal)', async () => {
    await expect(createReference(input(12000, 1000, { user: '' }))).rejects.toThrow(/utilizador/i);
    await expect(createReference(input(-5, 1000))).rejects.toThrow(/PK/);
    await expect(createReference(input(1000, 1000, { lon: 2.35, lat: 48.85 }))).rejects.toThrow(/Portugal/);
    expect(await listReferences()).toHaveLength(0);
  });

  it('correção: exige motivo, incrementa revisão e regista "de → para" no histórico', async () => {
    const r = await createReference(input(12450, 1450));
    await expect(updateReference(r.id, { pk: 12540 }, '')).rejects.toThrow(/motivo/);
    const c = await updateReference(r.id, { pk: 12540 }, 'PK mal transcrito (teste)');
    expect(c.pk).toBe(12540);
    expect(c.rev).toBe(2);
    const h = await referenceHistory(r.id);
    expect(h.map((x) => x.action)).toEqual(['criada', 'editada']);
    expect(h[1].changes.pk).toEqual({ from: 12450, to: 12540 });
    expect(h[1].reason).toBe('PK mal transcrito (teste)');
  });

  it('validar / rejeitar / repor — nunca apaga; rejeição exige motivo', async () => {
    const r = await createReference(input(12000, 1000));
    await setReferenceStatus(r.id, 'validada', '');
    await expect(setReferenceStatus(r.id, 'rejeitada', '')).rejects.toThrow(/motivo/);
    await setReferenceStatus(r.id, 'rejeitada', 'Local errado (teste)');
    await setReferenceStatus(r.id, 'por-validar', 'Reposta');
    expect(await listReferences()).toHaveLength(1);
    expect((await referenceHistory(r.id)).map((x) => x.action)).toEqual(['criada', 'validada', 'rejeitada', 'reposta']);
  });

  it('histórico: ações no mesmo milissegundo mantêm a ordem (hora sempre crescente)', () => {
    const t = Date.parse('2030-01-01T00:00:00.000Z');
    const a = historyTimestamp(t), b = historyTimestamp(t), c = historyTimestamp(t - 5);
    expect(a < b && b < c).toBe(true);
    expect(historyTimestamp(t + 60_000)).toBe('2030-01-01T00:01:00.000Z'); // relógio normal volta a mandar
  });

  it('persistência: os dados sobrevivem ao fecho e reabertura da base', async () => {
    const r = await createReference(input(12000, 1000));
    await updateReference(r.id, { notes: 'alterada' }, 'teste');
    pkDb.close();
    await pkDb.open();
    const [again] = await listReferences();
    expect(again).toMatchObject({ id: r.id, notes: 'alterada', rev: 2 });
    expect(await referenceHistory(r.id)).toHaveLength(2);
  });
});

describe('cálculo de PK intermédios a partir da base', () => {
  beforeEach(() => restore(null, 'Utilizador A (teste)', 'dispositivo-A'));

  it('A99 12+000 e 13+000 registadas → 11 PK calculados a cada 100 m; rejeitada deixa de contar', async () => {
    const a = await createReference(input(12000, 1000));
    await createReference(input(13000, 2000));
    let calib = calibrateReferences(lines, (await listReferences()).map(toObserved));
    expect(calib.runs[0].route.ticks(100).map((t) => t.pk)).toEqual([12000, 12100, 12200, 12300, 12400, 12500, 12600, 12700, 12800, 12900, 13000]);
    expect(calib.runs[0].route.quality).toBe('observado');

    await setReferenceStatus(a.id, 'rejeitada', 'teste');
    calib = calibrateReferences(lines, (await listReferences()).map(toObserved));
    expect(calib.runs).toHaveLength(0);
  });

  it('PK decrescente e referência incompatível detetada sem substituição automática', async () => {
    await createReference(input(20000, 1000));
    await createReference(input(19000, 2000));
    await createReference(input(17000, 3000)); // 2 km de PK em 1 km de estrada → incompatível
    const calib = calibrateReferences(lines, (await listReferences()).map(toObserved));
    expect(calib.runs[0].route.direction).toBe('decrescente');
    expect(calib.issues.map((i) => i.code)).toContain('mudanca-alinhamento');
    expect(await listReferences()).toHaveLength(3);
  });

  it('duplicada registada por engano é assinalada e não é usada', async () => {
    await createReference(input(12000, 1000));
    const dup = await createReference(input(12000, 1004, { accuracy: 9 }));
    await createReference(input(13000, 2000));
    const calib = calibrateReferences(lines, (await listReferences()).map(toObserved));
    expect(calib.issues.find((i) => i.refId === dup.id)?.code).toBe('duplicada');
    expect(calib.used.has(dup.id)).toBe(false);
    expect(calib.runs).toHaveLength(1);
  });
});

describe('sincronização entre utilizadores (pacotes)', () => {
  it('A regista, B recebe, B corrige, A recebe a correção (avanço sem conflito)', async () => {
    await restore(null, 'Utilizador A (teste)', 'dispositivo-A');
    const r = await createReference(input(12000, 1000));
    const pkgA1 = await snapshot();

    await restore(pkgA1, 'Utilizador B (teste)', 'dispositivo-B');
    expect(await listReferences()).toHaveLength(1);
    await updateReference(r.id, { accuracy: 2 }, 'Remedida no local (teste)');
    await createReference(input(13000, 2000, { user: 'Utilizador B (teste)' }));
    const pkgB = await snapshot();

    await restore(pkgA1, 'Utilizador A (teste)', 'dispositivo-A');
    const res = await importPackage(pkgB);
    expect(res).toMatchObject({ added: 1, updated: 1, conflicts: 0 });
    const mine = await pkDb.refs.get(r.id);
    expect(mine).toMatchObject({ accuracy: 2, conflict: null });
    expect((await referenceHistory(r.id)).map((h) => h.action)).toEqual(['criada', 'editada']);
  });

  it('pacote antigo não desfaz uma correção local mais recente', async () => {
    await restore(null, 'Utilizador A (teste)', 'dispositivo-A');
    const r = await createReference(input(12000, 1000));
    const old = await snapshot();
    await updateReference(r.id, { pk: 12010 }, 'corrigido (teste)');
    const res = await importPackage(old);
    expect(res).toMatchObject({ updated: 0, conflicts: 0 });
    expect((await pkDb.refs.get(r.id))!.pk).toBe(12010);
  });

  it('alterações simultâneas → conflito; nada é substituído até o utilizador decidir', async () => {
    await restore(null, 'Utilizador A (teste)', 'dispositivo-A');
    const r = await createReference(input(12000, 1000));
    const base = await snapshot();

    await restore(base, 'Utilizador B (teste)', 'dispositivo-B');
    await updateReference(r.id, { pk: 12100 }, 'B: leitura IPKm diferente (teste)');
    const pkgB = await snapshot();

    await restore(base, 'Utilizador A (teste)', 'dispositivo-A');
    await updateReference(r.id, { notes: 'A: nota' }, 'A: nota (teste)');
    const res = await importPackage(pkgB);
    expect(res.conflicts).toBe(1);
    let cur = (await pkDb.refs.get(r.id))!;
    expect(cur.pk).toBe(12000); // a local mantém-se
    expect(cur.conflict?.pk).toBe(12100); // a recebida fica à espera de decisão
    const actions = (await referenceHistory(r.id)).map((h) => h.action);
    expect(actions).toContain('conflito');
    expect(actions.filter((a) => a === 'editada')).toHaveLength(2); // histórico das duas partes

    await resolveConflict(r.id, 'recebida');
    cur = (await pkDb.refs.get(r.id))!;
    expect(cur).toMatchObject({ pk: 12100, conflict: null });
    expect((await referenceHistory(r.id)).at(-1)!.action).toBe('conflito-resolvido');

    // A envia a decisão a B: B avança sem novo conflito
    const pkgA = await snapshot();
    await restore(pkgB, 'Utilizador B (teste)', 'dispositivo-B');
    const resB = await importPackage(pkgA);
    expect(resB.conflicts).toBe(0);
    expect((await pkDb.refs.get(r.id))!.pk).toBe(12100);
  });

  it('importar o mesmo pacote duas vezes não duplica nada', async () => {
    await restore(null, 'Utilizador A (teste)', 'dispositivo-A');
    await createReference(input(12000, 1000));
    const p = await snapshot();
    const r1 = await importPackage(p);
    const r2 = await importPackage(p);
    expect(r1).toMatchObject({ added: 0, unchanged: 1 });
    expect(r2).toMatchObject({ added: 0, unchanged: 1 });
    expect(await pkDb.refs.count()).toBe(1);
    expect(await pkDb.refHistory.count()).toBe(1);
  });

  it('recusa ficheiros que não são pacotes de referências', () => {
    expect(() => mergePackage([], [], { format: 'outro' } as unknown as SyncPackage, { user: 'x', deviceId: 'y' })).toThrow(/não é um pacote/);
  });
});

describe('modelo', () => {
  it('validateInput e diff', () => {
    expect(validateInput({ road: '', pk: 1, lon: -8.4, lat: 40, user: 'x', accuracy: null })).toContain('Indique a estrada.');
    const a = { pk: 1, road: 'A99', notes: '' } as PkReference;
    expect(diff(a, { ...a, pk: 2 })).toEqual({ pk: { from: 1, to: 2 } });
  });
});
