/** Texto de um PDF com as posições (pdf.js, da Mozilla: gratuito, corre no aparelho e nada é enviado). */
import { getDocument, GlobalWorkerOptions, OPS, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { pdfRows, type Page, type Rule, type Word } from './pdfTable';
import type { Table } from './table';

if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = workerUrl;
const MAX_PAGES = 200;

type Matrix = number[];
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

/** Traços horizontais desenhados na página (a moldura da tabela separa os artigos). */
async function rulesOf(page: PDFPageProxy, view: Matrix): Promise<Rule[]> {
  const out: Rule[] = [];
  const ops = await page.getOperatorList();
  let m = view;
  const stack: Matrix[] = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = times(m, args as Matrix);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(m);
      if (args?.[0]) m = times(m, args[0] as Matrix);
    } else if (fn === OPS.constructPath && args?.[0] !== OPS.endPath) {
      const path = (args?.[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!path || typeof path !== 'object' || !('length' in path)) return;
      let from = [0, 0];
      let at = [0, 0];
      const to = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const edge = (p: number[]) => {
        if (Math.abs(p[1] - at[1]) < 0.5 && Math.abs(p[0] - at[0]) >= 8) out.push({ y: p[1], a: Math.min(p[0], at[0]), b: Math.max(p[0], at[0]) });
        at = p;
      };
      // 0 = mover, 1 = linha, 2 = curva (3 pontos), 3 = curva (2 pontos), 4 = fechar
      for (let k = 0; k < path.length; ) {
        const op = path[k];
        if (op === 0) from = at = to(path[k + 1], path[k + 2]);
        else if (op === 1) edge(to(path[k + 1], path[k + 2]));
        else if (op === 2) at = to(path[k + 5], path[k + 6]);
        else if (op === 3) at = to(path[k + 3], path[k + 4]);
        else if (op === 4) edge(from);
        else return;
        k += [3, 3, 7, 5, 1][op];
      }
    }
  });
  return out;
}

export async function readPdf(bytes: Uint8Array): Promise<Table> {
  // cópia: o pdf.js fica com o que recebe, e o original ainda vai ser guardado
  const task = getDocument({ data: bytes.slice(), useSystemFonts: true, stopAtErrors: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PAGES) throw new Error(`O PDF tem ${pdf.numPages} páginas (máximo ${MAX_PAGES}). Guarde só as páginas da lista de preços.`);
    const pages: Page[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const view = page.getViewport({ scale: 1 });
      const words: Word[] = [];
      for (const it of (await page.getTextContent()).items) {
        if (!('str' in it) || !it.str.trim()) continue;
        // a mesma transformação do ecrã: páginas rodadas (paisagem) ficam direitas
        const [a, b, c, d, e, f] = it.transform as number[];
        const [va, vb, vc, vd, ve, vf] = view.transform as number[];
        const x = va * e + vc * f + ve;
        const y = vb * e + vd * f + vf;
        const dx = va * a + vc * b;
        const dy = vb * a + vd * b;
        if (Math.abs(dy) > Math.abs(dx)) continue; // texto ao alto (carimbos, margens)
        words.push({ x, y, w: it.width, h: Math.hypot(va * c + vc * d, vb * c + vd * d) || it.height, s: it.str });
      }
      // sem a moldura lê-se na mesma, pelo espaço entre as linhas
      pages.push({ words, rules: words.length ? await rulesOf(page, view.transform as number[]).catch(() => []) : [] });
      page.cleanup();
    }
    if (pages.flatMap((p) => p.words).reduce((n, w) => n + w.s.trim().length, 0) < 40 * Math.min(1, pdf.numPages))
      throw new Error('Este PDF não tem texto que se possa ler: é uma digitalização (imagem). Peça a lista em Excel ou o PDF original, não digitalizado.');
    return { name: '', rows: pdfRows(pages) };
  } catch (e) {
    const name = (e as Error).name;
    if (name === 'PasswordException') throw new Error('O PDF está protegido por palavra-passe. Guarde uma cópia sem palavra-passe.');
    if (name === 'InvalidPDFException') throw new Error('O PDF está danificado ou incompleto.');
    throw e;
  } finally {
    await task.destroy();
  }
}
