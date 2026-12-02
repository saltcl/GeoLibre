import type { Feature, FeatureCollection, LineString, MultiLineString } from "geojson";

export type Pipe = Feature<LineString | MultiLineString, Record<string, unknown> | null>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function paths(pipe: Pipe): number[][][] {
  return pipe.geometry.type === "LineString"
    ? [pipe.geometry.coordinates]
    : pipe.geometry.coordinates;
}

function validPath(path: unknown): path is number[][] {
  return Array.isArray(path) && path.length >= 2 && path.every((position) =>
    Array.isArray(position) && (position.length === 2 || position.length === 3) &&
    position.every(Number.isFinite) && Math.abs(position[0]) <= 180 && Math.abs(position[1]) <= 90
  ) && path.some(([lon, lat]) => lon !== path[0][0] || lat !== path[0][1]);
}

export function isPipe(value: unknown): value is Pipe {
  if (!isRecord(value) || value.type !== "Feature" || !isRecord(value.geometry)) return false;
  if (value.properties !== null && !isRecord(value.properties)) return false;
  const { type, coordinates } = value.geometry;
  if (type === "LineString") return validPath(coordinates);
  return type === "MultiLineString" && Array.isArray(coordinates) &&
    coordinates.length > 0 && coordinates.every(validPath);
}

export function parsePipes(contents: string): FeatureCollection<Pipe["geometry"], Pipe["properties"]> {
  const value: unknown = JSON.parse(contents.replace(/^\uFEFF/, ""));
  if (!isRecord(value) || value.type !== "FeatureCollection" ||
      !Array.isArray(value.features) || value.features.length === 0) {
    throw new Error("请选择包含管线的 GeoJSON FeatureCollection。");
  }
  if (Object.hasOwn(value, "crs")) {
    throw new Error("文件包含旧版 CRS 声明。请先导出为 WGS84 经度、纬度 GeoJSON。");
  }
  const features = value.features.map((item: unknown, index: number) => {
    if (!isPipe(item)) {
      throw new Error("第 " + (index + 1) + " 个要素须为具有有效 WGS84 坐标的 LineString 或 MultiLineString。");
    }
    return { ...item, id: `pipe-${index + 1}`, properties: item.properties ?? {} };
  });
  return { type: "FeatureCollection", features };
}
