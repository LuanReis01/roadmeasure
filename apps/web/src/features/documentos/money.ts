/** Euros e quantidades, como se escrevem em português. */
export const eur = (v: number | null) => (v === null ? 'sem preço' : `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true })} €`);
/** Preço unitário: mostra as casas decimais que a lista tiver (0,125 €). */
export const eurUnit = (v: number | null) => (v === null ? 'sem preço' : `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: true })} €`);
