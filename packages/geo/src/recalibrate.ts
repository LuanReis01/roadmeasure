/**
 * Recalibração de um eixo com PK (projeto importado) a partir de PK confirmados no terreno.
 *
 * O PK original nunca muda: o resultado é uma rota NOVA. Em cada confirmação mede-se a diferença
 * δ = PK confirmado − PK original no mesmo ponto do eixo. A correção vale δ no ponto confirmado e
 * desce até zero nas referências originais vizinhas (as âncoras), sempre ao longo do eixo. Fora
 * desse segmento nada muda, e nunca passa para outro eixo.
 *
 * Quando aplica:
 *  - local: a escala do troço até às âncoras fica dentro de ±MAX_STRAIN;
 *  - segmento: a diferença não cabe entre as referências vizinhas. Só se altera para lá delas com
 *    validação expressa ou com 2 confirmações concordantes;
 *  - eixo: ≥ 3 confirmações validadas, concordantes e ao longo de pelo menos metade do eixo;
 *  - caso contrário a confirmação fica guardada, sem efeito, "a aguardar validação".
 */
import { CalibratedRoute, type CalibrationPoint } from './linref';
import type { ObservedRef } from './pkrefs';

/** Deformação máxima da escala do PK aceite entre uma confirmação e a âncora (8 %). */
export const MAX_STRAIN = 0.08;
/** Diferença máxima (m) entre correções para duas confirmações serem concordantes. */
export const AGREE_M = 15;
/** Confirmações a menos desta distância (m) com correções diferentes contradizem-se. */
const CLOSE_M = 50;

export type RecalScope = 'local' | 'segmento' | 'eixo';

export interface RecalApplied {
  refId: string;
  along: number;
  /** PK do eixo original no ponto confirmado. */
  pkBase: number;
  /** PK confirmado − PK original (m). */
  delta: number;
  scope: RecalScope;
}

export interface RecalRejected {
  refId: string;
  pkBase: number | null;
  delta: number | null;
  reason: 'longe-do-eixo' | 'fora-do-eixo' | 'contraditoria' | 'incompativel';
  message: string;
}

export interface RecalSegment {
  alongFrom: number;
  alongTo: number;
  scope: RecalScope;
  refIds: string[];
}

export interface RecalResult {
  /** Rota recalibrada (null se nenhuma confirmação se aplica). */
  route: CalibratedRoute | null;
  applied: RecalApplied[];
  rejected: RecalRejected[];
  /** Troços do eixo onde o PK mudou. */
  segments: RecalSegment[];
}

interface Obs {
  ref: ObservedRef;
  along: number;
  pkBase: number;
  delta: number;
}

export function recalibrateRoute(base: CalibratedRoute, refs: ObservedRef[], opts: { maxOffset?: number; sourceName?: string } = {}): RecalResult {
  const maxOffset = opts.maxOffset ?? 50;
  const rejected: RecalRejected[] = [];
  const first = base.calib[0].along;
  const last = base.calib[base.calib.length - 1].along;
  const sign = base.direction === 'crescente' ? 1 : -1;
  const reject = (o: Obs, reason: RecalRejected['reason'], message: string) => rejected.push({ refId: o.ref.id, pkBase: o.pkBase, delta: o.delta, reason, message });

  let obs: Obs[] = [];
  for (const ref of refs) {
    if (ref.status === 'rejeitada' || ref.road !== base.road) continue;
    const p = base.route.project(ref.lonLat);
    if (p.offset > maxOffset) {
      rejected.push({ refId: ref.id, pkBase: null, delta: null, reason: 'longe-do-eixo', message: `A posição está a ${Math.round(p.offset)} m deste eixo.` });
      continue;
    }
    // para lá da ponta do eixo a projeção fica presa no último vértice
    const beyond = (p.along < 0.01 || p.along > base.route.length - 0.01) && p.offset > Math.max(15, ref.accuracy ?? 0);
    if (beyond || p.along < first - 1 || p.along > last + 1) {
      rejected.push({ refId: ref.id, pkBase: null, delta: null, reason: 'fora-do-eixo', message: 'O local está fora do troço com PK deste eixo.' });
      continue;
    }
    const along = Math.max(first, Math.min(last, p.along));
    const pkBase = base.measureAt(along).pk;
    obs.push({ ref, along, pkBase, delta: ref.pk - pkBase });
  }
  obs.sort((a, b) => a.along - b.along || a.ref.createdAt.localeCompare(b.ref.createdAt));

  // duas leituras do mesmo local com PK diferentes: vale a validada; se nenhuma ou ambas o forem, nenhuma
  const out = new Set<Obs>();
  for (let i = 0; i < obs.length; i++)
    for (let j = i + 1; j < obs.length && obs[j].along - obs[i].along < CLOSE_M; j++) {
      const [a, b] = [obs[i], obs[j]];
      const same = Math.abs(a.delta - b.delta) <= AGREE_M;
      const va = a.ref.status === 'validada';
      const vb = b.ref.status === 'validada';
      if (same) {
        // repetição da mesma confirmação: usa-se uma (a validada, ou a mais recente)
        if (!out.has(a) && !out.has(b)) out.add(va && !vb ? b : vb && !va ? a : a.ref.createdAt > b.ref.createdAt ? b : a);
        continue;
      }
      for (const [o, ok] of [[a, va && !vb], [b, vb && !va]] as const)
        if (!ok && !out.has(o)) {
          out.add(o);
          reject(o, 'contraditoria', 'Há outra confirmação no mesmo local com um PK diferente. Valide a correta ou rejeite a errada.');
        }
    }
  obs = obs.filter((o) => !out.has(o));

  const inner = base.calib.filter((c) => c.along > first && c.along < last).map((c) => c.along);
  const validated = obs.filter((o) => o.ref.status === 'validada');
  const spread = (l: Obs[]) => (l.length ? Math.max(...l.map((o) => o.delta)) - Math.min(...l.map((o) => o.delta)) : 0);
  const whole =
    validated.length >= 3 && validated.length === obs.length && spread(obs) <= AGREE_M && obs[obs.length - 1].along - obs[0].along >= (last - first) / 2;

  // pontos (along, δ) da correção; as âncoras têm δ = 0
  type Node = { along: number; delta: number };
  const nodes: Node[] = [];
  const applied: RecalApplied[] = [];
  const segments: RecalSegment[] = [];

  if (whole) {
    nodes.push({ along: first, delta: obs[0].delta }, ...obs.map((o) => ({ along: o.along, delta: o.delta })), { along: last, delta: obs[obs.length - 1].delta });
    obs.forEach((o) => applied.push({ refId: o.ref.id, along: o.along, pkBase: o.pkBase, delta: o.delta, scope: 'eixo' }));
    segments.push({ alongFrom: first, alongTo: last, scope: 'eixo', refIds: obs.map((o) => o.ref.id) });
  } else {
    let pool = obs;
    for (;;) {
      nodes.length = applied.length = segments.length = 0;
      const bad: Obs[] = [];
      const agrees = (o: Obs) => pool.some((x) => x !== o && Math.abs(x.delta - o.delta) <= AGREE_M && Math.abs(x.along - o.along) <= 5000);
      const wide = pool.map((o) => o.ref.status === 'validada' || agrees(o));
      const need = (o: Obs) => Math.abs(o.delta) / MAX_STRAIN;
      /** Âncora de `o` na lista (ordenada a partir dele): a vizinha, ou mais longe se houver validação. */
      const anchor = (o: Obs, isWide: boolean, list: number[]) => {
        const k = list.findIndex((x) => Math.abs(x - o.along) >= need(o) - 1e-6);
        return k < 0 || (k > 0 && !isWide) ? null : { along: list[k], widened: k > 0 };
      };
      type Side = { along: number; widened: boolean };
      const left: (Side | null)[] = [];
      const right: (Side | null)[] = [];
      const linked: boolean[] = []; // linked[i]: a correção passa diretamente da confirmação i-1 para a i
      const bases = [first, ...inner, last];
      pool.forEach((o, i) => {
        // extremos da lista de confirmações
        const before = bases.filter((x) => x < o.along - 0.5).reverse();
        const after = bases.filter((x) => x > o.along + 0.5);
        if (i === 0) left[0] = before.length ? anchor(o, wide[0], before) : { along: o.along, widened: false };
        if (i === pool.length - 1) right[i] = after.length ? anchor(o, wide[i], after) : { along: o.along, widened: false };
        linked[i] = false;
        if (i === 0) return;
        // intervalo entre a confirmação anterior e esta: decidido uma só vez para os dois lados
        const p = pool[i - 1];
        const between = bases.filter((x) => x > p.along + 0.5 && x < o.along - 0.5);
        const strainOk = Math.abs(o.delta - p.delta) <= (o.along - p.along) * MAX_STRAIN;
        const concord = Math.abs(o.delta - p.delta) <= AGREE_M && o.along - p.along <= 5000;
        const link = () => {
          linked[i] = true;
          right[i - 1] = left[i] = { along: (p.along + o.along) / 2, widened: between.length > 0 };
        };
        if (strainOk && (concord || !between.length)) return link();
        const r = anchor(p, wide[i - 1], between);
        const l = anchor(o, wide[i], [...between].reverse());
        if (r && l && r.along <= l.along) {
          right[i - 1] = r;
          left[i] = l;
        } else if (strainOk && wide[i - 1] && wide[i]) link();
        else {
          right[i - 1] = r && !l ? r : null;
          left[i] = l && !r ? l : null;
        }
      });
      pool.forEach((o, i) => (!left[i] || !right[i]) && bad.push(o));
      if (bad.length) {
        // retira a menos segura e volta a avaliar as restantes
        const worst = bad.sort((x, y) => Number(x.ref.status === 'validada') - Number(y.ref.status === 'validada') || Math.abs(y.delta) - Math.abs(x.delta))[0];
        reject(
          worst,
          'incompativel',
          `O PK confirmado difere ${Math.round(Math.abs(worst.delta))} m do PK original e não é compatível com as referências vizinhas deste eixo. Fica guardado sem alterar os PK, até haver validação ou outra confirmação concordante.`,
        );
        pool = pool.filter((o) => o !== worst);
        continue;
      }
      pool.forEach((o, i) => {
        const l = left[i]!;
        const r = right[i]!;
        const scope: RecalScope = l.widened || r.widened ? 'segmento' : 'local';
        if (!linked[i] && l.along < o.along) nodes.push({ along: l.along, delta: 0 });
        nodes.push({ along: o.along, delta: o.delta });
        if (!linked[i + 1] && r.along > o.along) nodes.push({ along: r.along, delta: 0 });
        applied.push({ refId: o.ref.id, along: o.along, pkBase: o.pkBase, delta: o.delta, scope });
        const prev = segments[segments.length - 1];
        if (linked[i]) {
          prev.alongTo = r.along;
          prev.refIds.push(o.ref.id);
          if (scope === 'segmento') prev.scope = scope;
        } else segments.push({ alongFrom: l.along, alongTo: r.along, scope, refIds: [o.ref.id] });
      });
      break;
    }
  }
  if (!applied.length) return { route: null, applied, rejected, segments };

  nodes.sort((a, b) => a.along - b.along);
  const deltaAt = (along: number) => {
    if (along < nodes[0].along) return 0;
    if (along === nodes[0].along) return nodes[0].delta;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1];
      const b = nodes[i];
      if (along <= b.along) return b.along - a.along < 1e-9 ? b.delta : a.delta + ((along - a.along) / (b.along - a.along)) * (b.delta - a.delta);
    }
    return 0;
  };
  const alongs = [...new Set([...base.calib.map((c) => c.along), ...nodes.map((n) => n.along)])].sort((a, b) => a - b);
  const calib: CalibrationPoint[] = [];
  for (const along of alongs) {
    if (calib.length && along - calib[calib.length - 1].along < 1e-6) continue;
    calib.push({ along, pk: base.measureAt(along).pk + deltaAt(along) });
  }
  // segurança: o PK tem de continuar a variar sempre no mesmo sentido
  for (let i = 1; i < calib.length; i++)
    if (sign * (calib[i].pk - calib[i - 1].pk) <= 0)
      return {
        route: null,
        applied: [],
        segments: [],
        rejected: [...rejected, ...obs.map((o) => ({ refId: o.ref.id, pkBase: o.pkBase, delta: o.delta, reason: 'incompativel' as const, message: 'As confirmações inverteriam a ordem dos PK deste eixo. Nenhuma foi aplicada.' }))],
      };
  const route = new CalibratedRoute(base.road, base.route, calib, 'observado', base.sourceId, opts.sourceName ?? `${base.sourceName} — recalibrado no terreno`);
  return { route, applied, rejected, segments };
}
