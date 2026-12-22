import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { search, type SearchResult } from './searchService';
import { useMapStore } from '../../store/mapStore';
import { highlightRoad } from '../../map/rrnLayer';

const KIND_LABEL: Record<SearchResult['kind'], string> = { coord: 'Coord.', pk: 'PK', road: 'Estrada', place: 'Local' };

export default function SearchBox() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setResults(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  async function run() {
    const q = query.trim();
    if (!q) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    setMessage(null);
    try {
      const r = await search(q, abort.current.signal);
      setResults(r);
      setActive(0);
      if (!r.length) setMessage('Sem resultados.');
      else if (r.length === 1) go(r[0]);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function go(r: SearchResult) {
    const map = useMapStore.getState().map;
    if (!map) return;
    marker.current?.remove();
    marker.current = null;
    highlightRoad(map, null);
    useMapStore.getState().setPicked(r.kind === 'pk' ? { lngLat: r.lonLat, maxDist: 30 } : null);
    if (r.kind === 'road') {
      highlightRoad(map, r.ref);
      if (!useMapStore.getState().showRrn) useMapStore.getState().setShowRrn(true);
      map.fitBounds(r.bbox, { padding: 60, maxZoom: 14, duration: 1200 });
    } else {
      marker.current = new maplibregl.Marker({ color: '#f59e0b' }).setLngLat(r.lonLat).addTo(map);
      if (r.kind === 'place' && r.bbox) map.fitBounds(r.bbox, { padding: 60, maxZoom: 17, duration: 1200 });
      else map.flyTo({ center: r.lonLat, zoom: Math.max(map.getZoom(), 17), duration: 1200 });
    }
    setResults(null);
  }

  function clear() {
    setQuery('');
    setResults(null);
    setMessage(null);
    marker.current?.remove();
    marker.current = null;
    const map = useMapStore.getState().map;
    if (map) highlightRoad(map, null);
  }

  return (
    <div ref={box} className="relative w-full max-w-xl">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (results?.length && results[active]) go(results[active]);
          else void run();
        }}
        className="flex items-stretch rounded border border-slate-600 bg-slate-800 focus-within:border-sky-500 pointer-coarse:min-h-10"
      >
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setResults(null);
            setMessage(null);
          }}
          onKeyDown={(e) => {
            if (!results?.length) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Escape') setResults(null);
          }}
          placeholder="Estrada, PK (A1 100+250), localidade ou coordenadas"
          aria-label="Pesquisar estrada, PK, localidade ou coordenadas"
          className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none sm:px-3"
        />
        {query && (
          <button type="button" onClick={clear} className="px-2 text-slate-400 hover:text-slate-100" aria-label="Limpar pesquisa">
            ×
          </button>
        )}
        <button
          type="submit"
          disabled={busy || !query.trim()}
          aria-label="Pesquisar"
          className="flex shrink-0 items-center justify-center border-l border-slate-600 px-2 py-1.5 text-sm text-sky-300 hover:bg-slate-700 disabled:text-slate-500 pointer-coarse:min-w-11 sm:px-3"
        >
          {busy ? (
            '…'
          ) : (
            <>
              {/* no telemóvel só a lupa, para caber o resto do cabeçalho */}
              <svg className="sm:hidden" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-4-4" />
              </svg>
              <span className="hidden sm:inline">Pesquisar</span>
            </>
          )}
        </button>
      </form>
      {(results?.length || message) && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded border border-slate-600 bg-slate-900 shadow-xl">
          {message && <div className="px-3 py-2 text-sm text-slate-400">{message}</div>}
          {results?.map((r, i) => (
            <button
              key={`${r.kind}-${r.label}-${i}`}
              onClick={() => go(r)}
              onMouseEnter={() => setActive(i)}
              className={`flex w-full items-start gap-2 px-3 py-2 text-left text-sm ${i === active ? 'bg-slate-700' : ''}`}
            >
              <span className="mt-0.5 shrink-0 rounded bg-slate-700 px-1.5 text-[10px] uppercase tracking-wide text-slate-300">{KIND_LABEL[r.kind]}</span>
              <span className="min-w-0">
                <span className="block truncate text-slate-100">{r.label}</span>
                <span className="block truncate text-xs text-slate-400">{r.sublabel}</span>
              </span>
            </button>
          ))}
          {results?.some((r) => r.kind === 'place') && (
            <div className="border-t border-slate-700 px-3 py-1 text-[10px] text-slate-500">Pesquisa © OpenStreetMap / Nominatim</div>
          )}
        </div>
      )}
    </div>
  );
}
