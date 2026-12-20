/** Só a imagem mais atual (DGT 2025); quem tinha outra guardada passa para ela. */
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
  it('é a única, a mais recente, e serve para medir', async () => {
    const { IMAGERY, MEASURE_IMAGERY } = await import('../src/map/basemaps');
    expect(IMAGERY.map((i) => [i.year, i.measurable])).toEqual([[2025, true]]);
    const newest = IMAGERY.filter((i) => i.measurable).sort((a, b) => b.year - a.year)[0];
    expect(MEASURE_IMAGERY).toBe(newest.id);
    expect((await start()).getState().imagery).toBe(newest.id);
    // a licença CC BY exige a menção da fonte no mapa
    expect(newest.source.attribution).toMatch(/Direção-Geral do Território.*CC BY 4\.0/);
  });

  it.each(['dgt-ortos2021', 'dgt-ortosat2023'])('quem tinha %s passa para 2025 e mantém as outras preferências', async (imagery) => {
    // "edition" era gravada pelas versões anteriores, quando se podia escolher
    const s = await start({ baseMode: 'satellite', imagery, showRrn: false, edition: 2025 });
    expect(s.getState()).toMatchObject({ baseMode: 'satellite', imagery: 'dgt-ortos2025', showRrn: false });
    s.getState().setShowRrn(true);
    expect((await start()).getState()).toMatchObject({ baseMode: 'satellite', imagery: 'dgt-ortos2025', showRrn: true });
  });
});
