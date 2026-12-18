declare module 'shpjs' {
  const shp: (input: ArrayBuffer | string) => Promise<unknown>;
  export default shp;
  /** `prj` omitido: as coordenadas ficam como estão no ficheiro. */
  export function parseShp(shp: ArrayBuffer | ArrayBufferView, prj?: string): unknown[];
  export function parseDbf(dbf: ArrayBuffer | ArrayBufferView, cpg?: string): Record<string, unknown>[];
}
