/**
 * Caminho mais curto AO LONGO da rede rodoviária (grafo construído a partir das linhas da RRN)
 * entre dois pontos encaixados no eixo. Serve a "medição por pontos pela estrada": a linha
 * acompanha curvas, rotundas e ramos que existam na geometria — não é linha reta.
 *
 * Limitações (assumidas e comunicadas ao utilizador):
 *  - só conhece as estradas presentes nas linhas fornecidas (RRN: rede nacional; sem ruas municipais);
 *  - não conhece sentidos proibidos nem faixas separadas: é o caminho geométrico mais curto;
 *  - é um cálculo local (sem serviços externos).
 */
import type { LonLat } from './crs';
import { metersPerDegree, polylineLength } from './geodesic';
import { SegmentIndex, type IndexedLine } from './spatialIndex';

interface Edge {
  a: number;
  b: number;
  line: number;
  /** Índices de vértice na linha (i0 < i1). */
  i0: number;
  i1: number;
  len: number;
}

/** Posição de um ponto encaixado numa linha. */
interface Anchor {
  line: number;
  segment: number;
  point: LonLat;
}

export interface RoadPath {
  /** Geometria ao longo da rede, do ponto inicial (encaixado) ao final (encaixado). */
  coords: LonLat[];
  /** Comprimento geodésico do caminho (m). */
  length: number;
  /** Distância dos pontos clicados ao eixo (m). */
  snapStart: number;
  snapEnd: number;
  /** Designações das linhas percorridas, por ordem e sem repetições consecutivas. */
  refs: string[];
}

export type RoadPathFailure = 'fora-da-rede' | 'sem-ligacao' | 'mesmo-ponto';

/**
 * Distância rápida (plano local) — só para PESOS do grafo e decisões de proximidade;
 * erro < 0,1 % à escala de um segmento. O comprimento final do caminho é geodésico.
 */
function fastDist(a: LonLat, b: LonLat): number {
  const k = metersPerDegree((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * k.x, (b[1] - a[1]) * k.y);
}

const KEY_DEG = 1e-5; // ≈ 1 m
const GRID_DEG = 0.001;
const key = (p: LonLat) => (Math.round(p[0] / KEY_DEG) + 2e7) * 4e7 + (Math.round(p[1] / KEY_DEG) + 2e7);

export class RoadGraph<P> {
  private edges: Edge[] = [];
  private adj: number[][] = [];
  /** Por linha: índices de vértice que são nós e o nó correspondente (ordenados). */
  private lineNodes: { idx: number[]; node: number[] }[] = [];
  private nodeCoord: LonLat[] = [];
  /** Linhas do grafo: as originais com vértices acrescentados nos entroncamentos em "T". */
  readonly lines: IndexedLine<P>[];
  /** Índice espacial sobre `lines` (usado para encaixar os pontos). */
  readonly index: SegmentIndex<P>;

  constructor(
    source: IndexedLine<P>[],
    private refOf: (props: P) => string = () => '',
    /** Distância (m) até à qual extremos e entroncamentos são considerados ligados. */
    joinTol = 3,
  ) {
    // 0) entroncamentos em "T": o extremo de uma linha toca o MEIO de outra sem vértice comum
    //    → acrescentar à outra linha um vértice no ponto de contacto
    // grelha fina (~100 m): as procuras aqui são de poucos metros (entroncamentos) ou dezenas (encaixe)
    const base = new SegmentIndex(source, GRID_DEG);
    const inserts = new Map<number, { seg: number; d: number; p: LonLat }[]>();
    const forced = new Set<number>();
    source.forEach((l, li) => {
      for (const p of [l.coords[0], l.coords[l.coords.length - 1]]) {
        const hit = base.nearest(p, joinTol, (_, idx) => idx !== li);
        if (!hit) continue;
        const hl = source[hit.lineIndex].coords;
        const a = hl[hit.segment];
        const b = hl[hit.segment + 1];
        if (key(hit.point) === key(a) || key(hit.point) === key(b)) {
          forced.add(key(fastDist(hit.point, a) <= fastDist(hit.point, b) ? a : b));
          continue;
        }
        const arr = inserts.get(hit.lineIndex) ?? [];
        arr.push({ seg: hit.segment, d: fastDist(a, hit.point), p: hit.point });
        inserts.set(hit.lineIndex, arr);
        forced.add(key(hit.point));
      }
    });
    this.lines = source.map((l, li) => {
      const ins = inserts.get(li);
      if (!ins) return l;
      ins.sort((x, y) => x.seg - y.seg || x.d - y.d);
      const coords: LonLat[] = [];
      let k = 0;
      for (let s = 0; s < l.coords.length; s++) {
        coords.push(l.coords[s]);
        while (k < ins.length && ins[k].seg === s) coords.push(ins[k++].p);
      }
      return { coords, props: l.props };
    });
    this.index = inserts.size ? new SegmentIndex(this.lines, GRID_DEG) : base;
    const lines = this.lines;

    // 1) vértices partilhados por mais de uma linha (cruzamentos a meio de uma linha)
    const seen = new Map<number, number>(); // chave → linha que a viu primeiro (−1 = partilhada)
    lines.forEach((l, li) => {
      for (const p of l.coords) {
        const k = key(p);
        const s = seen.get(k);
        if (s === undefined) seen.set(k, li);
        else if (s !== li) seen.set(k, -1);
      }
    });
    // 2) nós: extremos + vértices partilhados; extremos próximos (< joinTol) fundem-se
    const nodeByKey = new Map<number, number>();
    const endpointCells = new Map<number, number[]>(); // célula grossa → nós de extremo
    const cell = (p: LonLat) => `${Math.floor(p[0] / 1e-4)},${Math.floor(p[1] / 1e-4)}`;
    const cellKey = (s: string) => {
      let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return h;
    };
    const nodeAt = (p: LonLat, endpoint: boolean): number => {
      const k = key(p);
      const ex = nodeByKey.get(k);
      if (ex !== undefined) return ex;
      if (endpoint) {
        const cx = Math.floor(p[0] / 1e-4);
        const cy = Math.floor(p[1] / 1e-4);
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            for (const n of endpointCells.get(cellKey(`${cx + dx},${cy + dy}`)) ?? [])
              if (fastDist(this.nodeCoord[n], p) <= joinTol) {
                nodeByKey.set(k, n);
                return n;
              }
          }
      }
      const n = this.nodeCoord.length;
      this.nodeCoord.push(p);
      this.adj.push([]);
      nodeByKey.set(k, n);
      if (endpoint) {
        const ck = cellKey(cell(p));
        const arr = endpointCells.get(ck) ?? [];
        arr.push(n);
        endpointCells.set(ck, arr);
      }
      return n;
    };
    lines.forEach((l, li) => {
      const idx: number[] = [];
      const node: number[] = [];
      const last = l.coords.length - 1;
      l.coords.forEach((p, i) => {
        const isEnd = i === 0 || i === last;
        const k = key(p);
        const junction = isEnd || forced.has(k);
        if (junction || seen.get(k) === -1) {
          idx.push(i);
          node.push(nodeAt(p, junction));
        }
      });
      this.lineNodes.push({ idx, node });
      // 3) arestas entre nós consecutivos da linha
      let acc = 0;
      let from = 0;
      for (let i = 1, j = 1; i <= last; i++) {
        acc += fastDist(l.coords[i - 1], l.coords[i]);
        if (i === idx[j]) {
          const e = this.edges.length;
          this.edges.push({ a: node[j - 1], b: node[j], line: li, i0: idx[from], i1: i, len: acc });
          this.adj[node[j - 1]].push(e);
          this.adj[node[j]].push(e);
          acc = 0;
          from = j;
          j++;
        }
      }
    });
  }

  get nodeCount(): number {
    return this.nodeCoord.length;
  }

  /** Nós anterior e seguinte (na linha) da posição encaixada, com as distâncias até eles. */
  private around(an: Anchor) {
    const l = this.lines[an.line].coords;
    const ln = this.lineNodes[an.line];
    let k = 0;
    while (k < ln.idx.length - 1 && ln.idx[k + 1] <= an.segment) k++;
    const iPrev = ln.idx[k];
    const iNext = ln.idx[k + 1];
    // distância do ponto ao nó anterior (para trás) e ao seguinte (para a frente)
    let dPrev = fastDist(an.point, l[an.segment]);
    for (let i = an.segment; i > iPrev; i--) dPrev += fastDist(l[i], l[i - 1]);
    let dNext = fastDist(an.point, l[an.segment + 1]);
    for (let i = an.segment + 1; i < iNext; i++) dNext += fastDist(l[i], l[i + 1]);
    return { k, iPrev, iNext, prev: ln.node[k], next: ln.node[k + 1], dPrev, dNext };
  }

  /** Coordenadas da linha entre a posição encaixada e um nó (sentido: do ponto para o nó). */
  private partial(an: Anchor, towardsNext: boolean, iNode: number): LonLat[] {
    const l = this.lines[an.line].coords;
    const out: LonLat[] = [an.point];
    if (towardsNext) for (let i = an.segment + 1; i <= iNode; i++) out.push(l[i]);
    else for (let i = an.segment; i >= iNode; i--) out.push(l[i]);
    return out;
  }

  private edgeCoords(e: Edge, fromNode: number): LonLat[] {
    const c = this.lines[e.line].coords.slice(e.i0, e.i1 + 1);
    return fromNode === e.a ? c : c.reverse();
  }

  /**
   * Caminho mais curto entre duas posições encaixadas.
   * `maxLength` limita a pesquisa (m); por omissão 4× a distância em linha reta + 3 km.
   */
  route(A: Anchor, B: Anchor, maxLength?: number): LonLat[] | null {
    const straight = fastDist(A.point, B.point);
    const limit = maxLength ?? straight * 4 + 3000;
    const a = this.around(A);
    const b = this.around(B);

    let best = Infinity;
    let bestCoords: LonLat[] | null = null;
    // mesmo troço entre nós: caminho direto pela linha
    if (A.line === B.line && a.k === b.k) {
      const l = this.lines[A.line].coords;
      const before = A.segment < B.segment || (A.segment === B.segment && fastDist(l[A.segment], A.point) <= fastDist(l[A.segment], B.point));
      const [s, t] = before ? [A, B] : [B, A];
      const c: LonLat[] = [s.point];
      for (let i = s.segment + 1; i <= t.segment; i++) c.push(l[i]);
      c.push(t.point);
      best = polylineLength(c);
      bestCoords = before ? c : c.reverse();
    }

    // Dijkstra a partir dos dois nós vizinhos de A
    const dist = new Map<number, number>();
    const via = new Map<number, number>(); // nó → aresta de chegada (−1 = início)
    const heap: [number, number][] = [];
    const push = (n: number, d: number, e: number) => {
      if (d >= (dist.get(n) ?? Infinity) || d > limit) return;
      dist.set(n, d);
      via.set(n, e);
      heap.push([d, n]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = (): [number, number] | undefined => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length && last) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const startOf = new Map<number, boolean>(); // nó inicial → saiu "para a frente"
    push(a.prev, a.dPrev, -1);
    startOf.set(a.prev, false);
    if (a.dNext < (dist.get(a.next) ?? Infinity)) {
      push(a.next, a.dNext, -1);
      startOf.set(a.next, true);
    }
    const targets = new Map<number, number>([[b.prev, b.dPrev]]);
    if (b.dNext < (targets.get(b.next) ?? Infinity)) targets.set(b.next, b.dNext);

    let reached: number | null = null;
    for (let cur = pop(); cur; cur = pop()) {
      const [d, n] = cur;
      if (d > (dist.get(n) ?? Infinity)) continue;
      if (d >= best) break;
      const tail = targets.get(n);
      if (tail !== undefined && d + tail < best) {
        best = d + tail;
        reached = n;
      }
      for (const ei of this.adj[n]) {
        const e = this.edges[ei];
        push(e.a === n ? e.b : e.a, d + e.len, ei);
      }
    }
    if (reached === null) return bestCoords;

    // reconstruir: início parcial → arestas → final parcial
    const nodes: number[] = [];
    const edgeSeq: number[] = [];
    for (let n = reached; ; ) {
      nodes.unshift(n);
      const e = via.get(n)!;
      if (e === -1) break;
      edgeSeq.unshift(e);
      const ed = this.edges[e];
      n = ed.a === n ? ed.b : ed.a;
    }
    const first = nodes[0];
    const fwd = startOf.get(first) ?? first === a.next;
    const coords = this.partial(A, fwd, fwd ? a.iNext : a.iPrev);
    edgeSeq.forEach((e, i) => coords.push(...this.edgeCoords(this.edges[e], nodes[i]).slice(1)));
    const endFwd = reached === b.next && (reached !== b.prev || b.dNext <= b.dPrev);
    const tailCoords = this.partial(B, endFwd, endFwd ? b.iNext : b.iPrev).reverse();
    coords.push(...tailCoords.slice(1));
    return coords;
  }

  /** E11: designação da estrada de uma linha do grafo ('' se não tiver). */
  refOfLine(i: number): string {
    return this.refOf(this.lines[i].props);
  }

  /** Designações das linhas por onde passa um caminho (amostragem pelos vértices). */
  refsAlong(coords: LonLat[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < coords.length - 1; i++) {
      const mid: LonLat = [(coords[i][0] + coords[i + 1][0]) / 2, (coords[i][1] + coords[i + 1][1]) / 2];
      const hit = this.index.nearest(mid, 2);
      const r = hit ? this.refOf(hit.line.props) : '';
      if (r && out[out.length - 1] !== r) out.push(r);
    }
    return out;
  }
}

/**
 * Encaixa os dois pontos na rede (até `snapTol` m) e devolve o caminho pela estrada,
 * ou o motivo por que não foi possível (o chamador recorre à linha reta).
 */
export function roadPathBetween<P>(graph: RoadGraph<P>, start: LonLat, end: LonLat, snapTol = 40): RoadPath | RoadPathFailure {
  const ha = graph.index.nearest(start, snapTol);
  const hb = graph.index.nearest(end, snapTol);
  if (!ha || !hb) return 'fora-da-rede';
  if (fastDist(ha.point, hb.point) < 0.5) return 'mesmo-ponto';
  const coords = graph.route({ line: ha.lineIndex, segment: ha.segment, point: ha.point }, { line: hb.lineIndex, segment: hb.segment, point: hb.point });
  if (!coords || coords.length < 2) return 'sem-ligacao';
  // remover vértices repetidos consecutivos
  const clean = coords.filter((p, i) => i === 0 || p[0] !== coords[i - 1][0] || p[1] !== coords[i - 1][1]);
  if (clean.length < 2) return 'sem-ligacao';
  return { coords: clean, length: polylineLength(clean), snapStart: ha.distance, snapEnd: hb.distance, refs: graph.refsAlong(clean) };
}
