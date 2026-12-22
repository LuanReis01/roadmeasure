/** Toque duplo: enquanto a ação decorre, um novo pedido recebe o resultado da que está em curso, em vez de a repetir. */
export function singleFlight<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  let running: Promise<R> | null = null;
  return (...args) =>
    (running ??= fn(...args).finally(() => {
      running = null;
    }));
}
