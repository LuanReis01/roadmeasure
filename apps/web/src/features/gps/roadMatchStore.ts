/** Estrada e PK da posição GPS atual, com continuidade entre posições e escolha do utilizador em caso de dúvida. */
import { create } from 'zustand';
import { emptyMatch, matchRoad, travelDirection, type KmDirection, type LonLat, type RoadMatch, type RoadMatchState } from '@roadmeasure/geo';
import type { Identification, PkEngine } from '../pk/pkEngine';

export interface MatchInput {
  lonLat: LonLat;
  accuracy: number;
  heading: number | null;
  speed: number | null;
}

/** Abaixo desta velocidade (m/s) o rumo do GPS não é fiável. */
const MIN_HEADING_SPEED = 1.5;
/** Raio de procura de estradas (m). */
export const searchRadius = (accuracy: number) => Math.max(30, accuracy * 1.5);
export const usableHeading = (f: Pick<MatchInput, 'heading' | 'speed'>) => ((f.speed ?? 0) > MIN_HEADING_SPEED ? f.heading : null);

interface State {
  match: RoadMatch | null;
  ident: Identification | null;
  /** Sentido em que se circula face aos PK (null: parado ou sem PK). */
  direction: KmDirection | null;
  internal: RoadMatchState;
  last: { fix: MatchInput; engine: PkEngine } | null;
  update(fix: MatchInput | null, engine: PkEngine | null): void;
  /** O utilizador diz em que estrada está. */
  choose(key: string): void;
}

export const useRoadMatch = create<State>((set, get) => {
  const apply = (fix: MatchInput, engine: PkEngine, from: RoadMatchState) => {
    const r = searchRadius(fix.accuracy);
    const heading = usableHeading(fix);
    const { state, match } = matchRoad(from, { accuracy: fix.accuracy, heading }, engine.roadCandidates(fix.lonLat, r));
    const ident = match.key ? engine.identify(fix.lonLat, r, match.key) : null;
    set({ match, ident, internal: state, direction: ident?.pk ? travelDirection(heading, ident.pk.increasingBearing) : null, last: { fix, engine } });
  };
  return {
    match: null,
    ident: null,
    direction: null,
    internal: emptyMatch(),
    last: null,
    update: (fix, engine) => {
      if (!fix || !engine) return set({ match: null, ident: null, direction: null, internal: emptyMatch(), last: null });
      const { last, internal } = get();
      // motor novo (PK recalculados) com a mesma posição: não conta como nova posição
      if (last?.fix === fix) {
        const key = get().match?.key;
        const ident = key ? engine.identify(fix.lonLat, searchRadius(fix.accuracy), key) : null;
        return set({ ident, last: { fix, engine } });
      }
      apply(fix, engine, internal);
    },
    choose: (key) => {
      const { last, internal } = get();
      if (last) apply(last.fix, last.engine, { ...internal, chosen: key });
    },
  };
});
