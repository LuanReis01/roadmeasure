/**
 * Os documentos são do projeto: quem tem acesso a ele vê a lista e o auto. Os preços é que são só de quem os
 * pode ver; os outros veem quantidades. O servidor volta a verificar, e a quem não pode nem envia os preços.
 */
import { myCargo } from '../empresa/cargo';
import { LOCAL_PROJECT_ID, type LocalProject } from '../measure/db';
import type { ProdFunc } from '../producao/model';
import type { ProdSettings } from '../producao/types';

/** Sem cargos definidos: as mesmas funções de rm.sees_prices (migração 0022). */
export const PRICE_FUNCS: ProdFunc[] = ['administrativo', 'responsavel_obra', 'direcao_producao'];

/** Projeto criado pela pessoa (o "Projeto local" é o sítio das medições avulsas, não um projeto). */
export const isRealProject = (p: LocalProject | undefined): p is LocalProject => !!p && p.id !== LOCAL_PROJECT_ID && !p.deletedAt;

export function seesPrices(p: LocalProject | undefined, set: Pick<ProdSettings, 'mine'> | undefined): boolean {
  if (!isRealProject(p) || p.revoked) return false;
  // com a migração 0023 é o servidor que diz: administradores e coordenadores
  if (p.remoteId && p.prices !== undefined) return p.prices;
  return !p.remoteId || p.role === 'dono' || !!set?.mine.some((f) => PRICE_FUNCS.includes(f));
}
/** Quem vê os preços, por palavras. */
export const priceViewers = () => (myCargo() ? 'os administradores e os coordenadores do projeto' : 'o dono e a gestão do projeto');
export const NO_EDIT = 'Só quem gere o projeto e vê os preços pode alterar a lista e o auto de medições. As suas medições entram no auto na mesma.';
