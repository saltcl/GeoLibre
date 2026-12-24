import { isRecord, type NetworkFeature } from "./data";

export type LayerDisplay = {
  mode: "flat" | "volume";
  zMode: "unknown" | "ellipsoid" | "depth-positive" | "depth-negative" | "terrain-relative";
  zField: string;
  zReference: "center" | "top" | "bottom";
  groundHeight: number | null;
  groundField: string;
  diameterField: string;
  diameterUnit: "mm" | "cm" | "m";
  diameterKind: "unknown" | "outside" | "inside" | "display";
  wallMm: number | null;
  displayScale: number;
};

export function readNumber(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function readDisplay(
  value: unknown,
  fields: Set<string>,
  legacy = false,
  standard = false,
): LayerDisplay {
  const options = isRecord(value) ? value : {};
  const text = (key: string) => typeof options[key] === "string" ? options[key] : "";
  const z = options.zMode;
  const kind = options.diameterKind;
  const unit = options.diameterUnit;
  const scale = readNumber(options.displayScale);
  const hasEndpointCover = standard && fields.has("cover_depth_start_m") && fields.has("cover_depth_end_m");
  return {
    mode: options.mode === "volume" || (options.mode === undefined && (legacy || standard)) ? "volume" : "flat",
    zMode: z === "unknown" || z === "ellipsoid" || z === "depth-positive" || z === "depth-negative" || z === "terrain-relative"
      ? z : legacy ? "ellipsoid" : standard ? "terrain-relative" : "unknown",
    zField: typeof options.zField === "string" ? options.zField
      : standard && fields.has("burial_depth_m") ? "burial_depth_m" : "",
    zReference: options.zReference === "center" || options.zReference === "top" || options.zReference === "bottom"
      ? options.zReference : hasEndpointCover ? "top" : "center",
    groundHeight: readNumber(options.groundHeight),
    groundField: text("groundField"),
    diameterField: typeof options.diameterField === "string" ? options.diameterField
    : standard && fields.has("outer_diameter_mm") ? "outer_diameter_mm"
      : standard && fields.has("diameter_mm") ? "diameter_mm"
      : ["diameter_mm", "diameter", "diameter_m"].find((field) => fields.has(field)) ?? "",
    diameterUnit: unit === "mm" || unit === "cm" || unit === "m" ? unit
      : !fields.has("diameter_mm") && !fields.has("diameter") && fields.has("diameter_m") ? "m" : "mm",
    diameterKind: kind === "outside" || kind === "inside" || kind === "display"
      ? kind : legacy || standard ? "outside" : "unknown",
    wallMm: readNumber(options.wallMm),
    displayScale: scale === 5 || scale === 20 || scale === 50 ? scale : 1,
  };
}

export function pipeVolume(
  feature: NetworkFeature,
  path: number[][],
  config: LayerDisplay,
  terrainHeights?: readonly (number | null)[],
) {
  if (config.mode !== "volume" || config.zMode === "unknown" || config.diameterKind === "unknown") return;
  const props = feature.properties;
  const rectangular = props?.shape_type === "rectangular";
  const diameter = readNumber(rectangular ? props?.height_mm : props?.[config.diameterField]);
  if (diameter === null || diameter <= 0) return;
  const wall = config.diameterKind === "inside" ? config.wallMm : 0;
  if (wall === null || wall < 0 || (config.diameterKind === "inside" && wall === 0)) return;
  const radius = diameter * { mm: 0.0005, cm: 0.005, m: 0.5 }[rectangular ? "mm" : config.diameterUnit] + wall / 1000;
  if (!Number.isFinite(radius) || radius <= 0) return;
  const width = readNumber(props?.width_mm);
  if (rectangular && (width === null || width <= 0)) return;
  const ground = config.groundField ? readNumber(props?.[config.groundField]) : config.groundHeight;
  const coverStart = readNumber(props?.cover_depth_start_m);
  const coverEnd = readNumber(props?.cover_depth_end_m);
  const useCover = config.zMode === "terrain-relative" && config.zReference === "top" &&
    coverStart !== null && coverEnd !== null;
  const distances = [0];
  if (useCover) {
    for (let index = 1; index < path.length; index++) {
      const [ax, ay] = path[index - 1];
      const [bx, by] = path[index];
      distances.push(distances[index - 1] + Math.hypot(
        (bx - ax) * Math.cos((ay + by) * Math.PI / 360), by - ay,
      ));
    }
  }
  const positions: [number, number, number][] = [];
  for (const [index, [lon, lat, z]] of path.entries()) {
    const value = useCover ? coverStart + (coverEnd - coverStart) * distances[index] / distances.at(-1)!
      : config.zMode === "terrain-relative"
      ? readNumber(props?.[config.zField])
      : readNumber(config.zField ? props?.[config.zField] : z);
    if (value === null) return;
    let height = value;
    if (config.zMode === "terrain-relative") {
      const terrain = terrainHeights?.[index];
      if (terrain === null || terrain === undefined || value < 0) return;
      height = terrain - value;
    } else if (config.zMode !== "ellipsoid") {
      const depth = config.zMode === "depth-positive" ? value : -value;
      if (ground === null || depth < 0) return;
      height = ground - depth;
    }
    if (config.zReference === "top") height -= radius;
    if (config.zReference === "bottom") height += radius;
    if (!Number.isFinite(height)) return;
    positions.push([lon, lat, height]);
  }
  return { radius, positions, halfWidth: rectangular ? width! / 2000 + wall / 1000 : undefined };
}
