/**
 * E3 na gravação real (Dexie): a gravação ao vivo e o recálculo dão as mesmas decisões (incluindo o
 * fecho de cada parte), os percursos novos guardam a versão das regras e os antigos mantêm o filtro.
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { ADAPTIVE_VERSION, geodesicDestination, type LonLat, type RawFix } from '@roadmeasure/geo';
import { measureDb } from '../src/features/measure/db';
import { TrackSession, refilter, trackPoints, unfinishedTracks } from '../src/features/track/trackDb';

/** Caminhada para leste com rumo declarado: `n` posições, `step` m por segundo, a partir de `t0`. */
function walk(from: LonLat, n: number, step: number, t0: number): RawFix[] {
  const out: RawFix[] = [];
  let p = from;
  for (let i = 0; i < n; i++) {
    out.push({ t: t0 + i * 1000, lon: p[0], lat: p[1], acc: 5, speed: step, heading: 90, alt: null, rx: t0 + i * 1000 + 200 });
    p = geodesicDestination(p, 90, step);
  }
  return out;
}

const decisions = async (id: string) => (await trackPoints(id)).map((p) => `${p.seq}:${p.status}:${p.reason ?? ''}:${p.gap ? 'g' : ''}`);

describe('E3 na gravação', () => {
  it('percurso novo grava a versão das regras; ao vivo = recálculo, com o fecho na pausa e no fim', async () => {
    const s = await TrackSession.start('pe', 'E3 ao vivo');
    expect(s.track.opts.adaptive).toBe(ADAPTIVE_VERSION);
    const a = walk([-8.9, 40.0], 10, 3, 0);
    for (const f of a) await s.add(f);
    // última posição antes da pausa: 2 m depois (abaixo do espaçamento) → aceite no fecho da parte
    const extra = { ...a[9], t: 10_000, rx: 10_200, ...(() => { const q = geodesicDestination([a[9].lon, a[9].lat], 90, 2); return { lon: q[0], lat: q[1] }; })() };
    await s.add(extra);
    await s.pause();
    const pts1 = await trackPoints(s.track.id);
    expect(pts1.find((p) => p.seq === 10)!.status).toBe('ok');
    await s.resume();
    for (const f of walk(geodesicDestination([extra.lon, extra.lat], 90, 50), 8, 3, 60_000)) await s.add(f);
    await s.finish();
    const live = await decisions(s.track.id);
    await refilter(s.track.id);
    expect(await decisions(s.track.id)).toEqual(live);
  });

  it('percurso antigo (sem versão das regras) mantém exatamente as decisões no recálculo', async () => {
    const s = await TrackSession.start('pe', 'Antigo');
    const { adaptive: _a, ...orig } = s.track.opts;
    await measureDb.tracks.update(s.track.id, { opts: orig });
    s.track = (await measureDb.tracks.get(s.track.id))!;
    const r = await TrackSession.recover(s.track);
    await r.resume();
    for (const f of walk([-8.91, 40.0], 12, 3, 0)) await r.add(f);
    await r.finish();
    const live = await decisions(s.track.id);
    await refilter(s.track.id);
    expect(await decisions(s.track.id)).toEqual(live);
    expect((await measureDb.tracks.get(s.track.id))!.opts.adaptive).toBeUndefined();
  });

  it('aplicação fechada a meio da gravação: ao recuperar, a parte interrompida é fechada como numa pausa', async () => {
    const s = await TrackSession.start('pe', 'Fechada');
    const a = walk([-8.92, 40.0], 10, 3, 0);
    for (const f of a) await s.add(f);
    const q = geodesicDestination([a[9].lon, a[9].lat], 90, 2);
    await s.add({ ...a[9], t: 10_000, rx: 10_200, lon: q[0], lat: q[1] });
    expect((await trackPoints(s.track.id)).find((p) => p.seq === 10)!.status).toBe('rejeitado');
    const r = await TrackSession.recover((await unfinishedTracks()).find((t) => t.id === s.track.id)!);
    expect(r.track.status).toBe('pausado');
    expect((await trackPoints(s.track.id)).find((p) => p.seq === 10)!.status).toBe('ok');
    const live = await decisions(s.track.id);
    await refilter(s.track.id);
    expect(await decisions(s.track.id)).toEqual(live);
  });
});
