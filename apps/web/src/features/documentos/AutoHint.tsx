/** Depois de medir: em que artigo do auto entrou a medição ou, a quem gere a lista, que falta associá-la. */
import { measureDb } from '../measure/db';
import { usePaintFlow } from '../producao/paintFlow';
import { useProdUi } from '../producao/prodUi';
import { useLive } from '../producao/ui';
import { seesPrices } from './access';
import { getLpu } from './docsRepo';
import { markKey } from './lpuModel';
import { itemName } from './pickers';

export default function AutoHint({ docId, lineIds }: { docId: string; lineIds: string[] }) {
  const ids = lineIds.join('|');
  const r = useLive(async () => {
    const doc = await measureDb.prodDocs.get(docId);
    const lpu = doc && (await getLpu(doc.projectId));
    if (!lpu) return null;
    const edits = lpu.prices !== false && seesPrices(await measureDb.projects.get(doc.projectId), await measureDb.prodSettings.get(doc.projectId));
    const keys = new Set(doc.data.lines.filter((l) => ids.split('|').includes(l.id)).map(markKey));
    const into = lpu.data.items.filter((i) => lpu.data.links[i.id]?.some((k) => keys.has(k)));
    const linked = new Set(into.flatMap((i) => lpu.data.links[i.id]));
    return { into, missing: !edits ? 0 : [...keys].filter((k) => !linked.has(k) && !lpu.data.ignored.includes(k)).length };
  }, [docId, ids]);
  if (!r || (!r.into.length && !r.missing)) return null;
  const open = () => (usePaintFlow.getState().close(), useProdUi.getState().show('auto'));
  return (
    <div className="space-y-1 text-xs">
      {r.into.map((i) => <p key={i.id} className="line-clamp-2 text-slate-300">Auto de medições: <b>{itemName(i)}</b></p>)}
      {r.missing > 0 && <button className="w-full rounded-lg border border-amber-700 px-2.5 py-2 text-left text-amber-200 pointer-coarse:min-h-11" onClick={open}>Ainda sem artigo no auto de medições: tocar para associar ›</button>}
    </div>
  );
}
