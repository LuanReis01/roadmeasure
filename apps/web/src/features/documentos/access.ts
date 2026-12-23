/** Quem vê os preços e o auto de medições: o dono do projeto e a gestão. O servidor volta a verificar. */
import { LOCAL_PROJECT_ID, type LocalProject } from '../measure/db';
import type { ProdFunc } from '../producao/model';
import type { ProdSettings } from '../producao/types';

/** As mesmas funções de rm.sees_prices (migração 0022). */
export const PRICE_FUNCS: ProdFunc[] = ['administrativo', 'responsavel_obra', 'direcao_producao'];

/** Projeto criado pela pessoa (o "Projeto local" é o sítio das medições avulsas, não um projeto). */
export const isRealProject = (p: LocalProject | undefined): p is LocalProject => !!p && p.id !== LOCAL_PROJECT_ID && !p.deletedAt;

export function seesPrices(p: LocalProject | undefined, set: Pick<ProdSettings, 'mine'> | undefined): boolean {
  if (!isRealProject(p) || p.revoked) return false;
  return !p.remoteId || p.role === 'dono' || !!set?.mine.some((f) => PRICE_FUNCS.includes(f));
}
export const NO_PRICES = 'Os preços e o auto de medições deste projeto só são vistos pelo dono e por quem tem a função Administrativo, Responsável de obra ou Direção de produção. As suas medições entram no auto na mesma.';
