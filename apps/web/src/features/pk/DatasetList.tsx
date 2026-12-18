import { useEffect, useState } from 'react';
import { crsByEpsg, normalizeRoadRef } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { pkDb, type PkDataset } from './db';
import { isOutdated } from './importPlan';
import { usePkStore } from './pkStore';
import { QualityBadge } from './PkInfo';
import DatasetShareBox from './DatasetShareBox';
import { clearShareNotices, shareNotices } from '../sync/datasetShare';

const btn = 'rounded border border-slate-600 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700 pointer-coarse:py-2';
const date = (iso: string) => new Date(iso).toLocaleDateString('pt-PT');

/** Conjuntos importados: ligar, preferir, ver a origem, transferir o ficheiro original e apagar. */
export default function DatasetList() {
  const datasets = usePkStore((s) => s.datasets);
  const map = useMapStore((s) => s.map);
  const [q, setQ] = useState('');
  const [inView, setInView] = useState(false);
  const [read, setRead] = useState(false);
  const gone = read ? [] : shareNotices();

  const text = q.trim().toLowerCase();
  const road = normalizeRoadRef(q.trim()) ?? q.trim().toUpperCase();
  const bounds = inView ? map?.getBounds() : null;
  const list = datasets.filter((d) => {
    if (text && !`${d.name} ${d.entity}`.toLowerCase().includes(text) && !d.roads?.includes(road)) return false;
    if (bounds && d.bbox) return d.bbox[0] <= bounds.getEast() && d.bbox[2] >= bounds.getWest() && d.bbox[1] <= bounds.getNorth() && d.bbox[3] >= bounds.getSouth();
    return true;
  });

  return (
    <>
      {gone.length > 0 && (
        <div className="rounded border border-amber-800 p-2 text-xs text-amber-200">
          <p>Deixou de ter acesso a: {gone.join(', ')}. A cópia foi retirada deste aparelho. As medições mantêm o PK já gravado.</p>
          <button
            className={`mt-1.5 ${btn}`}
            onClick={() => {
              clearShareNotices();
              setRead(true);
            }}
          >
            Percebi
          </button>
        </div>
      )}
      {datasets.length > 2 && (
        <div className="space-y-1 px-2 py-1">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar por nome, entidade ou estrada" aria-label="Procurar conjuntos" className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100" />
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" className="accent-sky-500" checked={inView} onChange={(e) => setInView(e.target.checked)} />
            Só os da zona visível no mapa
          </label>
        </div>
      )}
      {list.map((d) => (
        <DatasetCard key={d.id} d={d} />
      ))}
      {datasets.length > 0 && !list.length && <p className="px-2 text-xs text-slate-400">Nenhum conjunto corresponde à procura.</p>}
    </>
  );
}

function DatasetCard({ d }: { d: PkDataset }) {
  const { engine, datasets, setDatasetEnabled, removeDataset, setPreferred } = usePkStore();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const replaced = datasets.find((x) => x.replaces === d.id);

  const sharedIn = d.shares ?? [];
  const shareKey = sharedIn.map((s) => s.project).join();
  useEffect(() => setMsg(null), [shareKey]);

  async function remove() {
    if (sharedIn.length) return setMsg(`Está partilhado em ${sharedIn.map((s) => `"${s.projectName}"`).join(', ')}. Deixe de partilhar primeiro.`);

    // o que deixa de ter base: confirmações que corrigem este conjunto e medições com PK calculado por ele
    const refs = engine?.refs.filter((r) => r.status !== 'rejeitada' && engine.recalOf(r.id)?.source === d.name).length ?? 0;
    const { measureDb } = await import('../measure/db');
    const measured = await measureDb.measurements.filter((m) => m.pkSource === d.name || !!m.pkSource?.startsWith(`${d.name} —`)).count();
    const deps = [refs && `${refs} PK confirmado(s) corrigem este conjunto (ficam guardados)`, measured && `${measured} medição(ões) têm PK calculado com ele (mantêm o PK já gravado)`].filter(Boolean);
    if (confirm(`Apagar "${d.name}" deste dispositivo, incluindo o ficheiro original?\n${deps.length ? `\n${deps.join('\n')}\n` : ''}\nNão se pode desfazer. Para deixar de o usar sem o apagar, basta desligá-lo.`)) await removeDataset(d.id);
  }

  async function original() {
    const f = await pkDb.files.get(d.id);
    if (!f) return setMsg('O ficheiro original não foi guardado (importação anterior à v0.27.0).');
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <div className={`rounded border px-2 py-1.5 ${d.preferred && d.enabled ? 'border-sky-600' : 'border-slate-700'}`}>
      <div className="flex items-start gap-2">
        <input type="checkbox" aria-label={`Usar ${d.name}`} checked={d.enabled} onChange={(e) => void setDatasetEnabled(d.id, e.target.checked)} className="mt-1 accent-sky-500" />
        <button className="min-w-0 flex-1 text-left" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="block truncate text-sm text-slate-100" title={d.name}>
            {d.name}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
            <QualityBadge quality={d.classification} />
            {[d.markerCount && `${d.markerCount.toLocaleString('pt-PT')} marcos`, d.axisCount && `${d.axisCount.toLocaleString('pt-PT')} ${d.axisCount === 1 ? 'eixo' : 'eixos'}`].filter(Boolean).join(' · ')}
            {d.axisCount > 0 && d.axesWithPk === 0 && !d.markerCount ? ' · sem PK' : ''}
          </span>
          {sharedIn.length > 0 && (
            <span className="block text-[11px] text-cyan-300">
              {d.received && !sharedIn[0].mine ? `Partilhado por ${sharedIn[0].by} · ${sharedIn[0].projectName}` : `Partilhado em ${sharedIn.map((s) => s.projectName).join(', ')}`}
            </span>
          )}
          {d.preferred && d.enabled && <span className="block text-[11px] text-sky-300">Fonte preferida</span>}
          {replaced && <span className="block text-[11px] text-slate-400">Substituído por "{replaced.name}"</span>}
          {d.enabled && isOutdated(d) && <span className="block text-[11px] text-amber-300">Dados com mais de um ano: confirme se há versão nova.</span>}
        </button>
        <span className="text-slate-400" aria-hidden>
          {open ? '▴' : '▾'}
        </span>
      </div>
      {open && (
        <div className="mt-2 space-y-2 border-t border-slate-700 pt-2 text-xs">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {(
              [
                ['Entidade', d.entity],
                ['Referência', d.reference],
                ['Licença', d.license],
                ['Ficheiro', [d.fileName, d.format].filter(Boolean).join(' · ')],
                ['Coordenadas', d.epsg ? `${crsByEpsg(d.epsg)?.name ?? ''} (EPSG:${d.epsg})${d.crsDeclared === false ? ', indicado na importação' : ''}` : ''],
                ['Data dos dados', d.sourceDate ? date(d.sourceDate) : 'não indicada'],
                ['Importado', `${date(d.importedAt)}${d.importedBy ? ` · ${d.importedBy}` : ''}`],
                ['Versão', String(d.version ?? 1)],
                ['Extensão', d.lengthM ? `${(d.lengthM / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} km` : ''],
                ['Estradas', d.roads?.length ? d.roads.slice(0, 20).join(', ') + (d.roads.length > 20 ? `… (${d.roads.length})` : '') : ''],
                ['Observações', d.notes],
              ] as [string, string | undefined][]
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-slate-400">{k}</dt>
                  <dd className="min-w-0 break-words text-slate-100">{v}</dd>
                </div>
              ))}
          </dl>
          {d.warnings?.map((w) => (
            <p key={w} className="text-amber-300">
              {w}
            </p>
          ))}
          <div className="flex flex-wrap gap-1.5">
            {d.bbox && (
              <button className={btn} onClick={() => useMapStore.getState().map?.fitBounds([[d.bbox![0], d.bbox![1]], [d.bbox![2], d.bbox![3]]], { padding: 50, maxZoom: 16 })}>
                Ver no mapa
              </button>
            )}
            {d.enabled && (
              <button className={btn} onClick={() => void setPreferred(d.preferred ? null : d.id)}>
                {d.preferred ? 'Deixar de preferir' : 'Preferir esta fonte'}
              </button>
            )}
            {!d.received && (
              <>
                <button className={btn} onClick={() => void original()}>
                  Ficheiro original
                </button>
                <button className="rounded px-2 py-1 text-xs text-red-300 hover:bg-red-950 pointer-coarse:py-2" onClick={() => void remove()}>
                  Apagar
                </button>
              </>
            )}
          </div>
          {d.received && <p className="text-slate-400">Cópia recebida do projeto. O ficheiro original está só no aparelho de quem o importou. Para não a usar, desligue-a.</p>}
          <DatasetShareBox d={d} />
          {msg && <p className="text-amber-300">{msg}</p>}
        </div>
      )}
    </div>
  );
}
