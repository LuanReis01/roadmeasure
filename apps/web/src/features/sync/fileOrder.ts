/**
 * De que projetos se descarregam os ficheiros grandes (fotografias e posições GPS dos percursos), e por
 * que ordem: primeiro o projeto aberto. O administrador tem acesso a todas as obras; para não encher o
 * telemóvel nem gastar dados, os ficheiros de uma obra que não criou só vêm depois de a abrir neste
 * aparelho. As medições, as folhas e os documentos chegam sempre.
 */
import { isOwn, myCargo, type Cargo } from '../empresa/cargo';
import type { LocalProject } from '../measure/db';
import { activeProjectId } from '../measure/projects';

export function fileOrder(projects: LocalProject[], active: string = activeProjectId(), cargo: Cargo | null = myCargo()): { now: LocalProject[]; later: LocalProject[] } {
  const live = projects.filter((p) => p.remoteId && !p.deletedAt && !p.revoked);
  const waits = (p: LocalProject) => cargo === 'administrador' && p.id !== active && !isOwn(p) && !p.openedAt;
  return {
    now: live.filter((p) => !waits(p)).sort((a, b) => Number(b.id === active) - Number(a.id === active)),
    later: live.filter(waits),
  };
}
