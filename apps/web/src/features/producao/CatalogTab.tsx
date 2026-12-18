/** Catálogo de marcações: todos consultam; só quem gere o catálogo altera (o servidor confirma). */
import { useMemo, useRef, useState } from 'react';
import { useSyncStore } from '../sync/syncStore';
import { api, readMarkImage, saveCatalogItem, uploadImage } from './actions';
import { listCatalog } from './catalogRepo';
import { markArt } from './markArt';
import { TYPE_LABEL, UNITS, fmtFactor, needsImage, parseQty, searchCatalog, type CatalogItem, type MarkType, type MarkUnit } from './model';
import { isManagerOf } from './prodSync';
import type { PaintImage } from './types';
import { MarkImage, Note, btn, btnMain, input, useLive } from './ui';

const BLANK = (): CatalogItem => ({ id: crypto.randomUUID(), version: 0, type: 'spray', code: '', group: '', name: '', width: null, ratio: '', factor: null, unit: 'ml', source: '', active: true, images: [{ label: '', hash: null }] });

const lacksImage = (c: CatalogItem) => needsImage(c) && c.images.some((i) => !i.hash && !markArt(c.id, i.label));

export default function CatalogTab() {
  const user = useSyncStore((s) => s.user);
  useSyncStore((s) => s.last); // a permissão de gestor chega com a sincronização
  const manager = isManagerOf(user?.id);
  const all = useLive(listCatalog, []);
  const [q, setQ] = useState('');
  const [type, setType] = useState<MarkType | ''>('');
  const [noImage, setNoImage] = useState(false);
  const [edit, setEdit] = useState<CatalogItem | null>(null);
  const list = useMemo(() => searchCatalog((all ?? []).filter((c) => (manager || c.active) && (!type || c.type === type) && (!noImage || lacksImage(c))), q), [all, manager, type, noImage, q]);
  const missing = (all ?? []).filter((c) => c.active && lacksImage(c)).length;

  if (edit) return <CatalogForm key={`${edit.id}-${edit.version}`} item={edit} groups={[...new Set((all ?? []).map((c) => c.group))]} manager={manager} onClose={() => setEdit(null)} />;
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3 pb-24">
      {missing > 0 && <Note>{missing} elemento(s) ainda sem desenho técnico validado: aparecem com “imagem pendente”. Os desenhos são carregados por quem gere o catálogo.</Note>}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input type="search" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar por código, grupo, largura…" aria-label="Procurar no catálogo" />
        <select className={input} value={type} aria-label="Tipo" onChange={(e) => setType(e.target.value as MarkType | '')}>
          <option value="">Spray e Manual</option>
          <option value="spray">Spray</option>
          <option value="manual">Manual</option>
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={noImage} onChange={(e) => setNoImage(e.target.checked)} /> Só com imagem em falta</label>
      </div>
      {manager && <button className={btnMain} onClick={() => setEdit(BLANK())}>+ Novo elemento</button>}
      <p className="text-xs text-slate-400">{list.length} elemento(s)</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {list.map((c) => (
          <button key={c.id} onClick={() => setEdit(c)} className={`flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-2 text-left hover:border-slate-500 ${c.active ? '' : 'opacity-60'}`}>
            {(needsImage(c) || c.images[0]?.hash) && <MarkImage hash={c.images[0]?.hash ?? null} of={c.id} variant={c.images[0]?.label} alt={c.name} className="h-14 w-[4.5rem]" />}
            <span className="min-w-0">
              <span className="block text-sm font-medium leading-tight">{c.name}</span>
              <span className="block text-xs text-slate-400">{[c.code || 'sem código RST', c.group, TYPE_LABEL[c.type]].join(' · ')}</span>
              <span className={`block text-xs ${c.factor === null ? 'text-amber-300' : 'text-slate-400'}`}>fator {fmtFactor(c.factor)} m²/{c.unit} · v{c.version}{!c.active && ' · inativo'}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function CatalogForm({ item, groups, manager, onClose }: { item: CatalogItem; groups: string[]; manager: boolean; onClose: () => void }) {
  const [c, setC] = useState(item);
  const [factor, setFactor] = useState(item.factor === null ? '' : String(item.factor).replace('.', ','));
  const [width, setWidth] = useState(item.width === null ? '' : String(item.width).replace('.', ','));
  const [reason, setReason] = useState('');
  const [origin, setOrigin] = useState<PaintImage['origin']>('oficial');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [hist, setHist] = useState<(CatalogItem & { reason: string })[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const slot = useRef(0);
  const set = (p: Partial<CatalogItem>) => setC((x) => ({ ...x, ...p }));
  const f = factor.trim() === '' ? null : parseQty(factor);
  const w = width.trim() === '' ? null : parseQty(width);
  const bad = (factor.trim() !== '' && f === null) || (width.trim() !== '' && w === null);
  const factorChanged = f !== item.factor && item.version > 0;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const onFile = (x: File) =>
    void run(async () => {
      const img = await readMarkImage(x, origin, source);
      await uploadImage(img);
      setC((y) => ({ ...y, images: y.images.map((i, k) => (k === slot.current ? { ...i, hash: img.hash } : i)) }));
      setMsg({ tone: 'info', text: 'Imagem carregada. Falta gravar o elemento.' });
    });
  const save = () =>
    void run(async () => {
      await saveCatalogItem({ ...c, factor: f, width: w }, item.version || null, reason.trim());
      onClose();
    });

  const text = (k: 'name' | 'code' | 'group' | 'ratio' | 'source', label: string, extra?: { list?: string; placeholder?: string }) => (
    <label className="block">
      <span className="mb-1 block text-xs text-slate-400">{label}</span>
      <input className={input} disabled={!manager} value={c[k]} onChange={(e) => set({ [k]: e.target.value })} {...extra} />
    </label>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-3 pb-24">
      <input ref={file} type="file" accept=".svg,.png,image/svg+xml,image/png" className="hidden" onChange={(e) => {
        const x = e.target.files?.[0];
        e.target.value = '';
        if (x) onFile(x);
      }} />
      <div className="flex items-center gap-2">
        <button className={btn} onClick={onClose} aria-label="Voltar ao catálogo">←</button>
        <h2 className="text-lg font-semibold leading-tight">{item.version ? item.name : 'Novo elemento'}</h2>
      </div>
      {!manager && <Note>Só consulta. Alterar fatores e imagens é reservado a quem gere o catálogo.</Note>}
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}

      {(needsImage(c) || c.images.some((i) => i.hash)) && <div className="space-y-2 rounded-xl border border-slate-700 p-3">
        {c.images.map((i, k) => (
          <div key={k} className="flex items-center gap-3">
            <MarkImage hash={i.hash} of={c.id} variant={i.label} alt={i.label || c.name} className="h-24 w-32" />
            <div className="space-y-2 text-sm">
              {i.label && <p>{i.label}</p>}
              {!i.hash && (markArt(c.id, i.label) ? <p className="max-w-md text-xs text-slate-400">Desenho à escala. {markArt(c.id, i.label)!.source}.</p> : <p className="text-xs text-amber-300">Imagem pendente</p>)}
              {manager && <button className={btn} disabled={busy || source.trim().length < 3} onClick={() => ((slot.current = k), file.current?.click())}>{i.hash || markArt(c.id, i.label) ? 'Substituir imagem' : 'Carregar imagem'}</button>}
            </div>
          </div>
        ))}
        {manager && (
          <div className="grid gap-2 border-t border-slate-800 pt-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs text-slate-400">Origem do desenho</span>
              <select className={input} value={origin} onChange={(e) => setOrigin(e.target.value as PaintImage['origin'])}>
                <option value="oficial">Oficial (norma ou regulamento)</option>
                <option value="empresa">Fornecido pela empresa</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-slate-400">De onde vem (obrigatório para carregar)</span>
              <input className={input} value={source} maxLength={300} onChange={(e) => setSource(e.target.value)} placeholder="Ex.: RST, quadro XX" />
            </label>
            <p className="text-xs text-slate-400 sm:col-span-2">SVG ou PNG até 500 kB, com as proporções originais. As medições já feitas mantêm a imagem que tinham.</p>
          </div>
        )}
      </div>}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">{text('name', 'Designação')}</div>
        {text('code', 'Código RST')}
        {text('group', 'Grupo', { list: 'grupos' })}
        <datalist id="grupos">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-400">Tipo</span>
          <select className={input} disabled={!manager} value={c.type} onChange={(e) => set({ type: e.target.value as MarkType })}>
            <option value="spray">Spray</option>
            <option value="manual">Manual</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-400">Unidade</span>
          <select className={input} disabled={!manager} value={c.unit} onChange={(e) => set({ unit: e.target.value as MarkUnit })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-400">Fator (m² por {c.unit}) — vazio = por confirmar</span>
          <input className={input} inputMode="decimal" disabled={!manager} value={factor} onChange={(e) => setFactor(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-400">Largura (m), só informativa</span>
          <input className={input} inputMode="decimal" disabled={!manager} value={width} onChange={(e) => setWidth(e.target.value)} />
        </label>
        {text('ratio', 'Traço / espaço, só informativo')}
        {text('source', 'Fonte do fator', { placeholder: 'Ex.: folha de medições da empresa' })}
      </div>
      {manager && (
        <>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.active} onChange={(e) => set({ active: e.target.checked })} /> Ativo (aparece ao criar medições)</label>
          <label className="block">
            <span className="mb-1 block text-xs text-slate-400">Motivo da alteração{factorChanged ? ' (obrigatório: muda o fator)' : ''}</span>
            <input className={input} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          {factorChanged && <Note tone="warn">O novo fator só se aplica a medições novas. As que já existem mantêm o fator com que foram feitas.</Note>}
          {bad && <Note tone="error">O fator e a largura têm de ser números maiores do que zero.</Note>}
          <button className={`${btnMain} w-full`} disabled={busy || bad || !c.name.trim() || !c.group.trim() || !c.source.trim() || (factorChanged && reason.trim().length < 3)} onClick={save}>Gravar elemento</button>
        </>
      )}
      {item.version > 0 && !hist && <button className={btn} disabled={busy} onClick={() => void run(async () => setHist(await api().catalogHistory(item.id)))}>Ver versões anteriores</button>}
      {hist && (
        <ul className="space-y-1 text-xs text-slate-300">
          {hist.map((h) => <li key={h.version}>v{h.version} · fator {fmtFactor(h.factor)} · {h.updatedAt ? new Date(h.updatedAt).toLocaleDateString('pt-PT') : ''}{h.updatedBy && ` · ${h.updatedBy}`}{h.reason && ` · ${h.reason}`}</li>)}
        </ul>
      )}
    </div>
  );
}
