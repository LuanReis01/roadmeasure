/**
 * Referências de PK OBSERVADAS (lidas pelo utilizador, ex.: na app IPKm ou num marco) —
 * controlo de qualidade e calibração dos eixos, troço a troço, SEM extrapolação.
 *
 * Regras:
 * - só referências não rejeitadas e sem erros entram na calibração;
 * - entre duas referências consecutivas do mesmo eixo, o PK é interpolado ao longo da geometria;
 * - um troço cuja escala ΔPK/Δdistância se afasta muito de 1 é tratado como descontinuidade
 *   (mudança de alinhamento ou erro) e NÃO é interpolado até alguém validar;
 * - nada é apagado ou substituído automaticamente: os problemas são devolvidos como avisos/erros.
 */
import type { LonLat } from './crs';
import { geodesicDistance } from './geodesic';
import { CalibratedRoute, Route, chainLines, type CalibrationPoint, type PkQuality } from './linref';

export type RefStatus = 'por-validar' | 'validada' | 'rejeitada';
export type KmDirection = 'crescente' | 'decrescente';

export interface ObservedRef {
  id: string;
  road: string;
  /** PK em metros. */
  pk: number;
  lonLat: LonLat;
  /** Precisão GPS (m), se conhecida. */
  accuracy: number | null;
  /** Sentido de circulação do observador relativamente à quilometragem. */
  direction: KmDirection | null;
  /** Rumo GPS (graus) no momento do registo, se em movimento. */
  heading: number | null;
  status: RefStatus;
  createdAt: string;
}

export type RefIssueCode =
  | 'pk-invalido'
  | 'fora-de-portugal'
  | 'estrada-desconhecida'
  | 'fora-do-eixo'
  | 'longe-do-eixo'
  | 'duplicada'
  | 'contraditoria'
  | 'fora-de-sequencia'
  | 'pk-incompativel'
  | 'mudanca-alinhamento'
  | 'sentido-inconsistente';

export interface RefIssue {
  refId: string;
  otherId?: string;
  code: RefIssueCode;
  severity: 'erro' | 'aviso';
  message: string;
}

export type CalibQuality = 'boa' | 'razoavel' | 'fraca';

export interface CalibSegment {
  road: string;
  axis: number;
  fromRef: string;
  toRef: string;
  pkFrom: number;
  pkTo: number;
  alongFrom: number;
  alongTo: number;
  /** |ΔPK| / Δdistância ao longo do eixo (≈ 1 numa calibração correta). */
  ratio: number;
  quality: CalibQuality;
  /** Troço não interpolado (descontinuidade a validar). */
  broken: boolean;
}

export interface CalibRun {
  road: string;
  axis: number;
  route: CalibratedRoute;
  refIds: string[];
  segments: CalibSegment[];
}

export interface RoadCoverage {
  road: string;
  /** Referências registadas (não rejeitadas). */
  refs: number;
  /** Referências usadas na calibração. */
  used: number;
  /** Comprimento total dos eixos da estrada (m). */
  length: number;
  /** Comprimento com PK calculado (entre referências válidas) (m). */
  calibrated: number;
  uncalibrated: number;
  percent: number;
  /** Distâncias (m, ao longo do eixo) entre referências consecutivas usadas. */
  spacings: number[];
  /** Referências com problemas (erro ou aviso). */
  withIssues: number;
  /** Troços sem calibração (posições ao longo de cada eixo, m). */
  gaps: { axis: number; from: number; to: number; length: number }[];
}

export interface RefProjection {
  road: string;
  axis: number;
  along: number;
  offset: number;
}

export interface RefCalibration {
  runs: CalibRun[];
  segments: CalibSegment[];
  issues: RefIssue[];
  used: Set<string>;
  projections: Map<string, RefProjection>;
  coverage: RoadCoverage[];
  /** Eixos contínuos de cada estrada com referências (índice = xis). */
  axes: Map<string, Route[]>;
}

export interface RefCalibOptions {
  /** Distância máxima ao eixo para a referência ser usada (m). */
  maxOffset?: number;
  sourceName?: string;
  /** Classificação dos PK calculados (por omissão: observado). */
  quality?: PkQuality;
  /** Identificador da fonte (por omissão: 'refs'). */
  sourceId?: string;
}

/** Limites aproximados de Portugal (Continente, Açores, Madeira). */
const PT = { minLon: -31.6, maxLon: -6.1, minLat: 32.3, maxLat: 42.2 };
const MAX_PK = 1_000_000; // 1000 km

const DUP_ALONG = 25; // m
const DUP_PK = 5; // m
const SAME_PK_FAR = 100; // m

/** Qualidade de um troço entre referências: desvio de escala e espaçamento. */
export function segmentQuality(ratio: number, spacing: number): { quality: CalibQuality; broken: boolean } {
  const dev = Math.abs(ratio - 1);
  if (!Number.isFinite(ratio) || dev > 0.2) return { quality: 'fraca', broken: true };
  let q: CalibQuality = dev <= 0.03 ? 'boa' : dev <= 0.08 ? 'razoavel' : 'fraca';
  if (spacing > 5000 && q === 'boa') q = 'razoavel';
  else if (spacing > 5000) q = 'fraca';
  return { quality: q, broken: false };
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

const statusRank = (s: RefStatus) => (s === 'validada' ? 0 : s === 'por-validar' ? 1 : 2);

/** Distância máxima (m) entre as duas faixas de rodagem de uma estrada com separador. */
export const TWIN_DIST = 60;

/**
 * Separa os eixos principais das faixas "gémeas" (a outra faixa de uma estrada com separador,
 * representada na RRN por um eixo próprio). Um eixo é gémeo de um principal se pelo menos 80 %
 * dos seus pontos estiverem a menos de TWIN_DIST desse eixo. Evita contar a extensão duas vezes
 * e permite que as referências registadas em qualquer faixa calibrem a mesma quilometragem.
 */
export function primaryAxes(all: Route[]): { axes: Route[]; twins: Route[][] } {
  const sorted = [...all].sort((a, b) => b.length - a.length);
  const axes: Route[] = [];
  const boxes: Box[] = [];
  const twins: Route[][] = [];
  const n = 40;
  const need = Math.ceil(0.8 * (n + 1) - 1e-9); // near / (n + 1) >= 0.8
  for (const ax of sorted) {
    // pontos de amostra calculados uma vez por eixo (não por eixo comparado)
    let samples: LonLat[] | null = null;
    let host = -1;
    for (let i = 0; i < axes.length && host < 0; i++) {
      samples ??= Array.from({ length: n + 1 }, (_, k) => ax.pointAt((ax.length * k) / n));
      let near = 0;
      let left = n + 1;
      for (const s of samples) {
        left--;
        // fora do retângulo do eixo (alargado com margem) => a mais de TWIN_DIST: não é preciso projetar
        if (inBox(boxes[i], s) && axes[i].project(s).offset <= TWIN_DIST) near++;
        if (near >= need || near + left < need) break; // resultado já decidido
      }
      if (near >= need) host = i;
    }
    if (host >= 0) twins[host].push(ax);
    else {
      axes.push(ax);
      boxes.push(boxAround(ax.coords, TWIN_DIST));
      twins.push([]);
    }
  }
  return { axes, twins };
}

type Box = { minLon: number; minLat: number; maxLon: number; maxLat: number };

/** Retângulo das coordenadas alargado por pelo menos `margin` metros (margem dupla, por segurança). */
function boxAround(coords: LonLat[], margin: number): Box {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const dLat = (2 * margin) / 110_000;
  const cos = Math.cos((Math.min(89, Math.max(Math.abs(minLat), Math.abs(maxLat)) + 1) * Math.PI) / 180);
  const dLon = (2 * margin) / (111_320 * cos);
  return { minLon: minLon - dLon, minLat: minLat - dLat, maxLon: maxLon + dLon, maxLat: maxLat + dLat };
}

function inBox(b: Box, [lon, lat]: LonLat): boolean {
  return lon >= b.minLon && lon <= b.maxLon && lat >= b.minLat && lat <= b.maxLat;
}

/**
 * Valida as referências e calibra os eixos de cada estrada.
 * `roadLines`: geometria oficial (por designação de estrada).
 */
export function calibrateReferences(roadLines: Map<string, LonLat[][]>, refs: ObservedRef[], opts: RefCalibOptions = {}): RefCalibration {
  const maxOffset = opts.maxOffset ?? 50;
  const sourceName = opts.sourceName ?? 'Referências observadas';
  const issues: RefIssue[] = [];
  const projections = new Map<string, RefProjection>();
  const runs: CalibRun[] = [];
  const segments: CalibSegment[] = [];
  const used = new Set<string>();
  const coverage: RoadCoverage[] = [];
  const axesByRoad = new Map<string, Route[]>();
  const issue = (i: RefIssue) => issues.push(i);

  const active = refs.filter((r) => r.status !== 'rejeitada');
  const byRoad = new Map<string, ObservedRef[]>();
  for (const r of active) {
    if (!(r.pk >= 0 && r.pk <= MAX_PK) || !Number.isFinite(r.pk)) {
      issue({ refId: r.id, code: 'pk-invalido', severity: 'erro', message: `PK inválido (${r.pk} m).` });
      continue;
    }
    const [lon, lat] = r.lonLat;
    if (!(lon >= PT.minLon && lon <= PT.maxLon && lat >= PT.minLat && lat <= PT.maxLat)) {
      issue({ refId: r.id, code: 'fora-de-portugal', severity: 'erro', message: 'Coordenadas fora de Portugal — verificar latitude/longitude.' });
      continue;
    }
    byRoad.set(r.road, [...(byRoad.get(r.road) ?? []), r]);
  }

  for (const [road, list] of byRoad) {
    const lines = roadLines.get(road);
    const cov: RoadCoverage = { road, refs: list.length, used: 0, length: 0, calibrated: 0, uncalibrated: 0, percent: 0, spacings: [], withIssues: 0, gaps: [] };
    coverage.push(cov);
    if (!lines?.length) {
      for (const r of list)
        issue({ refId: r.id, code: 'estrada-desconhecida', severity: 'erro', message: `A estrada ${road} não existe na rede de referência (IP) — verificar a designação.` });
      continue;
    }
    const { axes, twins } = primaryAxes(chainLines(lines).map((c) => new Route(c)));
    axesByRoad.set(road, axes);
    cov.length = axes.reduce((s, a) => s + a.length, 0);

    // 1) projeção no eixo principal mais próximo. Numa estrada com faixas separadas a faixa oposta
    //    é "gémea" do eixo principal: a referência é projetada no eixo principal (o PK é o mesmo no
    //    perfil transversal) e o afastamento para o controlo de qualidade é medido à faixa mais próxima.
    const perAxis = axes.map(() => [] as (ObservedRef & { along: number })[]);
    for (const r of list) {
      let best: { i: number; along: number; offset: number; qc: number } | null = null;
      axes.forEach((ax, i) => {
        const p = ax.project(r.lonLat);
        const qc = Math.min(p.offset, ...twins[i].map((t) => t.project(r.lonLat).offset));
        if (!best || qc < best.qc || (qc === best.qc && p.offset < best.offset)) best = { i, along: p.along, offset: p.offset, qc };
      });
      const b = { ...best!, offset: best!.qc };
      projections.set(r.id, { road, axis: b.i, along: b.along, offset: b.offset });
      if (b.offset > maxOffset) {
        issue({ refId: r.id, code: 'fora-do-eixo', severity: 'erro', message: `A ${Math.round(b.offset)} m do eixo da ${road} (máx. ${maxOffset} m) — coordenadas ou estrada incorretas?` });
        continue;
      }
      const tol = Math.max(15, 2 * (r.accuracy ?? 0));
      if (b.offset > tol) issue({ refId: r.id, code: 'longe-do-eixo', severity: 'aviso', message: `A ${Math.round(b.offset)} m do eixo (precisão declarada ${r.accuracy ?? '—'} m).` });
      perAxis[b.i].push({ ...r, along: b.along });
    }

    // 2) mesmo PK em locais distantes (em qualquer eixo da estrada)
    const placed = perAxis.flat();
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        if (Math.abs(a.pk - b.pk) <= DUP_PK && geodesicDistance(a.lonLat, b.lonLat) > SAME_PK_FAR) {
          const msg = `O mesmo PK foi registado em dois locais a ${Math.round(geodesicDistance(a.lonLat, b.lonLat))} m de distância.`;
          for (const [x, y] of [[a, b], [b, a]] as const) {
            if (x.status === 'validada' && y.status !== 'validada') continue; // a validada prevalece
            issue({ refId: x.id, otherId: y.id, code: 'contraditoria', severity: 'erro', message: msg });
          }
        }
      }

    axes.forEach((ax, axisIdx) => {
      let pts = perAxis[axisIdx].sort((a, b) => a.along - b.along);
      const excluded = new Set<string>(issues.filter((x) => x.severity === 'erro').map((x) => x.refId));

      // 3) duplicadas e contraditórias no mesmo local
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length && pts[j].along - pts[i].along <= DUP_ALONG; j++) {
          const a = pts[i];
          const b = pts[j];
          const dpk = Math.abs(a.pk - b.pk);
          if (dpk <= DUP_PK) {
            // mantém a melhor (validada > por validar; menor erro GPS; mais recente)
            const keepA =
              statusRank(a.status) - statusRank(b.status) ||
              (a.accuracy ?? 99) - (b.accuracy ?? 99) ||
              (a.createdAt > b.createdAt ? -1 : 1);
            const [keep, drop] = keepA <= 0 ? [a, b] : [b, a];
            issue({ refId: drop.id, otherId: keep.id, code: 'duplicada', severity: 'aviso', message: 'Duplicada de outra referência (mesmo PK, mesmo local) — não usada no cálculo.' });
            excluded.add(drop.id);
          } else if (dpk > DUP_ALONG + (b.along - a.along)) {
            const msg = `PK diferentes (${dpk.toFixed(0)} m de diferença) no mesmo local (${(b.along - a.along).toFixed(0)} m).`;
            for (const [x, y] of [[a, b], [b, a]] as const) {
              if (x.status === 'validada' && y.status !== 'validada') continue; // a validada prevalece
              issue({ refId: x.id, otherId: y.id, code: 'contraditoria', severity: 'erro', message: msg });
              excluded.add(x.id);
            }
          }
        }
      pts = pts.filter((p) => !excluded.has(p.id));
      if (pts.length < 2) return;

      // 4) sequência monótona (as validadas têm prioridade)
      const mono = longestMonotonicWeighted(pts);
      const monoIds = new Set(mono.map((p) => p.id));
      for (const p of pts)
        if (!monoIds.has(p.id))
          issue({ refId: p.id, code: 'fora-de-sequencia', severity: 'erro', message: 'O PK não segue a sequência das referências vizinhas — valor ou estrada errados?' });
      if (mono.length < 2) return;

      // 5) troços entre referências consecutivas
      const segs: CalibSegment[] = [];
      for (let i = 0; i < mono.length - 1; i++) {
        const a = mono[i];
        const b = mono[i + 1];
        const dAlong = b.along - a.along;
        const ratio = Math.abs(b.pk - a.pk) / dAlong;
        const q = segmentQuality(ratio, dAlong);
        const seg: CalibSegment = { road, axis: axisIdx, fromRef: a.id, toRef: b.id, pkFrom: a.pk, pkTo: b.pk, alongFrom: a.along, alongTo: b.along, ratio, ...q };
        segs.push(seg);
        if (q.broken) {
          const msg = `Entre estas referências o PK varia ${Math.abs(b.pk - a.pk).toFixed(0)} m mas o eixo mede ${dAlong.toFixed(0)} m (escala ${ratio.toFixed(2)}): erro de introdução ou mudança de alinhamento. Troço não interpolado até validar.`;
          issue({ refId: a.id, otherId: b.id, code: 'mudanca-alinhamento', severity: 'aviso', message: msg });
          issue({ refId: b.id, otherId: a.id, code: 'mudanca-alinhamento', severity: 'aviso', message: msg });
        } else if (q.quality === 'fraca' && Math.abs(ratio - 1) > 0.08) {
          const msg = `PK incompatível com a distância: ΔPK ${Math.abs(b.pk - a.pk).toFixed(0)} m vs ${dAlong.toFixed(0)} m ao longo do eixo (escala ${ratio.toFixed(3)}).`;
          issue({ refId: a.id, otherId: b.id, code: 'pk-incompativel', severity: 'aviso', message: msg });
          issue({ refId: b.id, otherId: a.id, code: 'pk-incompativel', severity: 'aviso', message: msg });
        }
      }
      segments.push(...segs);

      // 6) corridas contínuas (sem troços quebrados) → CalibratedRoute
      let start = 0;
      for (let i = 0; i <= segs.length; i++) {
        if (i === segs.length || segs[i].broken) {
          const runPts = mono.slice(start, i + 1);
          if (runPts.length >= 2) {
            const calib: CalibrationPoint[] = runPts.map((p) => ({ along: p.along, pk: p.pk }));
            const route = new CalibratedRoute(road, ax, calib, opts.quality ?? 'observado', opts.sourceId ?? 'refs', sourceName);
            runs.push({ road, axis: axisIdx, route, refIds: runPts.map((p) => p.id), segments: segs.slice(start, i) });
            runPts.forEach((p) => used.add(p.id));
            cov.calibrated += runPts[runPts.length - 1].along - runPts[0].along;
          }
          start = i + 1;
        }
      }
      for (const s of segs) if (!s.broken) cov.spacings.push(s.alongTo - s.alongFrom);

      // 7) sentido declarado vs rumo GPS e sentido de quilometragem calculado
      const inc = mono[mono.length - 1].pk > mono[0].pk; // PK cresce no sentido de digitalização?
      for (const p of mono) {
        if (!p.direction || p.heading === null) continue;
        const axisBearing = ax.bearingAt(p.along);
        const increasingBearing = inc ? axisBearing : (axisBearing + 180) % 360;
        const d = angleDiff(p.heading, increasingBearing);
        const observed: KmDirection | null = d < 60 ? 'crescente' : d > 120 ? 'decrescente' : null;
        if (observed && observed !== p.direction)
          issue({
            refId: p.id,
            code: 'sentido-inconsistente',
            severity: 'aviso',
            message: `Sentido declarado "${p.direction}", mas o rumo GPS (${Math.round(p.heading)}°) indica "${observed}" face à quilometragem calculada.`,
          });
      }
    });

    // troços sem calibração = complemento das corridas em cada eixo
    axes.forEach((ax, i) => {
      const spans = runs
        .filter((r) => r.road === road && r.axis === i)
        .map((r) => [r.route.calib[0].along, r.route.calib[r.route.calib.length - 1].along] as const)
        .sort((a, b) => a[0] - b[0]);
      let cur = 0;
      for (const [a, b] of spans) {
        if (a - cur > 1) cov.gaps.push({ axis: i, from: cur, to: a, length: a - cur });
        cur = Math.max(cur, b);
      }
      if (ax.length - cur > 1) cov.gaps.push({ axis: i, from: cur, to: ax.length, length: ax.length - cur });
    });

    cov.used = list.filter((r) => used.has(r.id)).length;
    cov.uncalibrated = Math.max(0, cov.length - cov.calibrated);
    cov.percent = cov.length > 0 ? (100 * cov.calibrated) / cov.length : 0;
    cov.withIssues = new Set(issues.filter((x) => list.some((r) => r.id === x.refId)).map((x) => x.refId)).size;
  }

  return { runs, segments, issues, used, projections, coverage, axes: axesByRoad };
}

/** Maior subsequência monótona de PK (por ordem de along), preferindo incluir referências validadas. */
function longestMonotonicWeighted<T extends { pk: number; status: RefStatus }>(items: T[]): T[] {
  const w = (t: T): number => (t.status === 'validada' ? 1000 : 1);
  const best = (cmp: (a: number, b: number) => boolean) => {
    const score = items.map(w);
    const prev = items.map(() => -1);
    for (let i = 0; i < items.length; i++)
      for (let j = 0; j < i; j++)
        if (cmp(items[j].pk, items[i].pk) && score[j] + w(items[i]) > score[i]) {
          score[i] = score[j] + w(items[i]);
          prev[i] = j;
        }
    let end = score.indexOf(Math.max(...score));
    const seq: T[] = [];
    while (end >= 0) {
      seq.unshift(items[end]);
      end = prev[end];
    }
    return { seq, score: Math.max(...score) };
  };
  const up = best((a, b) => a < b);
  const down = best((a, b) => a > b);
  return up.score >= down.score ? up.seq : down.seq;
}

/** Rumo do sentido crescente do PK numa posição de uma corrida calibrada. */
export function increasingBearingAt(run: CalibRun, along: number): number {
  const b = run.route.route.bearingAt(along);
  return run.route.direction === 'crescente' ? b : (b + 180) % 360;
}
