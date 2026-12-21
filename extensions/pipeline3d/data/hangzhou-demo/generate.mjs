import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyProject, DEFAULT_LAYER_STYLE, serializeProject } from "@geolibre/core";

const here = dirname(fileURLToPath(import.meta.url));
const optionIndex = process.argv.indexOf("--source");
if (optionIndex < 0 || !process.argv[optionIndex + 1]) {
  throw new Error('Usage: node --import tsx generate.mjs --source "folder with source GeoJSON files"');
}
const source = resolve(process.argv[optionIndex + 1]);
const networks = [
  { key: "power", label: "电力", utility: "electricity", files: ["hz_电力.geojson", "hz_电力_nodes.geojson"], pipeFile: "hangzhou_electricity_pipes.geojson", nodeFile: "hangzhou_electricity_nodes.geojson", color: "#a855f7" },
  { key: "water", label: "给水", utility: "potable-water", files: ["hz_给水.geojson", "hz_给水_nodes.geojson"], pipeFile: "hangzhou_water_pipes.geojson", nodeFile: "hangzhou_water_nodes.geojson", color: "#1687e8" },
  { key: "heat", label: "热力", utility: "district-heating", files: ["hz_热力.geojson", "hz_热力_nodes.geojson"], pipeFile: "hangzhou_heating_pipes.geojson", nodeFile: "hangzhou_heating_nodes.geojson", color: "#f97316" },
];
const schemaVersion = "1.0";
const earthRadius = 6_371_008.8;

function planarDistance(a, b) {
  const meanLatitude = ((a[1] + b[1]) / 2) * Math.PI / 180;
  return Math.hypot(
    (b[0] - a[0]) * Math.PI / 180 * earthRadius * Math.cos(meanLatitude),
    (b[1] - a[1]) * Math.PI / 180 * earthRadius,
  );
}

function densify(line, intervalMetres = 100) {
  const result = [];
  for (let segment = 1; segment < line.length; segment++) {
    const start = line[segment - 1].slice(0, 2);
    const end = line[segment].slice(0, 2);
    if (!result.length) result.push(start);
    const steps = Math.max(1, Math.ceil(planarDistance(start, end) / intervalMetres));
    for (let step = 1; step <= steps; step++) {
      const ratio = step / steps;
      result.push([
        start[0] + (end[0] - start[0]) * ratio,
        start[1] + (end[1] - start[1]) * ratio,
      ]);
    }
  }
  return result;
}

function normalizeState(value) {
  const state = String(value ?? "").toLowerCase();
  if (state.includes("维修") || state.includes("repair")) return "maintenance";
  if (state.includes("废弃") || state.includes("停用") || state.includes("inactive")) return "inactive";
  return "active";
}

function normalizeNodeType(value) {
  const text = String(value ?? "");
  if (/阀|valve/i.test(text)) return "valve";
  if (/井|工井|manhole|vault/i.test(text)) return "access-chamber";
  if (/泵|pump/i.test(text)) return "pump-station";
  if (/meter|表/.test(text)) return "meter";
  return "junction";
}

function normalizePipe(network, feature, index) {
  if (feature.geometry?.type !== "LineString") {
    throw new Error(network.files[0] + " feature " + (index + 1) + " is not a LineString");
  }
  const sourceProperties = feature.properties ?? {};
  const diameter = Number(sourceProperties.diameter_mm ?? sourceProperties.diameter_m * 1000);
  const burialDepth = Number(sourceProperties.buried_depth_m);
  if (!Number.isFinite(diameter) || diameter <= 0 || !Number.isFinite(burialDepth) || burialDepth <= 0) {
    throw new Error(network.files[0] + " feature " + (index + 1) + " has no valid diameter or positive burial depth");
  }
  const geometry = { type: "LineString", coordinates: densify(feature.geometry.coordinates) };
  const lengthMetres = geometry.coordinates.slice(1).reduce(
    (sum, point, pointIndex) => sum + planarDistance(geometry.coordinates[pointIndex], point),
    0,
  );
  const id = String(sourceProperties.id ?? feature.id ?? network.key + "-pipe-" + (index + 1));
  return {
    type: "Feature",
    id,
    properties: {
      schema_version: schemaVersion,
      feature_kind: "pipe",
      pipe_id: id,
      parent_pipe_id: id,
      network_id: "hangzhou-" + network.key,
      utility_type: network.utility,
      utility_label_zh: network.label,
      material: String(sourceProperties.material ?? "unspecified"),
      outer_diameter_mm: diameter,
      burial_depth_m: burialDepth,
      vertical_reference: "terrain-relative",
      position_reference: "centerline",
      status: normalizeState(sourceProperties.status),
      owner: String(sourceProperties.owner ?? "unspecified"),
      install_year: Number(sourceProperties.year) || null,
      start_node_id: String(sourceProperties.start_node ?? ""),
      end_node_id: String(sourceProperties.end_node ?? ""),
      length_m: Math.round(lengthMetres * 10) / 10,
      source_type_label: String(sourceProperties.pipe_type ?? network.label),
      source_status: String(sourceProperties.status ?? ""),
      ...Object.fromEntries(
        ["pressure_mpa", "voltage_kv", "temp_c", "district"].flatMap((field) =>
          sourceProperties[field] === undefined ? [] : [[field, sourceProperties[field]]],
        ),
      ),
    },
    geometry,
  };
}

function normalizeNode(network, feature, index) {
  if (feature.geometry?.type !== "Point") {
    throw new Error(network.files[1] + " feature " + (index + 1) + " is not a Point");
  }
  const sourceProperties = feature.properties ?? {};
  const id = String(sourceProperties.id ?? feature.id ?? network.key + "-node-" + (index + 1));
  const nodeType = normalizeNodeType(sourceProperties.type);
  const surface = nodeType !== "junction";
  const defaultOwner = {
    power: "供电公司",
    water: "水务集团",
    heat: "能源集团",
  }[network.key];
  const sourceDepth = Number(sourceProperties.buried_depth_m);
  return {
    type: "Feature",
    id,
    properties: {
      schema_version: schemaVersion,
      feature_kind: "node",
      node_id: id,
      network_id: "hangzhou-" + network.key,
      utility_type: network.utility,
      utility_label_zh: network.label,
      node_type: nodeType,
      node_label_zh: String(sourceProperties.type ?? "连接点"),
      node_position: surface ? "surface" : "buried",
      vertical_reference: "terrain-relative",
      position_reference: surface ? "surface" : "buried",
      burial_depth_m: surface ? 0 : Number.isFinite(sourceDepth) && sourceDepth > 0 ? sourceDepth : 1.2,
      owner: String(sourceProperties.owner ?? defaultOwner),
      status: normalizeState(sourceProperties.status),
      district: String(sourceProperties.district ?? "杭州市"),
      source_elevation_m: Number.isFinite(Number(sourceProperties.elevation))
        ? Number(sourceProperties.elevation) : null,
    },
    geometry: { type: "Point", coordinates: feature.geometry.coordinates.slice(0, 2) },
  };
}

function makeLayer(id, name, geojson, color, kind) {
  const pipelineDisplay = {
    mode: kind === "pipe" ? "volume" : "flat",
    zMode: "terrain-relative",
    zField: "burial_depth_m",
    zReference: "center",
    groundHeight: null,
    groundField: "",
    diameterField: "outer_diameter_mm",
    diameterUnit: "mm",
    diameterKind: "outside",
    wallMm: null,
    displayScale: 1,
    color,
  };
  return {
    id,
    name,
    type: "geojson",
    source: { type: "geojson" },
    visible: true,
    opacity: 1,
    style: { ...structuredClone(DEFAULT_LAYER_STYLE), strokeOpacity: 0, fillOpacity: 0 },
    metadata: {
      sourceKind: "geolibre-pipeline3d",
      pipelineSchema: "hz-utility/1.0",
      pipelineDisplay,
    },
    nativeLayerIds: [],
    sourceIds: [],
    geojson,
  };
}

await mkdir(here, { recursive: true });
const project = createEmptyProject("杭州地下管网演示（模拟数据）", {
  mapView: { center: [120.174912, 30.26493], zoom: 11, bearing: 0, pitch: 0 },
});
project.primaryRenderer = "cesium";
project.preferences.map.terrainEnabled = true;
project.plugins = {
  manifestUrls: [],
  activePluginIds: ["geolibre-pipeline3d"],
  mapControlPositions: {},
  settings: {},
};
project.metadata = {
  title: "杭州区域地下管网演示",
  dataDisclaimer: "Synthetic teaching/demo data. This is not an as-built or surveyed utility network.",
  pipelineSchema: "hz-utility/1.0",
};

for (const network of networks) {
  const pipeSource = JSON.parse(await readFile(resolve(source, network.files[0]), "utf8"));
  const nodeSource = JSON.parse(await readFile(resolve(source, network.files[1]), "utf8"));
  const nodes = nodeSource.features.map((feature, index) =>
    normalizeNode(network, feature, index),
  );
  const nodeIds = new Set(nodes.map((feature) => feature.properties.node_id));
  const pipes = pipeSource.features.map((feature, index) => {
    const pipe = normalizePipe(network, feature, index);
    if (!nodeIds.has(pipe.properties.start_node_id) || !nodeIds.has(pipe.properties.end_node_id)) {
      throw new Error(pipe.properties.pipe_id + " has no matching start or end node");
    }
    return pipe;
  });
  const pipesCollection = {
    type: "FeatureCollection",
    pipeline_schema: "hz-utility/1.0",
    synthetic: true,
    features: pipes,
  };
  const nodesCollection = {
    type: "FeatureCollection",
    pipeline_schema: "hz-utility/1.0",
    synthetic: true,
    features: nodes,
  };
  await writeFile(resolve(here, network.pipeFile), JSON.stringify(pipesCollection));
  await writeFile(resolve(here, network.nodeFile), JSON.stringify(nodesCollection));
  project.layers.push(
    makeLayer("hangzhou-" + network.key + "-pipes", network.label + "管线", pipesCollection, network.color, "pipe"),
    makeLayer("hangzhou-" + network.key + "-nodes", network.label + "管点", nodesCollection, network.color, "node"),
  );
  const lineVertices = pipes.reduce((sum, pipe) => sum + pipe.geometry.coordinates.length, 0);
  console.log(
    network.label + "管线 " + pipes.length + " 条，管点 " + nodes.length +
    " 个，密化线顶点 " + lineVertices + " 个，起终点匹配通过",
  );
}

await writeFile(resolve(here, "hangzhou-underground-utilities.geolibre.json"), serializeProject(project));
console.log("已生成 WGS84 模拟数据和可直接打开的 Cesium 工程。");
