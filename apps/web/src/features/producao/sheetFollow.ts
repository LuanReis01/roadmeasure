/**
 * A folha acompanha o mapa, mas só por decisão de quem mede: quando se apaga ou altera no mapa uma medida
 * que está numa folha, pergunta-se logo o que fazer. Folhas já submetidas ou aprovadas nunca mudam aqui.
 */
import { create } from 'zustand';
import { measureDb, type Measurement } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { docTitle, linksByMeasurement, lockReason, removeLines, saveData } from './docRepo';
import { measuredOf, passes, roundQty, type ProdLine } from './model';
import { measuredQty } from './paintTools';

export interface FollowLine {
  docId: string;
  doc: string;
  line: ProdLine;
  /** porque é que esta folha não se pode alterar (null = pode) */
  locked: string | null;
  /** quantidade nova (já a dobrar nas guias); null = retirar da folha */
  qty: number | null;
}
export interface Ask {
  kind: 'apagada' | 'alterada';
  measurementIds: string[];
  /** nome da medida, ou quantas foram */
  what: string;
  lines: FollowLine[];
}

interface FollowState {
  ask: Ask | null;
  busy: boolean;
  error: string | null;
  apply(): Promise<void>;
  keep(): void;
}

/** Uma medição retirada da folha, com as fotografias que lhe estavam ligadas. */
export interface Taken {
  docId: string;
  line: ProdLine;
  photos: string[];
}
/** Retiradas da folha nesta sessão: o "Desfazer" do mapa volta a pô-las. */
const removed = new Map<string, Taken[]>();

/** Tira estas medições das suas folhas e devolve-as, para se poderem repor. */
export async function take(lines: { docId: string; line: ProdLine }[]): Promise<Taken[]> {
  const out: Taken[] = [];
  for (const docId of new Set(lines.map((l) => l.docId))) {
    const mine = lines.filter((l) => l.docId === docId);
    const photos = (await measureDb.prodDocs.get(docId))?.data.photos ?? [];
    await removeLines(docId, mine.map((l) => l.line.id));
    for (const { line } of mine) out.push({ docId, line, photos: photos.filter((p) => p.lineId === line.id).map((p) => p.id) });
  }
  return out;
}
/** Guarda o que se tirou: repor a medida no mapa volta a pôr na folha as suas marcações. */
export function remember(taken: Taken[]) {
  for (const t of taken) if (t.line.measurementId) removed.set(t.line.measurementId, [...(removed.get(t.line.measurementId) ?? []), t]);
}
export async function giveBack(taken: Taken[]): Promise<void> {
  for (const docId of new Set(taken.map((b) => b.docId))) {
    const doc = await measureDb.prodDocs.get(docId);
    if (!doc || lockReason(doc)) continue; // entretanto foi submetida: fica como está (o detalhe da medida mostra-o)
    const back = taken.filter((b) => b.docId === docId);
    const lineOf = new Map(back.flatMap((b) => b.photos.map((p) => [p, b.line.id])));
    await saveData(docId, (d) => ({
      ...d,
      lines: [...d.lines, ...back.map((b) => b.line).filter((l) => !d.lines.some((x) => x.id === l.id))],
      photos: d.photos.map((p) => (p.lineId === null && lineOf.has(p.id) ? { ...p, lineId: lineOf.get(p.id)! } : p)),
    }));
  }
  for (const t of taken) if (t.line.measurementId) removed.delete(t.line.measurementId);
}

export const useSheetFollow = create<FollowState>((set, get) => ({
  ask: null,
  busy: false,
  error: null,
  async apply() {
    const { ask, busy } = get();
    if (!ask || busy) return;
    set({ busy: true, error: null });
    try {
      const open = ask.lines.filter((l) => !l.locked);
      if (ask.kind === 'apagada') remember(await take(open));
      else
        for (const docId of new Set(open.map((l) => l.docId))) {
          const qty = new Map(open.filter((l) => l.docId === docId).map((l) => [l.line.id, l.qty!]));
          await saveData(docId, (d) => ({ ...d, lines: d.lines.map((l) => (qty.has(l.id) ? { ...l, qty: qty.get(l.id)! } : l)) }));
        }
      set({ ask: null });
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ busy: false });
    }
  },
  keep: () => set({ ask: null, error: null }),
}));

async function linked(ids: string[]): Promise<Omit<FollowLine, 'qty'>[]> {
  const links = linksByMeasurement(await measureDb.prodDocs.toArray());
  const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
  return ids.flatMap((id) => (links.get(id) ?? []).map(({ line, doc }) => ({ docId: doc.id, doc: docTitle(doc), line, locked: lockReason(doc) ?? readOnlyReason(projects.get(doc.projectId)) })));
}

/** Medidas apagadas do mapa: a marcação sai também da folha? */
export async function askRemoved(ms: Pick<Measurement, 'id' | 'name'>[]): Promise<void> {
  const lines = (await linked(ms.map((m) => m.id))).map((l) => ({ ...l, qty: null }));
  if (lines.length) useSheetFollow.setState({ error: null, ask: { kind: 'apagada', measurementIds: ms.map((m) => m.id), what: ms.length === 1 ? `"${ms[0].name}"` : `${ms.length} medidas`, lines } });
}

/** "Apagar todas": as marcações saem logo da folha, sem pergunta. As das folhas submetidas ficam. */
export async function takeAll(ids: string[]): Promise<void> {
  const open = (await linked(ids)).filter((l) => !l.locked);
  if (open.length) remember(await measureDb.transaction('rw', [measureDb.prodDocs, measureDb.prodLog, measureDb.projects], () => take(open)));
}

/** Marcações cuja quantidade na folha já não é a da medida no mapa. */
export async function outdated(m: Measurement): Promise<FollowLine[]> {
  const now = measuredQty(m);
  const value = roundQty(now.value);
  return (await linked([m.id]))
    .filter(({ line }) => line.unit === now.unit && !line.bars && line.partOf === undefined && measuredOf(line) !== value)
    .map((l) => ({ ...l, qty: value * passes(l.line.position) }));
}

/** Medida alterada no mapa (pontos, multiplicador, revisão do percurso): a folha passa para o valor novo? */
export async function askChanged(before: Measurement | undefined, after: Measurement | undefined): Promise<void> {
  if (!before || !after || roundQty(measuredQty(before).value) === roundQty(measuredQty(after).value)) return;
  await askOutdated(after);
}
export async function askOutdated(m: Measurement): Promise<void> {
  const lines = await outdated(m);
  const { ask } = useSheetFollow.getState();
  if (lines.length) useSheetFollow.setState({ error: null, ask: { kind: 'alterada', measurementIds: [m.id], what: `"${m.name}"`, lines } });
  // voltou ao valor que está na folha: já não há nada a perguntar
  else if (ask?.measurementIds.includes(m.id)) useSheetFollow.setState({ ask: null });
}

/** Medidas repostas no mapa: volta à folha o que se tinha retirado com elas. */
export async function putBack(ids: string[]): Promise<void> {
  const { ask } = useSheetFollow.getState();
  if (ask?.kind === 'apagada' && ask.measurementIds.some((id) => ids.includes(id))) useSheetFollow.setState({ ask: null });
  await giveBack(ids.flatMap((id) => removed.get(id) ?? []));
}
