/**
 * Ligação mínima ao Supabase Realtime (protocolo Phoenix 1.0.0), sem SDK.
 * https://supabase.com/docs/guides/realtime/protocol
 *
 * Só serve de campainha: ao receber uma alteração em rm.notifications a aplicação volta a pedir a
 * lista ao servidor, que confirma as permissões. O conteúdo recebido pela ligação não é usado.
 */
export interface RealtimeOptions {
  /** https://<projeto>.supabase.co */
  url: string;
  anonKey: string;
  userId: string;
  token: () => Promise<string>;
  /** houve uma alteração, ou a ligação voltou (pode ter-se perdido alguma entretanto) */
  onChange: () => void;
  onState?: (live: boolean) => void;
}

/** O servidor fecha a ligação sem sinal de vida; a documentação pede um a cada 25 s. */
const HEARTBEAT_MS = 25_000;
const MAX_WAIT_MS = 120_000;

export function connectRealtime(o: RealtimeOptions): () => void {
  const topic = `realtime:avisos-${o.userId}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const again = () => {
    if (closed) return;
    clearTimeout(retry);
    retry = setTimeout(() => void open(), Math.min(MAX_WAIT_MS, 2000 * 2 ** failures++));
  };

  async function open() {
    let token: string;
    try {
      token = await o.token();
    } catch {
      return again();
    }
    if (closed || ws) return;
    const s = new WebSocket(`${o.url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(o.anonKey)}&vsn=1.0.0`);
    ws = s;
    let n = 0;
    let beat: ReturnType<typeof setInterval> | undefined;
    let waiting: string | null = null;
    const send = (t: string, event: string, payload: unknown) => {
      const ref = String(++n);
      s.send(JSON.stringify({ topic: t, event, payload, ref, join_ref: t === topic ? '1' : null }));
      return ref;
    };
    s.onopen = () => {
      send(topic, 'phx_join', {
        config: {
          broadcast: { ack: false, self: false },
          presence: { enabled: false },
          postgres_changes: [{ event: 'INSERT', schema: 'rm', table: 'notifications', filter: `user_id=eq.${o.userId}` }],
          private: false,
        },
        access_token: token,
      });
      beat = setInterval(() => {
        if (waiting) return s.close(); // o sinal anterior não teve resposta: ligação morta
        waiting = send('phoenix', 'heartbeat', {});
        void o.token().then(
          (t) => {
            if (t !== token && s.readyState === 1) send(topic, 'access_token', { access_token: (token = t) });
          },
          () => s.close(),
        );
      }, HEARTBEAT_MS);
    };
    s.onmessage = (e: MessageEvent<string>) => {
      const m = JSON.parse(e.data) as { topic: string; event: string; ref: string | null; payload: { status?: string; extension?: string } };
      if (m.event === 'phx_reply' && waiting && m.ref === waiting) waiting = null;
      if (m.topic !== topic) return;
      if (m.event === 'postgres_changes') o.onChange();
      else if (m.event === 'system' && m.payload.extension === 'postgres_changes') {
        if (m.payload.status !== 'ok') return s.close();
        // só agora o servidor está a ouvir a tabela
        failures = 0;
        o.onState?.(true);
        o.onChange();
      } else if (m.event === 'phx_error' || m.event === 'phx_close' || (m.event === 'phx_reply' && m.payload.status === 'error')) s.close();
    };
    s.onclose = () => {
      clearInterval(beat);
      if (ws !== s) return;
      ws = null;
      if (closed) return;
      o.onState?.(false);
      again();
    };
  }

  const online = () => {
    if (ws) return;
    failures = 0;
    clearTimeout(retry);
    void open();
  };
  globalThis.window?.addEventListener?.('online', online);
  void open();
  return () => {
    closed = true;
    clearTimeout(retry);
    globalThis.window?.removeEventListener?.('online', online);
    ws?.close();
  };
}
