import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';

/** Dados do aparelho sempre atualizados (muda quando a base local muda). */
export function useLive<T>(query: () => Promise<T>, deps: unknown[]): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    const s = liveQuery(query).subscribe({ next: setV, error: (e) => console.error('produção: leitura local', e) });
    return () => s.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}
