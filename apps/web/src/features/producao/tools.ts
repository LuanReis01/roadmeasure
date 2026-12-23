/**
 * Formas de medir do menu Medir. Primeiro escolhe-se COMO medir; o que se mede (tipo de linha e espessura,
 * ou a marcação) escolhe-se a seguir, só entre o que essa forma sabe medir (pedido do utilizador, 2026-12-23).
 * Ficheiro leve: é carregado com o mapa.
 */
import { choosable, hasBars, type CatalogItem, type MarkUnit } from './model';
import type { LineRole } from '../measure/lineRole';
import type { SetupTool } from './paintFlow';

export interface ToolInfo {
  label: string;
  /** segunda linha do botão: curta, para caber em meia largura do menu */
  hint: string;
  icon: string;
  iconW?: number;
}

const TRACK = 'M5 19c3-6 4 2 7-4s5 0 7-10 M5 19h.01';
export const TOOL_INFO: Record<SetupTool, ToolInfo> = {
  linha: { label: 'Linha', hint: 'Vários pontos', icon: 'M4 18 L10 8 L15 14 L20 5' },
  distancia: { label: '2 pontos', hint: 'Do início ao fim', icon: 'M5 19 C9 19 9 5 19 5 M5 19h.01 M19 5h.01', iconW: 2.5 },
  rotunda: { label: 'Rotunda', hint: 'Volta completa', icon: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16 M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6' },
  'meia-rotunda': { label: 'Meia rotunda', hint: 'Só o arco', icon: 'M4 18a8 8 0 0 1 16 0 M4 18h.01 M20 18h.01', iconW: 2.5 },
  'track-pe': { label: 'Percurso a pé', hint: 'Grava com o GPS', icon: TRACK },
  'track-carro': { label: 'Percurso de carro', hint: 'Grava com o GPS', icon: TRACK },
  area: { label: 'Área', hint: 'Yellow Box, raias…', icon: 'M5 7 L17 4 L20 16 L8 20 Z' },
  pontos: { label: 'Contar', hint: 'Setas, símbolos, STOP…', icon: 'M6 6h.01M18 8h.01M9 17h.01M16 18h.01', iconW: 4 },
  barras: { label: 'Passadeiras e barras', hint: 'Quantas e que comprimento', icon: 'M5 5v14 M10 5v14 M15 5v14 M20 5v14', iconW: 2.5 },
};
/** Pela ordem em que aparecem no menu. */
export const TOOL_GROUPS: { title: string; tools: SetupTool[] }[] = [
  { title: 'Linhas', tools: ['linha', 'distancia', 'rotunda', 'meia-rotunda', 'track-pe', 'track-carro'] },
  { title: 'Marcações', tools: ['area', 'pontos', 'barras'] },
];

export const unitOf = (t: SetupTool): MarkUnit => (t === 'area' || t === 'barras' ? 'm²' : t === 'pontos' ? 'un' : 'ml');
/** O que se pode medir com cada forma: cada elemento do catálogo aparece num só tipo de medição. */
export const itemsFor = (t: SetupTool, all: CatalogItem[]) => all.filter((c) => choosable(c) && c.unit === unitOf(t) && hasBars(c) === (t === 'barras'));
/** Eixo e guias ao mesmo tempo não se medem numa rotunda: os dois lados têm perímetros diferentes. */
export const rolesFor = (t: SetupTool): (LineRole | null)[] => (unitOf(t) !== 'ml' ? [] : t === 'rotunda' || t === 'meia-rotunda' ? ['eixo', 'guias', null] : ['eixo', 'guias', 'ambos', null]);
