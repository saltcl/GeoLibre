import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEmptyProject, serializeProject } from "@geolibre/core";

const source = process.argv[2];
if (!source) throw new Error("Pass the original Yuhang demo directory as the first argument.");
const output = import.meta.dirname;
const original = JSON.parse(await readFile(join(source, "data/pipeline_point.geojson"), "utf8"));
const xs = [...new Set(original.features.map((f) => f.properties.x))].sort((a, b) => a - b);
const ys = [...new Set(original.features.map((f) => f.properties.y))].sort((a, b) => a - b);
const center = original.features.find((f) => f.properties.x === xs[20] && f.properties.y === ys[20]);
const [lon, lat] = center.geometry.coordinates;
const lonMetres = 111320 * Math.cos(lat * Math.PI / 180);
const xy = (x, y) => [Number((lon + x / lonMetres).toFixed(8)), Number((lat + y / 110852).toFixed(8))];
const metres = (values) => values.map((i) => (i - 20) * 25);
const westEast = metres([4, 8, 14, 22, 30, 36]);
const southNorth = metres([5, 10, 18, 26, 34]);
const roads = [
  ...metres([10, 18, 26]).map((y) => westEast.map((x) => [x, y])),
  ...metres([8, 14, 22, 30]).map((x) => southNorth.map((y) => [x, y])),
];
const networks = [
  { type: "water", name: "给水", color: "#1976D2", offset: 3, cover: 1.25, trunk: 400, branch: 200, material: "球墨铸铁", routes: roads },
  { type: "sewer", name: "排水", color: "#8D6E63", offset: 0, cover: 3.7, trunk: 800, branch: 450, material: "钢筋混凝土", routes: roads.slice(0, 6) },
  { type: "gas", name: "燃气", color: "#FBC02D", offset: -4.5, cover: 1, trunk: 200, branch: 110, material: "聚乙烯", routes: [roads[0], roads[2], roads[4], roads[5]] },
  { type: "power", name: "电力", color: "#E53935", offset: -2, cover: 1.6, trunk: 450, branch: 225, material: "电缆保护管", routes: [roads[0], roads[1], roads[3], roads[4], roads[5], roads[6]] },
  { type: "telecom", name: "通信", color: "#FB8C00", offset: 5.5, cover: 0.8, trunk: 250, branch: 110, material: "多孔通信管", routes: [roads[0], roads[1], roads[2], roads[4], roads[5]] },
  { type: "heating", name: "热力", color: "#8E24AA", offset: 0.5, cover: 2.3, trunk: 600, branch: 400, material: "预制保温钢管", routes: [roads[1], roads[5]] },
  { type: "industrial", name: "工业", color: "#607D8B", offset: -3, cover: 2.2, trunk: 300, branch: 150, material: "碳钢", routes: [roads[2].slice(2), roads[6].slice(2)] },
  { type: "gallery", name: "综合管廊", color: "#455A64", offset: 0, cover: 5.2, trunk: 2200, branch: 1800, material: "钢筋混凝土", routes: [roads[1].slice(1, 5)] },
];
const metadata = { simulated: true, region: "杭州余杭", pipeline_schema: "hz-utility/1.0" };
const project = createEmptyProject("杭州余杭地下管网演示（模拟）", {
  mapView: { center: [lon, lat], zoom: 16.2, bearing: -22, pitch: 48 },
});
project.primaryRenderer = "cesium";
project.preferences.map.terrainEnabled = true;
project.plugins = {
  manifestUrls: [], activePluginIds: ["geolibre-pipeline3d"], mapControlPositions: {},
  settings: { "geolibre-pipeline3d": { underground: true, transparency: 70 } },
};
project.metadata = metadata;
const collection = (features) => ({
  type: "FeatureCollection", pipeline_schema: "hz-utility/1.0", synthetic: true, features,
});
const feature = (id, geometry, properties) => ({ type: "Feature", id, geometry, properties });

const pipes = [];
const points = [];
const groups = [];
for (const network of networks) {
  const nodes = new Map();
  const links = [];
  const common = {
    schema_version: "1.0", network_id: "yuhang-" + network.type,
    utility_type: network.type, utility_label_zh: network.name, vertical_reference: "terrain-relative",
    status: "active", owner: "演示管网", color: network.color, data_status: "SIMULATED",
  };
  const coverAt = ([x, y]) => +(network.cover + (x + y) * 0.00035).toFixed(3);
  const getNode = (base) => {
    const key = base.join(",");
    if (nodes.has(key)) return nodes.get(key);
    const id = network.type + "-N" + String(nodes.size + 1).padStart(3, "0");
    const location = base.map((value) => value + network.offset);
    const node = { id, location, base, degree: 0, minDepth: Infinity };
    nodes.set(key, node);
    return node;
  };
  for (const [routeIndex, route] of network.routes.entries()) {
    for (let index = 1; index < route.length; index++) {
      const start = getNode(route[index - 1]);
      const end = getNode(route[index]);
      const id = network.type + "-L" + String(links.length + 1).padStart(3, "0");
      const size = routeIndex === 0 ? network.trunk : network.branch;
      const gallery = network.type === "gallery";
      const coverStart = coverAt(start.base);
      const coverEnd = coverAt(end.base);
      const halfHeight = (gallery ? 1900 : size) / 2000;
      start.minDepth = Math.min(start.minDepth, coverStart + halfHeight);
      end.minDepth = Math.min(end.minDepth, coverEnd + halfHeight);
      start.degree++;
      end.degree++;
      const length = Math.hypot(end.location[0] - start.location[0], end.location[1] - start.location[1]);
      const intervals = Math.ceil(length / 18);
      const coordinates = Array.from({ length: intervals + 1 }, (_, step) =>
        xy(...start.location.map((value, axis) => value + (end.location[axis] - value) * step / intervals)),
      );
      links.push(feature(id, { type: "LineString", coordinates }, {
        ...common, feature_kind: "pipe", pipe_id: id, parent_pipe_id: id,
        start_node_id: start.id, end_node_id: end.id, material: network.material,
        install_year: routeIndex === 0 ? 2013 : 2017 + routeIndex % 5,
        route_role: routeIndex === 0 ? "trunk" : "branch", length_m: length,
        outer_diameter_mm: size, burial_depth_m: (coverStart + coverEnd) / 2,
        position_reference: "crown", cover_depth_start_m: coverStart, cover_depth_end_m: coverEnd,
        shape_type: gallery ? "rectangular" : "circular",
        ...(gallery ? { width_mm: 2200, height_mm: 1900 } : {}),
      }));
    }
  }
  const nodeFeatures = [...nodes.values()].map((node) => {
    const at = (x, y) => node.base[0] === x && node.base[1] === y;
    const modelKey = network.type === "water" && at(-150, -50) ? "hydrant"
      : network.type === "water" && at(50, -50) ? "valve"
      : network.type === "sewer" && at(50, -50) ? "manhole" : undefined;
    const chamber = network.type === "sewer" && node.degree >= 3;
    const surface = modelKey === "hydrant";
    const nodeType = modelKey ?? (chamber ? "manhole" : node.degree >= 3 ? "junction" : "connection");
    return feature(node.id, { type: "Point", coordinates: xy(...node.location) }, {
      ...common, feature_kind: "node", node_id: node.id, node_type: nodeType,
      node_symbol: chamber ? "cylinder" : node.degree >= 3 ? "box" : "sphere",
      position_reference: surface ? "surface" : "buried",
      burial_depth_m: surface ? 0 : +node.minDepth.toFixed(3),
      node_diameter_m: chamber ? 0.85 : 0.32, node_height_m: chamber ? 1.4 : 0.32,
      ...(modelKey ? { model_key: modelKey, anchor_offset_m: modelKey === "manhole" ? -0.3 : 0 } : {}),
    });
  });
  pipes.push(...links);
  points.push(...nodeFeatures);
  groups.push({ id: network.type, name: network.name, visible: true, opacity: 1, collapsed: true });
  for (const [kind, features] of [["pipe", links], ["node", nodeFeatures]]) {
    project.layers.push({
      id: network.type + "-" + kind, groupId: network.type,
      name: network.name + (kind === "pipe" ? "管线" : "管点"),
      type: "geojson", source: { type: "geojson" }, visible: true, opacity: 1,
      style: { strokeOpacity: 0, fillOpacity: 0, simpleStyleEnabled: false },
      metadata: { sourceKind: "geolibre-pipeline3d" }, geojson: collection(features),
    });
  }
}
project.layerGroups = groups;
project.bookmarks = [
  { id: "overview", name: "管网全览", lng: lon, lat, zoom: 16.2, pitch: 48, bearing: -22, createdAt: 0 },
  { id: "utilities", name: "主干交会与阀门井", lng: xy(50, -50)[0], lat: xy(50, -50)[1], zoom: 19, pitch: 63, bearing: 25, createdAt: 0 },
  { id: "hydrant", name: "地面消防栓与地下管线", lng: xy(-147, -47)[0], lat: xy(-147, -47)[1], zoom: 19.5, pitch: 58, bearing: 45, createdAt: 0 },
];

await mkdir(join(output, "models"), { recursive: true });
for (const name of ["valve", "hydrant", "manhole"]) {
  const bytes = await readFile(join(source, "models", name, name + ".glb"));
  const oldJsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + oldJsonLength));
  const scene = gltf.scenes[gltf.scene ?? 0];
  // Convert the source meshes' +Z vertical axis to glTF +Y.
  scene.nodes = [gltf.nodes.push({ children: scene.nodes, rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] }) - 1];
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(padded);
  const header = Buffer.from(bytes.subarray(0, 20));
  const binary = bytes.subarray(20 + oldJsonLength);
  header.writeUInt32LE(20 + padded.length + binary.length, 8);
  header.writeUInt32LE(padded.length, 12);
  await writeFile(join(output, "models", name + ".glb"), Buffer.concat([header, padded, binary]));
}
await writeFile(join(output, "yuhang-pipes.geojson"), JSON.stringify(collection(pipes)) + "\n");
await writeFile(join(output, "yuhang-nodes.geojson"), JSON.stringify(collection(points)) + "\n");
await writeFile(join(output, "yuhang-underground.geolibre.json"), serializeProject(project));
console.log(pipes.length, "pipes,", points.length, "nodes,", points.filter((point) => point.properties.model_key).length, "featured models");
