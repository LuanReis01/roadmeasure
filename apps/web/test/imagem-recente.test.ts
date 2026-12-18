/** Ortofotos DGT 2025 como imagem principal; quem tinha outra guardada passa uma vez para a nova. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'roadmeasure.mapPrefs.v1';
const data = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
const start = async (prefs?: object) => {
  if (prefs) data.set(KEY, JSON.stringify(prefs));
  vi.resetModules();
  return (await import('../src/store/mapStore')).useMapStore;
};
beforeEach(() => data.clear());

describe('imagem principal', () => {
  it('é a mais recente que se pode usar para medir', async () => {
    const { IMAGERY, MEASURE_IMAGERY } = await import('../src/map/basemaps');
    const newest = IMAGERY.filter((i) => i.measurable).sort((a, b) => b.year - a.year)[0];
    expect(MEASURE_IMAGERY).toBe(newest.id);
    expect((await start()).getState().imagery).toBe(newest.id);
    // a licença CC BY exige a menção da fonte no mapa
    expect(newest.source.attribution).toMatch(/Direção-Geral do Território.*CC BY 4\.0/);
  });

  it('quem tinha 2021 passa para 2025 e mantém as outras preferências', async () => {
    const s = await start({ baseMode: 'satellite', imagery: 'dgt-ortos2021', showRrn: false });
    expect(s.getState()).toMatchObject({ baseMode: 'satellite', imagery: 'dgt-ortos2025', showRrn: false });
  });

  it('uma escolha feita depois disso é respeitada', async () => {
    (await start({ imagery: 'dgt-ortos2021' })).getState().setImagery('dgt-ortosat2023');
    expect((await start()).getState().imagery).toBe('dgt-ortosat2023');
  });
});
