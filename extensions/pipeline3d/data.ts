import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from "geojson";

type Properties = Record<string, unknown> | null;
export type Pipe = Feature<LineString | MultiLineString, Properties>;
export type NetworkFeature = Feature<Pipe["geometry"] | Point, Properties>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function paths(pipe: Pipe): number[][][] {
  return pipe.geometry.type === "LineString"
    ? [pipe.geometry.coordinates]
    : pipe.geometry.coordinates;
}

function validPosition(position: unknown): position is number[] {
  return Array.isArray(position) && (position.length === 2 || position.length === 3) &&
    position.every(Number.isFinite) && Math.abs(position[0]) <= 180 && Math.abs(position[1]) <= 90;
}

function validPath(path: unknown): path is number[][] {
  return Array.isArray(path) && path.length >= 2 && path.every(validPosition) &&
    path.some(([lon, lat]) => lon !== path[0][0] || lat !== path[0][1]);
}

export function isNetworkFeature(value: unknown): value is NetworkFeature {
  if (!isRecord(value) || value.type !== "Feature" || !isRecord(value.geometry)) return false;
  if (value.properties !== null && !isRecord(value.properties)) return false;
  const { type, coordinates } = value.geometry;
  if (type === "Point") return validPosition(coordinates);
  if (type === "LineString") return validPath(coordinates);
  return type === "MultiLineString" && Array.isArray(coordinates) &&
    coordinates.length > 0 && coordinates.every(validPath);
}

export function isStandardNetwork(features: NetworkFeature[]) {
  return features.some((feature) =>
    feature.properties?.schema_version === "1.0" &&
      feature.properties?.vertical_reference === "terrain-relative" ||
    feature.geometry.type === "LineString" &&
      typeof feature.properties?.diameter_mm === "number" &&
      typeof feature.properties?.cover_depth_start_m === "number" &&
      typeof feature.properties?.cover_depth_end_m === "number",
  );
}

export function positions(feature: NetworkFeature): number[][] {
  const { geometry } = feature;
  if (geometry.type === "Point") return [geometry.coordinates];
  return paths({ ...feature, geometry }).flat();
}
export function featureLabel(feature: NetworkFeature): string {
  const properties = feature.properties;
  const point = feature.geometry.type === "Point";
  return String((point ? properties?.node_id ?? properties?.point_id : properties?.pipe_id) ??
    properties?.name ?? feature.id ?? (point ? "管点" : "管线"));
}

function acceptsLegacyCrs(crs: unknown) {
  if (!isRecord(crs) || crs.type !== "name" || !isRecord(crs.properties)) return false;
  const name = crs.properties.name;
  return typeof name === "string" &&
    /^(EPSG:4326|OGC:CRS84|urn:ogc:def:crs:OGC:(?:\d+(?:\.\d+)*)?:CRS84)$/i.test(name.trim());
}

export function parseNetwork(contents: string): FeatureCollection<NetworkFeature["geometry"], Properties> {
  const value: unknown = JSON.parse(contents.replace(/^\uFEFF/, ""));
  if (!isRecord(value) || value.type !== "FeatureCollection" ||
      !Array.isArray(value.features) || value.features.length === 0) {
    throw new Error("请选择包含管线或管点的 GeoJSON FeatureCollection。");
  }
  if (Object.hasOwn(value, "crs") && !acceptsLegacyCrs(value.crs)) {
    throw new Error("仅支持 WGS84 经度、纬度坐标。请转换文件的坐标系后再导入。");
  }
  return networkCollection(value.features);
}

export function networkCollection(features: readonly unknown[]): FeatureCollection<NetworkFeature["geometry"], Properties> {
  if (!features.length) throw new Error("图层没有可导入的管线或管点。");
  const validated = features.map((item, index) => {
    if (!isNetworkFeature(item)) {
      throw new Error("第 " + (index + 1) + " 个要素须为具有有效 WGS84 坐标的 Point、LineString 或 MultiLineString。");
    }
    return { ...item, id: item.id ?? `pipe-${index + 1}`, properties: item.properties ?? {} };
  });
  return { type: "FeatureCollection", features: validated };
}
