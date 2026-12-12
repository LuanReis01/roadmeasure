import { useMemo, useState } from 'react';
import type { LonLat, MeasureKind } from '@roadmeasure/geo';
import { useMeasureStore } from '../measure/measureStore';
import { activeProjectId, listProjects } from '../measure/projects';
import { userName } from '../pk/identity';
import { useSyncStore } from '../sync/syncStore';
import { loadRrnData } from '../pk/rrnData';
import { KIND_LABEL, buildReport, filterMeasurements, reportFileName, type ReportFilters, type ReportMeta } from './reportModel';

export const APP_VERSION = 'v0.10.0';
const KINDS: MeasureKind[] = ['linha', 'area', 'percurso', 'distancia', 'pontos'];

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Eixos da RRN perto das medições (fundo do mapa do PDF); sem rede/sem dados → sem fundo. */
async function backgroundFor(coords: LonLat[]): Promise<LonLat[][]> {
  if (!coords.length) return [];
  try {
    const rrn = await loadRrnData();
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of coords) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
    const pad = Math.max(e - w, n - s, 0.005) * 0.6;
    [w, s, e, n] = [w - pad, s - pad, e + pad, n + pad];
    const out: LonLat[][] = [];
    for (const lines of rrn.roadLines.values()) {
      for (const l of lines) if (l.some(([x, y]) => x >= w && x <= e && y >= s && y <= n)) out.push(l);
      if (out.length > 400) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Relatórios PDF / Excel do projeto ativo (separador Medições). */
export default function ReportPanel() {
  const list = useMeasureStore((s) => s.list);
  const user = useSyncStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const [kinds, setKinds] = useState<MeasureKind[]>([]);
  const [road, setRoad] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<null | 'pdf' | 'xlsx'>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const filters: ReportFilters = { kinds, road: road || null, from: from || null, to: to || null };
  const count = useMemo(() => filterMeasurements(list, filters).length, [list, kinds, road, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const roads = useMemo(() => [...new Set(list.map((m) => m.road).filter((r): r is string => !!r))].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })), [list]);

  const generate = async (fmt: 'pdf' | 'xlsx') => {
    setBusy(fmt);
    setMsg(null);
    try {
      const pid = activeProjectId();
      const project = (await listProjects()).find((p) => p.id === pid);
      const meta: ReportMeta = {
        title: 'Relatório de medições',
        projectName: project?.name ?? 'Projeto',
        generatedBy: user?.email ?? (userName() || 'Utilizador não identificado'),
        generatedAt: new Date(),
        filters,
        appVersion: APP_VERSION,
      };
      const rep = buildReport(list, meta);
      if (fmt === 'xlsx') {
        const { buildXlsx } = await import('./xlsx');
        download(buildXlsx(rep), reportFileName(meta, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const { buildPdf } = await import('./reportPdf');
        const background = await backgroundFor(rep.rows.flatMap((r) => r.coords));
        download(buildPdf(rep, { background, backgroundAttribution: 'Eixos: Rede Rodoviária Nacional © Infraestruturas de Portugal (CC-BY)' }), reportFileName(meta, 'pdf'), 'application/pdf');
      }
      setMsg(`Relatório ${fmt === 'pdf' ? 'PDF' : 'Excel'} gerado com ${rep.rows.length} medições.`);
    } catch (e) {
      setMsg(`Não foi possível gerar o relatório: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded border border-slate-700 p-2">
      <button className="flex w-full items-center text-left text-xs font-semibold text-slate-200" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Relatório (PDF / Excel)
        <span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <fieldset>
            <legend className="mb-1 text-slate-400">Tipos (nenhum = todos)</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {KINDS.map((k) => (
                <label key={k} className="flex items-center gap-1 text-slate-200">
                  <input type="checkbox" className="accent-sky-500" checked={kinds.includes(k)} onChange={(e) => setKinds((ks) => (e.target.checked ? [...ks, k] : ks.filter((x) => x !== k)))} />
                  {KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-slate-400">
            Estrada
            <select value={road} onChange={(e) => setRoad(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100">
              <option value="">Todas</option>
              {roads.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-slate-400">
              Criadas desde
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
            </label>
            <label className="block text-slate-400">
              até
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
            </label>
          </div>
          <p className="text-slate-400">{count} medições do projeto ativo incluídas.</p>
          <div className="flex gap-2">
            <button disabled={!!busy || count === 0} onClick={() => void generate('pdf')} className="rounded bg-sky-700 px-2.5 py-1 text-white hover:bg-sky-600 disabled:opacity-40">
              {busy === 'pdf' ? 'A gerar…' : 'Descarregar PDF'}
            </button>
            <button disabled={!!busy || count === 0} onClick={() => void generate('xlsx')} className="rounded bg-emerald-700 px-2.5 py-1 text-white hover:bg-emerald-600 disabled:opacity-40">
              {busy === 'xlsx' ? 'A gerar…' : 'Descarregar Excel'}
            </button>
          </div>
          {msg && <p className="text-slate-300">{msg}</p>}
          <p className="text-[11px] text-slate-500">Gerado neste dispositivo (funciona sem rede). Identifica projeto, utilizador, data e unidades.</p>
        </div>
      )}
    </div>
  );
}
