/**
 * Componente de SERVIDOR para os mapas base ArcGIS (ArcGIS Location Platform).
 *
 * A chave de API (ARCGIS_API_KEY) fica apenas no servidor — nunca é enviada ao navegador nem
 * incluída no bundle (não usa o prefixo VITE_). O navegador recebe só um token de SESSÃO de
 * mapa base (serviço Basemap Styles v2, "sessions/start"): válido no máximo 12 h, limitado ao
 * serviço de mapas base e à família de estilos pedida.
 *
 * Em desenvolvimento é servido pelo Vite (vite.config.ts). Em produção deve ser exposto pelo
 * backend (Fase 5), atrás da autenticação dos utilizadores do RoadMeasure.
 */
export const SESSION_START_URL = 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/sessions/start';

export interface SessionResponse {
  configured: boolean;
  styleFamily?: 'arcgis' | 'open';
  sessionToken?: string;
  /** Fim da sessão (epoch ms). */
  endTime?: number;
  error?: string;
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function startBasemapSession(apiKey: string | undefined, styleFamily: 'arcgis' | 'open', fetchImpl: Fetch = fetch as unknown as Fetch): Promise<SessionResponse> {
  if (!apiKey) return { configured: false, error: 'ARCGIS_API_KEY não configurada no servidor (apps/web/.env.local). Mapas base Esri indisponíveis.' };
  const url = `${SESSION_START_URL}?styleFamily=${styleFamily}&durationSeconds=43200`;
  try {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    const body = (await res.json()) as { sessionToken?: string; endTime?: number; error?: { message?: string } };
    if (!res.ok || !body.sessionToken) return { configured: true, error: `Location Platform recusou a sessão (HTTP ${res.status}): ${body.error?.message ?? 'sem token'}` };
    return { configured: true, styleFamily, sessionToken: body.sessionToken, endTime: body.endTime };
  } catch (e) {
    return { configured: true, error: `Sem ligação ao ArcGIS Location Platform: ${(e as Error).message}` };
  }
}

/** Middleware connect/Vite: GET /api/arcgis/basemap-session?styleFamily=arcgis|open */
export function basemapSessionMiddleware(getKey: () => string | undefined) {
  return async (req: { url?: string }, res: { statusCode: number; setHeader(k: string, v: string): void; end(s: string): void }, next: () => void) => {
    if (!req.url?.startsWith('/api/arcgis/basemap-session')) return next();
    const fam = new URL(req.url, 'http://x').searchParams.get('styleFamily') === 'open' ? 'open' : 'arcgis';
    const out = await startBasemapSession(getKey(), fam);
    res.statusCode = out.sessionToken ? 200 : out.configured ? 502 : 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(out));
  };
}
