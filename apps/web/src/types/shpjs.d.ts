declare module 'shpjs' {
  /** Lê um Shapefile (ZIP ou URL) e devolve FeatureCollection(s) em WGS84. */
  export default function shp(input: ArrayBuffer | string): Promise<unknown>;
}
