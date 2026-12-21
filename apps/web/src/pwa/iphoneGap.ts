/**
 * iPhone com a aplicação instalada no ecrã principal: o iOS deixa a página mais curta do que o ecrã pela
 * altura da barra de estado e, por baixo, sobra uma faixa onde nenhum site consegue desenhar (falha do iOS,
 * WebKit 313800, ainda aberta). A página já acaba acima da barra inicial do iPhone, por isso a margem que lhe
 * deixamos (safe-area-inset-bottom) só aumentava a faixa vazia: retira-se a parte que já está livre.
 * Fora deste caso fica tudo como estava (variável --rm-safe-bottom = env(safe-area-inset-bottom), no CSS).
 */
export interface Geometry {
  /** aplicação instalada (aberta pelo ícone) */
  standalone: boolean;
  iphone: boolean;
  /** screen.width / screen.height (no iPhone não trocam ao rodar) */
  screenW: number;
  screenH: number;
  /** largura e altura em que a página é desenhada */
  viewW: number;
  viewH: number;
  /** env(safe-area-inset-bottom), em px */
  safeBottom: number;
}

/** Margem de baixo a usar, em px, ou null para manter env(safe-area-inset-bottom). */
export function bottomMargin(g: Geometry): number | null {
  if (!g.standalone || !g.iphone || !(g.safeBottom > 0)) return null;
  const full = g.viewW > g.viewH ? Math.min(g.screenW, g.screenH) : Math.max(g.screenW, g.screenH);
  const gap = full - g.viewH;
  // menos de 2 px é arredondamento; mais de 100 px já não é a barra de estado (o teclado, por exemplo)
  if (!(gap >= 2 && gap <= 100)) return null;
  return Math.max(0, Math.round(g.safeBottom - gap));
}

export function startIphoneGapFix(w: Window = window): void {
  const d = w.document;
  const iphone = /iPhone|iPod/.test(w.navigator.userAgent);
  if (!iphone || !d.body) return;
  // mede a altura real da página e a margem da barra inicial
  const probe = d.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';
  d.body.appendChild(probe);
  const root = d.documentElement;
  const update = () => {
    const nav = w.navigator as Navigator & { standalone?: boolean };
    const m = bottomMargin({
      standalone: nav.standalone === true || !!w.matchMedia?.('(display-mode: standalone)').matches,
      iphone,
      screenW: w.screen.width,
      screenH: w.screen.height,
      viewW: root.clientWidth,
      viewH: Math.max(root.clientHeight, probe.getBoundingClientRect().height),
      safeBottom: parseFloat(w.getComputedStyle(probe).paddingBottom) || 0,
    });
    if (m === null) root.style.removeProperty('--rm-safe-bottom');
    else root.style.setProperty('--rm-safe-bottom', `${m}px`);
  };
  update();
  w.addEventListener('resize', update);
  w.addEventListener('orientationchange', () => w.setTimeout(update, 400));
  w.addEventListener('pageshow', update);
}
