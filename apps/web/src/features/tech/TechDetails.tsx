/**
 * E14 — "Detalhes técnicos" (separador Camadas): números para o apoio no terreno — versão, dados
 * guardados neste aparelho, motor PK, GPS e aparelho. Só lê; não altera nada nem envia nada.
 */
import { useState } from 'react';
import { measureDb } from '../measure/db';
import { usePkStore } from '../pk/pkStore';
import { useGpsStore } from '../gps/gpsStore';
import { APP_VERSION } from '../report/ReportPanel';

export interface LocalCounts {
  measurements: number;
  tracks: number;
  trackPoints: number;
  photos: number;
  photoBytes: number;
  elements: number;
  outbox: number;
  outboxErrors: number;
}

export async function localCounts(): Promise<LocalCounts> {
  const db = measureDb;
  let photoBytes = 0;
  await db.photoFiles.each((f) => {
    photoBytes += f.bytes?.byteLength ?? 0;
  });
  const outbox = await db.outbox.toArray();
  return {
    measurements: await db.measurements.filter((m) => !m.deletedAt).count(),
    tracks: await db.tracks.count(),
    trackPoints: await db.trackPoints.count(),
    photos: await db.photos.filter((p) => !p.deletedAt).count(),
    photoBytes,
    elements: await db.elements.filter((e) => !e.archivedAt).count(),
    outbox: outbox.length,
    outboxErrors: outbox.filter((o) => !!(o as { error?: string | null }).error).length,
  };
}

const GPS_LABEL: Record<string, string> = { off: 'desligado', requesting: 'a pedir posição', ok: 'com posição', denied: 'sem autorização', 'service-off': 'localização do aparelho desligada', blocked: 'bloqueado pelo navegador', unavailable: 'sem sinal', timeout: 'sem resposta', insecure: 'página sem HTTPS', unsupported: 'não suportado' };

export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} kB` : `${b} B`).replace('.', ',');

/** Linhas "rótulo: valor" (também usadas no texto copiado para o apoio). */
export function techLines(c: LocalCounts | null, pk: { status: string; routes: number | null; buildMs: number | null; bgMs?: number | null; osmKm: number | null }, gps: { status: string; acc: number | null; ageS: number | null }, dev: { cores: number | null; memoryGb: number | null; online: boolean; ua: string }): [string, string][] {
  const lines: [string, string][] = [['Aplicação', `RoadMeasure ${APP_VERSION}`]];
  if (c) {
    lines.push(['Medições', String(c.measurements)]);
    lines.push(['Percursos', `${c.tracks} (${c.trackPoints.toLocaleString('pt-PT')} posições)`]);
    lines.push(['Fotografias', `${c.photos} (${fmtBytes(c.photoBytes)} no aparelho)`]);
    lines.push(['Elementos', String(c.elements)]);
    lines.push(['Por enviar', c.outbox ? `${c.outbox} alteração(ões)${c.outboxErrors ? `, ${c.outboxErrors} com erro` : ''}` : 'nada']);
  }
  lines.push([
    'Motor PK',
    pk.status === 'ready' ? `${pk.routes ?? 0} eixos calibrados${pk.osmKm != null ? ` (OSM ${Math.round(pk.osmKm)} km)` : ''}${pk.buildMs != null ? ` · construído em ${(pk.buildMs / 1000).toFixed(1).replace('.', ',')} s` : ''}${pk.bgMs != null ? ` (+ ${(pk.bgMs / 1000).toFixed(1).replace('.', ',')} s em segundo plano)` : ''}` : pk.status,
  ]);
  const gs = GPS_LABEL[gps.status] ?? gps.status;
  lines.push(['GPS', gps.acc != null ? `${gs} · precisão declarada ±${Math.round(gps.acc)} m · há ${gps.ageS ?? '?'} s` : gs]);
  lines.push(['Aparelho', `${dev.cores ?? '?'} núcleos${dev.memoryGb ? ` · ${dev.memoryGb} GB` : ''} · ${dev.online ? 'com rede' : 'sem rede'}`]);
  lines.push(['Navegador', dev.ua]);
  return lines;
}

export default function TechDetails() {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<LocalCounts | null>(null);
  const [copied, setCopied] = useState(false);
  const pkStatus = usePkStore((s) => s.status);
  const report = usePkStore((s) => s.report);
  const buildMs = usePkStore((s) => s.buildMs);
  const bgMs = usePkStore((s) => s.bgMs);
  const pk = { status: pkStatus, routes: report?.routes ?? null, buildMs, bgMs, osmKm: report?.osm?.km ?? null };
  const gpsStatus = useGpsStore((s) => s.status);
  const fix = useGpsStore((s) => s.fix);
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lines = techLines(
    counts,
    pk,
    { status: gpsStatus, acc: fix?.accuracy ?? null, ageS: fix ? Math.round((Date.now() - fix.timestamp) / 1000) : null },
    { cores: nav.hardwareConcurrency ?? null, memoryGb: nav.deviceMemory ?? null, online: nav.onLine, ua: nav.userAgent.replace(/\s*\(KHTML, like Gecko\)/, '').slice(0, 140) },
  );
  return (
    <div>
      <button
        className="flex w-full items-center text-left text-[11px] font-semibold uppercase tracking-wider text-slate-400"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          if (!open) void localCounts().then(setCounts);
        }}
      >
        Detalhes técnicos
        <span className="ml-auto">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-1 text-xs">
          <dl className="space-y-0.5">
            {lines.map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="w-24 shrink-0 text-slate-500">{k}</dt>
                <dd className="min-w-0 break-words text-slate-300">{v}</dd>
              </div>
            ))}
          </dl>
          <button
            className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700"
            onClick={() => {
              void navigator.clipboard?.writeText(lines.map(([k, v]) => `${k}: ${v}`).join('\n')).then(() => setCopied(true));
            }}
          >
            {copied ? 'Copiado' : 'Copiar para o apoio'}
          </button>
          <p className="text-[11px] text-slate-500">Só informação deste aparelho; nada é enviado automaticamente.</p>
        </div>
      )}
    </div>
  );
}
