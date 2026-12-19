/**
 * Ferramenta Linha a seguir a estrada: entre cada dois pontos, o mesmo caminho da medição por 2 pontos.
 * Os pontos do utilizador ficam no rascunho; o traçado calcula-se à medida que são colocados e vê-se logo.
 * Um troço sem caminho na rede nacional fica em linha reta, com aviso (nunca em silêncio).
 */
import { create } from 'zustand';
import type { LonLat, MeasureKind, RoadPath, RoadPathFailure } from '@roadmeasure/geo';
import type { MeasureOrigin, RouteMeta } from './db';
import { ROAD_FAILURE_TEXT, ROAD_NETWORK } from './roadMeasure';

export type Leg = RoadPath | RoadPathFailure | Error;
const isPath = (l: Leg | undefined): l is RoadPath => typeof l === 'object' && !(l instanceof Error);
const keyOf = (a: LonLat, b: LonLat) => `${a.join()}|${b.join()}`;

const known = new Map<string, Leg>();
const running = new Map<string, Promise<Leg>>();
/** `n` muda quando chega um troço: quem mostra o traçado volta a desenhá-lo. */
export const useLegs = create<{ n: number }>(() => ({ n: 0 }));

function leg(a: LonLat, b: LonLat): Promise<Leg> {
  const k = keyOf(a, b);
  const have = known.get(k);
  // rede indisponível: vale a pena tentar outra vez
  if (have && !(have instanceof Error)) return Promise.resolve(have);
  let job = running.get(k);
  if (!job) {
    job = import('./roadFollow')
      .then((m) => m.roadPath(a, b))
      .catch((e: unknown): Leg => (e instanceof Error ? e : new Error(String(e))))
      .then((r) => {
        if (known.size > 500) known.clear();
        known.set(k, r);
        running.delete(k);
        useLegs.setState((s) => ({ n: s.n + 1 }));
        return r;
      });
    running.set(k, job);
  }
  return job;
}

/** Calcula os troços que faltam; devolve-os todos, por ordem. */
export const routeLine = (points: LonLat[]): Promise<Leg[]> => Promise.all(points.slice(1).map((b, i) => leg(points[i], b)));

export interface FollowedLine {
  coords: LonLat[];
  /** geometria de cada troço, entre dois pontos do utilizador */
  parts: LonLat[][];
  /** troços ainda por calcular (mostrados em linha reta) */
  pending: number;
}

/** Junta os troços. Um troço reto parte do sítio onde a estrada foi encontrada, para não haver desvios a mais. */
export function joinLegs(points: LonLat[], legs: (Leg | undefined)[]): FollowedLine {
  const at = (i: number): LonLat => {
    const [before, after] = [legs[i - 1], legs[i]];
    return isPath(before) ? before.coords[before.coords.length - 1] : isPath(after) ? after.coords[0] : points[i];
  };
  const parts = points.slice(1).map((_, i) => {
    const l = legs[i];
    return isPath(l) ? l.coords : [at(i), at(i + 1)];
  });
  const coords: LonLat[] = [];
  for (const p of parts.flat()) {
    const last = coords[coords.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) coords.push(p);
  }
  return { coords: parts.length ? coords : points, parts, pending: points.length - 1 - legs.filter((l) => l !== undefined).length };
}

/** O que já se sabe do traçado, sem esperar. */
export const followedNow = (points: LonLat[]): FollowedLine & { legs: (Leg | undefined)[] } => {
  const legs = points.slice(1).map((b, i) => known.get(keyOf(points[i], b)));
  return { ...joinLegs(points, legs), legs };
};

/** "1 de 3 troços em linha reta: …"; null = tudo pela estrada. */
export function straightText(legs: (Leg | undefined)[]): string | null {
  const bad = legs.filter((l): l is RoadPathFailure | Error => l !== undefined && !isPath(l));
  if (!bad.length) return null;
  const why = [...new Set(bad.map((l) => (l instanceof Error ? 'a rede de estradas não está disponível' : ROAD_FAILURE_TEXT[l])))].join('; ');
  return `${bad.length === legs.length ? (legs.length === 1 ? 'Em linha reta' : 'Todos os troços em linha reta') : `${bad.length} de ${legs.length} troços em linha reta`}: ${why}.`;
}

/** O que guardar. Só conta como medida pela estrada se todos os troços o forem. */
export function planLine(points: LonLat[], legs: Leg[], origin: MeasureOrigin, counts: (k: MeasureKind) => number): { name: string; coords: LonLat[]; origin: MeasureOrigin; notes: string; notice: string | null; route: RouteMeta | null } {
  const paths = legs.filter(isPath);
  const straight = straightText(legs);
  const { coords } = joinLegs(points, legs);
  const n = counts('linha') + 1;
  if (!paths.length) return { name: `Linha ${n}`, coords: points, origin, notes: '', notice: straight, route: null };
  const refs = paths.flatMap((p) => p.refs).filter((r, i, a) => r !== a[i - 1]);
  const via = refs.length ? ` (${refs.join(' → ')})` : '';
  const base = `Linha de ${points.length} pontos ao longo do eixo da Rede Rodoviária Nacional (IP)${via}. `;
  const notes = `${base}${straight ? `${straight} ` : ''}Caminho geométrico mais curto entre pontos seguidos; não considera sentidos de trânsito nem ruas municipais.`;
  if (straight) return { name: `Linha ${n}${via}`, coords, origin, notes, notice: straight, route: null };
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    name: `Pela estrada ${n}${via}`,
    coords,
    origin: 'estrada',
    notes,
    notice: null,
    route: {
      metodo: 'rrn-caminho-mais-curto',
      rede: ROAD_NETWORK,
      estradas: refs,
      inicio: points[0],
      fim: points[points.length - 1],
      encaixeInicio: r1(paths[0].snapStart),
      encaixeFim: r1(paths[paths.length - 1].snapEnd),
      calculadoEm: new Date().toISOString(),
    },
  };
}
