/** Painel de controlo: filtros, totais, evolução e quantidades, calculados com os dados do aparelho. */
import { useMemo, useState } from 'react';
import type { LocalProject } from '../measure/db';
import { NO_FILTER, byElement, byKey, dashRows, evolution, filterDocs, stateCounts, type Bar, type DashFilter } from './prodStats';
import { STATUSES, STATUS_LABEL, TYPE_LABEL, fmt, totals, type DocStatus, type MarkType } from './model';
import type { ProdDoc } from './types';
import { Note, btn, input } from './ui';

/** Cores verificadas para daltonismo e contraste sobre o fundo do painel. */
const SPRAY = '#3987e5';
const MANUAL = '#d95926';

export default function Dashboard({ docs, projects, project, onStatus }: { docs: ProdDoc[]; projects: LocalProject[]; project: string; onStatus: (s: DocStatus | 'por-validar') => void }) {
  const [f, setF] = useState<DashFilter>(NO_FILTER);
  const [err, setErr] = useState('');
  const full = useMemo(() => ({ ...f, project }), [f, project]);
  const rows = useMemo(() => dashRows(docs, full), [docs, full]);
  const chosen = useMemo(() => filterDocs(docs, full), [docs, full]);
  const t = useMemo(() => totals(rows.map((r) => r.line)), [rows]);
  const ev = useMemo(() => evolution(rows), [rows]);
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const teams = useMemo(() => [...new Set(docs.map((d) => d.data.chefe).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt')), [docs]);
  const states = stateCounts(chosen);
  const elements = useMemo(() => byElement(rows), [rows]);
  const set = (p: Partial<DashFilter>) => setF((x) => ({ ...x, ...p }));
  const filtered = Object.values(f).some(Boolean);

  const exportXlsx = async () => {
    setErr('');
    try {
      const { exportPeriod } = await import('./exportFiles');
      await exportPeriod(rows.map((r) => ({ ...r, project: names.get(r.doc.projectId) ?? '' })), `Producao ${[f.from, f.to].filter(Boolean).join(' a ') || 'completa'}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 pb-24">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6" role="group" aria-label="Filtros">
        <Pick label="De"><input type="date" className={input} value={f.from} onChange={(e) => set({ from: e.target.value })} /></Pick>
        <Pick label="Até"><input type="date" className={input} value={f.to} onChange={(e) => set({ to: e.target.value })} /></Pick>
        <Pick label="Equipa (chefe)">
          <select className={input} value={f.team} onChange={(e) => set({ team: e.target.value })}>
            <option value="">Todas</option>
            {teams.map((x) => <option key={x}>{x}</option>)}
          </select>
        </Pick>
        <Pick label="Tipo de pintura">
          <select className={input} value={f.type} onChange={(e) => set({ type: e.target.value as MarkType | '' })}>
            <option value="">Spray e Manual</option>
            <option value="spray">{TYPE_LABEL.spray}</option>
            <option value="manual">{TYPE_LABEL.manual}</option>
          </select>
        </Pick>
        <Pick label="Estado">
          <select className={input} value={f.status} onChange={(e) => set({ status: e.target.value as DocStatus | '' })}>
            <option value="">Todos os válidos</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </Pick>
        <Pick label="Local ou zona"><input type="search" className={input} value={f.place} onChange={(e) => set({ place: e.target.value })} /></Pick>
      </div>
      {filtered && <button className="text-xs text-sky-300 underline" onClick={() => setF(NO_FILTER)}>Limpar filtros</button>}

      <div className="grid gap-2 sm:grid-cols-3">
        <Tile label="Área efetiva total" value={`${fmt(t.total)} m²`} big />
        <Tile label={TYPE_LABEL.spray} value={`${fmt(t.spray)} m²`} color={SPRAY} />
        <Tile label={TYPE_LABEL.manual} value={`${fmt(t.manual)} m²`} color={MANUAL} />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([['Por validar', states.pending, 'por-validar'], ['Aprovados', states.approved, 'aprovado'], ['Devolvidos', states.returned, 'devolvido'], ['Rascunhos', states.draft, 'rascunho']] as const).map(([l, n, s]) => (
          <button key={l} className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-left hover:border-slate-500" onClick={() => onStatus(s)}>
            <span className="block text-xs text-slate-400">{l}</span>
            <span className="text-xl font-semibold">{n}</span> <span className="text-xs text-slate-400">registo(s)</span>
          </button>
        ))}
      </div>
      {t.pending > 0 && <Note tone="warn">{t.pending} medição(ões) com o fator por confirmar não entram nas áreas.</Note>}
      <p className="text-xs text-slate-500">Cada medição conta uma só vez, na data do registo onde foi escrita, mesmo que a folha esteja associada a vários diários. Inclui rascunhos; para ver só a produção aprovada, escolha o estado “Aprovado”.</p>

      {rows.length === 0 ? (
        <Note>Não há medições com estes filtros.</Note>
      ) : (
        <>
          <Card title={`Produção por ${ev.grain} (m²)`}>
            <Columns bars={ev.bars} />
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card title="Por empreitada (m²)"><Rows bars={byKey(rows, (r) => r.doc.projectId, (k) => names.get(k) ?? '—')} /></Card>
            <Card title="Por equipa (m²)"><Rows bars={byKey(rows, (r) => r.doc.data.chefe.trim() || 'Sem chefe indicado')} /></Card>
          </div>
          <Card title="Quantidades por tipo de marcação">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-400">
                  <tr><th className="py-1 text-left font-normal">Marcação</th><th className="text-left font-normal">Tipo</th><th className="text-right font-normal">Quantidade</th><th className="text-right font-normal">Área (m²)</th></tr>
                </thead>
                <tbody>
                  {elements.map((e) => (
                    <tr key={e.key} className="border-t border-slate-800">
                      <td className="py-1.5 pr-2">{e.name}</td>
                      <td className="pr-2 text-slate-400">{TYPE_LABEL[e.type]}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">{fmt(e.qty, 0)} {e.unit}</td>
                      <td className="whitespace-nowrap pl-2 text-right tabular-nums">{e.pending ? 'fator por confirmar' : fmt(e.area)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <button className={`${btn} w-full`} onClick={() => void exportXlsx()}>Exportar estas medições para Excel</button>
          {err && <Note tone="error">{err}</Note>}
        </>
      )}
    </div>
  );
}

const Pick = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block min-w-0">
    <span className="mb-1 block text-xs text-slate-400">{label}</span>
    {children}
  </label>
);
const Dot = ({ color }: { color: string }) => <span aria-hidden className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />;
const Tile = ({ label, value, color, big }: { label: string; value: string; color?: string; big?: boolean }) => (
  <div className="rounded-xl border border-slate-700 bg-slate-900 p-3">
    <div className="text-xs text-slate-400">{color && <Dot color={color} />}{label}</div>
    <div className={`font-semibold ${big ? 'text-2xl' : 'text-xl'}`}>{value}</div>
  </div>
);
const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3">
    <h3 className="text-sm font-semibold">{title}</h3>
    {children}
  </section>
);
const Legend = () => (
  <div className="flex gap-4 text-xs text-slate-300">
    <span><Dot color={SPRAY} />Spray</span>
    <span><Dot color={MANUAL} />Manual</span>
  </div>
);
const say = (b: Bar) => `${b.label}: ${fmt(b.spray + b.manual)} m² (Spray ${fmt(b.spray)} · Manual ${fmt(b.manual)})`;

/** Marcas "redondas" do eixo. */
function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v || 1));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v) ?? v;
}

function Columns({ bars }: { bars: Bar[] }) {
  const [on, setOn] = useState<number | null>(null);
  const max = niceMax(Math.max(...bars.map((b) => b.spray + b.manual), 0.001));
  const shown = on === null ? null : bars[on];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend />
        <p className="min-h-4 text-xs text-slate-200" role="status">{shown ? say(shown) : 'Toque numa barra para ver os valores'}</p>
      </div>
      <div className="flex gap-2">
        <div className="flex h-44 flex-col justify-between text-right text-[10px] tabular-nums text-slate-400" aria-hidden>
          <span>{fmt(max, 0)}</span>
          <span>{fmt(max / 2, 0)}</span>
          <span>0</span>
        </div>
        <div className="relative h-44 min-w-0 flex-1 border-b border-slate-600" onMouseLeave={() => setOn(null)}>
          <div className="absolute inset-x-0 top-0 border-t border-slate-800" />
          <div className="absolute inset-x-0 top-1/2 border-t border-slate-800" />
          <div className="relative flex h-full items-end gap-0.5">
            {bars.map((b, k) => (
              <button key={b.key} aria-label={say(b)} className={`flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5 rounded-t ${on === k ? 'bg-slate-800' : ''}`} onMouseEnter={() => setOn(k)} onFocus={() => setOn(k)} onClick={() => setOn(k)}>
                {b.manual > 0 && <span className="w-full max-w-6 rounded-t" style={{ height: `${(b.manual / max) * 100}%`, background: MANUAL }} />}
                {b.spray > 0 && <span className={`w-full max-w-6 ${b.manual > 0 ? '' : 'rounded-t'}`} style={{ height: `${(b.spray / max) * 100}%`, background: SPRAY }} />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-between pl-8 text-[10px] text-slate-400" aria-hidden>
        <span>{bars[0].label}</span>
        {bars.length > 1 && <span>{bars.at(-1)!.label}</span>}
      </div>
      <details className="text-xs text-slate-300">
        <summary className="cursor-pointer">Ver em tabela</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-slate-400"><tr><th className="text-left font-normal">Período</th><th className="text-right font-normal">Spray</th><th className="text-right font-normal">Manual</th><th className="text-right font-normal">Total</th></tr></thead>
          <tbody>{bars.filter((b) => b.spray + b.manual > 0).map((b) => <tr key={b.key} className="border-t border-slate-800"><td className="py-1">{b.label}</td><td className="text-right">{fmt(b.spray)}</td><td className="text-right">{fmt(b.manual)}</td><td className="text-right">{fmt(b.spray + b.manual)}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

function Rows({ bars }: { bars: Bar[] }) {
  const max = Math.max(...bars.map((b) => b.spray + b.manual), 0.001);
  return (
    <>
      <Legend />
      <ul className="space-y-2">
        {bars.map((b) => (
          <li key={b.key} title={say(b)}>
            <div className="flex justify-between gap-2 text-xs"><span className="truncate">{b.label}</span><span className="shrink-0 tabular-nums">{fmt(b.spray + b.manual)}</span></div>
            <div className="mt-1 flex h-3 gap-0.5" role="img" aria-label={say(b)}>
              {b.spray > 0 && <span className={b.manual > 0 ? '' : 'rounded-r'} style={{ width: `${(b.spray / max) * 100}%`, background: SPRAY }} />}
              {b.manual > 0 && <span className="rounded-r" style={{ width: `${(b.manual / max) * 100}%`, background: MANUAL }} />}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
