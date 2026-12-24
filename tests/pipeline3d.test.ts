import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import type { Cartographic } from "@cesium/core";
import * as Cesium from "@cesium/engine";
import { parseProject, redactProjectCredentials, serializeProject } from "@geolibre/core";
import { build } from "esbuild";
import type { mountPipes, PipelineSelection } from "../extensions/pipeline3d/cesium";
import { pipeClearance, type PipePosition } from "../extensions/pipeline3d/clearance";
import { isNetworkFeature, isStandardNetwork, parseNetwork } from "../extensions/pipeline3d/data";
import { pipeVolume, readDisplay } from "../extensions/pipeline3d/display";
import { groundControls, readGroundView } from "../extensions/pipeline3d/ground";
import { nodePlacement } from "../extensions/pipeline3d/node-placement";
import { crossSection, longitudinalSection } from "../extensions/pipeline3d/sections";

const demoPath = join(import.meta.dirname, "../extensions/pipeline3d/data/hangzhou-demo");
const yuhangPath = join(import.meta.dirname, "../extensions/pipeline3d/data/yuhang-demo");

const metersToDegrees = 180 / (Math.PI * 6_378_137);
function comparisonPipe(id: string, coordinates: PipePosition[], radius: number, halfWidth?: number) {
  const positions = coordinates.map(([x, y, z]): PipePosition => [x * metersToDegrees, y * metersToDegrees, z]);
  const [feature] = parseNetwork(JSON.stringify({ type: "FeatureCollection", features: [{
    type: "Feature", properties: { pipe_id: id }, geometry: { type: "LineString", coordinates: positions },
  }] })).features;
  return { layerId: "network", feature, positions, radius, halfWidth };
}

test("pipe clearance separates plan overlap from vertical clearance and 3D contact", () => {
  const a = comparisonPipe("A", [[-10, 0, -2], [10, 0, -2]], 0.3);
  const b = comparisonPipe("B", [[0, -10, -3.2], [0, 10, -3.2]], 0.2);
  const clear = pipeClearance(Cesium, [a], [b]);
  assert.ok(Math.abs(clear.horizontal.gap + 0.5) < 1e-6);
  assert.ok(Math.abs(clear.vertical!.gap - 0.7) < 1e-6);
  assert.ok(Math.abs(clear.spatial.gap - 0.7) < 1e-6);
  assert.equal(clear.collision, "clear");
  assert.ok(Math.abs(clear.vertical!.a[0]) < 1e-8);
  assert.ok(Math.abs(clear.vertical!.b[1]) < 1e-8);

  const crossing = comparisonPipe("B", [[0, -10, -2.35], [0, 10, -2.35]], 0.2);
  const contact = pipeClearance(Cesium, [a], [crossing]);
  assert.ok(Math.abs(contact.spatial.gap + 0.15) < 1e-6);
  assert.equal(contact.collision, "contact");
});

test("pipe clearance handles parallel routes, sloped overlaps and rectangular bounds", () => {
  const a = comparisonPipe("A", [[0, 0, -2], [40, 0, -2]], 0.3);
  const parallel = comparisonPipe("B", [[0, 4, -2], [40, 4, -2]], 0.2);
  const planar = pipeClearance(Cesium, [a], [parallel]);
  assert.ok(Math.abs(planar.horizontal.gap - 3.4732) < 0.001);
  assert.equal(planar.vertical, undefined);

  const overlap = comparisonPipe("B", [[30, 0, -1], [10, 0, -3]], 0.2);
  const sloped = pipeClearance(Cesium, [a], [overlap]);
  assert.ok(Math.abs(sloped.vertical!.gap + 0.5) < 1e-6);
  assert.ok(Math.abs(sloped.vertical!.a[0] / metersToDegrees - 20) < 0.001);

  const gallery = comparisonPipe("A", [[0, 0, 0], [40, 0, 0]], 0.3, 1);
  const elevated = comparisonPipe("B", [[15, -3, 0.8], [15, 3, 0.8]], 0.2);
  const uncertain = pipeClearance(Cesium, [gallery], [elevated]);
  assert.equal(uncertain.collision, "possible");
  assert.ok(Math.abs(uncertain.horizontal.gap + 1.2) < 1e-6);
  assert.ok(Math.abs(uncertain.vertical!.gap - 0.3) < 1e-6);
});

test("cross sections deduplicate vertex hits and interpolate the unscaled pipe dimensions", () => {
  const [feature] = parseNetwork(JSON.stringify({ type: "FeatureCollection", features: [{
    type: "Feature", properties: { pipe_id: "water-1" }, geometry: {
      type: "LineString", coordinates: [[0, -0.001, -4], [0, 0, -3], [0, 0.001, -2]],
    },
  }] })).features;
  const pipe = { layerId: "water", feature, radius: 0.2, halfWidth: 0.35,
    positions: [[0, -0.001, -4], [0, 0, -3], [0, 0.001, -2]] as [number, number, number][] };
  const result = crossSection(Cesium, [-0.001, 0], [0.001, 0], [pipe]);
  assert.equal(result.rows.length, 1);
  assert.ok(Math.abs(result.rows[0].station - result.length / 2) < 0.001);
  assert.deepEqual({ ...result.rows[0], station: 0 }, {
    label: "water-1", station: 0, center: -3, top: -2.8, bottom: -3.2, size: "0.700 × 0.400",
  });
  assert.equal(crossSection(Cesium, [0, -0.0005], [0, 0.0005], [pipe]).overlaps, 1);
  assert.throws(() => crossSection(Cesium, [0, 0], [180, 0], [pipe]), /5000/);
  assert.throws(() => crossSection(Cesium, [0, 0], [0, 0], [pipe]), /5000/);

  const profile = longitudinalSection(Cesium, pipe);
  assert.deepEqual(profile.rows.map((row) => row.center), [-4, -3, -2]);
  assert.equal(profile.rows[0].station, 0);
  assert.ok(Math.abs(profile.rows[1].station - profile.length / 2) < 0.001);
});

test("saved pipeline layers and view settings survive project serialization and credential stripping", async () => {
  const project = parseProject(await readFile(join(yuhangPath, "yuhang-underground.geolibre.json"), "utf8"));
  const id = "geolibre-pipeline3d";
  const layer = project.layers[0];
  const settings = { underground: false, transparency: 37, selectedLayerId: layer.id };
  project.plugins!.settings[id] = { ...settings, token: "discard-me" };
  layer.metadata.externalNativeLayer = true;
  layer.metadata.pipelineDisplay = { mode: "volume", zMode: "terrain-relative" };
  layer.visible = false;
  layer.opacity = 0.6;
  const restored = parseProject(serializeProject(redactProjectCredentials(project).project));
  assert.ok(restored.plugins?.activePluginIds.includes(id));
  assert.deepEqual(restored.plugins?.settings[id], settings);
  assert.equal(restored.primaryRenderer, "cesium");
  assert.equal(restored.preferences.map.terrainEnabled, true);
  assert.equal(restored.layers[0].visible, false);
  assert.equal(restored.layers[0].opacity, 0.6);
  assert.deepEqual(restored.layers[0].metadata.pipelineDisplay, layer.metadata.pipelineDisplay);
  assert.deepEqual(restored.layers.map((entry) => entry.geojson), project.layers.map((entry) => entry.geojson));
});

test("local network import accepts the versioned CRS84 used in the original Yuhang files", () => {
  const collection = {
    type: "FeatureCollection",
    crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } },
    features: [{
      type: "Feature",
      id: "water-01",
      properties: null,
      geometry: { type: "Point", coordinates: [120.02, 30.28] },
    }],
  };
  assert.equal(parseNetwork(JSON.stringify(collection)).features[0].id, "water-01");
  collection.crs.properties.name = "EPSG:3857";
  assert.throws(() => parseNetwork(JSON.stringify(collection)), /WGS84/);
});

test("the Hangzhou project carries terrain-relative pipe and node layers", async () => {
  const schema = JSON.parse(await readFile(join(demoPath, "schema.json"), "utf8"));
  const validateFeatureCollection = new Ajv2020({ strict: false }).compile(schema);
  const project = parseProject(
    await readFile(join(demoPath, "hangzhou-underground-utilities.geolibre.json"), "utf8"),
  );
  assert.equal(project.primaryRenderer, "cesium");
  assert.equal(project.preferences.map.terrainEnabled, true);
  assert.deepEqual(project.mapView.center, [120.174912, 30.26493]);
  assert.equal(project.plugins?.activePluginIds.includes("geolibre-pipeline3d"), true);
  assert.equal(project.layers.length, 6);

  const pipes = project.layers.filter((layer) =>
    layer.geojson?.features[0]?.properties?.feature_kind === "pipe",
  );
  const nodes = project.layers.filter((layer) =>
    layer.geojson?.features[0]?.properties?.feature_kind === "node",
  );
  assert.equal(pipes.length, 3);
  assert.equal(nodes.length, 3);

  for (const layer of pipes) {
    const features = layer.geojson!.features;
    const nodeLayerId = layer.id.replace(/-pipes$/, "-nodes");
    const nodeIds = new Set(
      nodes.find((item) => item.id === nodeLayerId)!.geojson!.features
        .map((feature) => feature.properties?.node_id),
    );
    for (const feature of features) {
      assert.equal(isNetworkFeature(feature), true);
      assert.ok(feature.geometry?.type === "LineString");
      assert.ok(feature.geometry.coordinates.every((position) => position.length === 2));
      assert.equal(feature.properties?.vertical_reference, "terrain-relative");
      assert.ok(nodeIds.has(feature.properties?.start_node_id));
      assert.ok(nodeIds.has(feature.properties?.end_node_id));
    }
    const display = layer.metadata.pipelineDisplay as Record<string, unknown>;
    assert.equal(display.mode, "volume");
    assert.equal(display.zMode, "terrain-relative");
    assert.equal(validateFeatureCollection(layer.geojson), true);
  }
  for (const layer of nodes) {
    assert.equal(validateFeatureCollection(layer.geojson), true);
  }
});

test("the canonical fields automatically build a tube beneath sampled terrain", () => {
  const fields = new Set([
    "schema_version",
    "vertical_reference",
    "burial_depth_m",
    "outer_diameter_mm",
  ]);
  const display = readDisplay(undefined, fields, false, true);
  assert.equal(display.mode, "volume");
  assert.equal(display.zMode, "terrain-relative");
  assert.equal(display.zField, "burial_depth_m");
  assert.equal(display.diameterField, "outer_diameter_mm");

  const feature = {
    type: "Feature" as const,
    properties: {
      schema_version: "1.0",
      vertical_reference: "terrain-relative",
      burial_depth_m: 2.4,
      outer_diameter_mm: 300,
    },
    geometry: {
      type: "LineString" as const,
      coordinates: [[120.17, 30.26], [120.171, 30.261]],
    },
  };
  const volume = pipeVolume(feature, feature.geometry.coordinates, display, [18.2, 20.5]);
  assert.ok(volume);
  assert.equal(volume.radius, 0.15);
  assert.ok(Math.abs(volume.positions[0][2] - 15.8) < 1e-9);
  assert.ok(Math.abs(volume.positions[1][2] - 18.1) < 1e-9);
  assert.equal(pipeVolume(feature, feature.geometry.coordinates, display, [null, 20.5]), undefined);
});

test("pipeline ground controls leave the host's terrain depth testing intact", () => {
  assert.deepEqual(readGroundView(undefined), { underground: true, transparency: 50 });
  assert.deepEqual(readGroundView({ underground: false, transparency: 0 }), { underground: false, transparency: 0 });
  const translucency = new Cesium.GlobeTranslucency();
  const globe = { depthTestAgainstTerrain: false, translucency };
  const camera = { enableCollisionDetection: true };
  const controls = groundControls({
    Cesium,
    scene: { globe, screenSpaceCameraController: camera },
    viewer: { isDestroyed: () => false },
    requestRender: () => {},
  } as unknown as Parameters<typeof groundControls>[0]);
  controls.set(false, 0);
  assert.equal(globe.depthTestAgainstTerrain, false);
  controls.set(true, 0.65);
  assert.equal(globe.depthTestAgainstTerrain, false);
  assert.equal(camera.enableCollisionDetection, false);
  assert.equal(translucency.enabled, true);
  assert.ok(Math.abs(translucency.frontFaceAlpha - 0.35) < 1e-9);
  controls.set(false, 0);
  assert.equal(camera.enableCollisionDetection, true);
  assert.equal(translucency.enabled, false);
  assert.equal(translucency.frontFaceAlpha, 1);

  globe.depthTestAgainstTerrain = true;
  controls.set(true, 0.65);
  controls.restore();
  assert.equal(globe.depthTestAgainstTerrain, true);
  assert.equal(camera.enableCollisionDetection, true);
  assert.equal(translucency.enabled, false);
});

test("pipe rendering preserves projected data until terrain is available, then respects underground visibility", async () => {
  const bundle = await build({
    entryPoints: [join(import.meta.dirname, "../extensions/pipeline3d/cesium.ts")],
    format: "esm",
    bundle: true,
    write: false,
    loader: { ".glb": "base64" },
  });
  const { mountPipes: mount } = await import(
    "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  ) as { mountPipes: typeof mountPipes };
  const dataSources = new Cesium.DataSourceCollection();
  const input: { click?: (event: { position: object }) => void } = {};
  const clickMap = () => input.click?.({ position: {} });
  let hits: { id: Cesium.Entity }[] = [];
  let hostToolActive = false;
  const selections: PipelineSelection[][] = [];
  const scene = {
    mode: Cesium.SceneMode.SCENE3D,
    morphComplete: new Cesium.Event(),
    terrainProvider: { availability: undefined as object | undefined },
    drillPick: () => hits,
  };
  const renderer = mount({
    Cesium: {
      ...Cesium,
      ScreenSpaceEventHandler: class {
        setInputAction(action: typeof input.click) { input.click = action; }
        destroy() { input.click = undefined; }
      },
      sampleTerrainMostDetailed: async (_provider: unknown, points: Cartographic[]) => {
        for (const point of points) point.height = 20;
        return points;
      },
    },
    scene,
    viewer: { dataSources, isDestroyed: () => false },
    requestRender: () => {},
  } as unknown as Parameters<typeof mount>[0], (selection) => selections.push(selection), () => !hostToolActive);
  const features: Parameters<typeof renderer.add>[1] = [
    {
      type: "Feature",
      geometry: { type: "LineString", coordinates: [[120.1, 30.2], [120.101, 30.2]] },
      properties: { outer_diameter_mm: 300, burial_depth_m: 2 },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [120.1, 30.2] },
      properties: { model_key: "hydrant" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [120.101, 30.2] },
      properties: { position_reference: "buried", burial_depth_m: 2 },
    },
  ];
  const display = readDisplay(undefined, new Set(["outer_diameter_mm", "burial_depth_m"]), false, true);
  try {
    assert.equal((await renderer.add("demo", features, display)).terrainMissing, true);
    const entities = dataSources.get(0).entities;
    const projectedPipe = entities.values.find((entity) => entity.polyline)!;
    assert.equal(projectedPipe.show, true);
    assert.ok(projectedPipe.polyline?.material instanceof Cesium.PolylineDashMaterialProperty);
    const hydrant = entities.values.find((entity) => entity.model)!;
    assert.equal(hydrant.show, true);
    const uri = hydrant.model?.uri?.getValue(Cesium.JulianDate.now()) as string;
    const model = await new Cesium.Resource({ url: uri }).fetchArrayBuffer();
    assert.equal(Buffer.from(model!).subarray(0, 4).toString(), "glTF");
    assert.equal(input.click, undefined);
    renderer.setPicking(true);
    hits = [{ id: projectedPipe }, { id: projectedPipe }, { id: hydrant }];
    hostToolActive = true;
    clickMap();
    assert.equal(selections.length, 0);
    hostToolActive = false;
    clickMap();
    assert.deepEqual(selections[0]?.map(({ layerId, feature }) => [layerId, feature.geometry.type]),
      [["demo", "LineString"], ["demo", "Point"]]);
    renderer.setPicking(false);
    assert.equal(input.click, undefined);

    scene.terrainProvider.availability = {};
    assert.equal((await renderer.add("demo", features, display)).volumes, 1);
    const tube = entities.values.find((entity) => entity.polylineVolume)!;
    const buriedPoint = entities.values.filter((entity) => entity.point).at(-1)!;
    assert.equal(entities.values.find((entity) => entity.polyline)?.show, false);
    assert.equal(tube.show, false);
    assert.equal(buriedPoint.show, false);
    renderer.setUndergroundVisible(true);
    assert.equal(tube.show, true);
    assert.equal(buriedPoint.show, true);
    renderer.setUndergroundVisible(false);
    assert.equal(tube.show, false);
    assert.equal(buriedPoint.show, false);
    assert.equal(entities.values.find((entity) => entity.model)?.show, true);
    scene.mode = Cesium.SceneMode.SCENE2D;
    scene.morphComplete.raiseEvent();
    assert.equal(entities.values.find((entity) => entity.polyline)?.show, true);
    assert.equal(entities.values.find((entity) => entity.model)?.show, false);
  } finally {
    renderer.dispose();
    dataSources.destroy();
  }
});

test("raw Yuhang routes automatically use endpoint crown depths and rectangular gallery size", () => {
  const properties = {
    pipeline_type: "water",
    diameter_mm: 150,
    cover_depth_start_m: 1.2,
    cover_depth_end_m: 1.6,
    shape_type: "circular",
  };
  const feature = {
    type: "Feature" as const,
    properties,
    geometry: {
      type: "LineString" as const,
      coordinates: [[120.1, 30.2], [120.101, 30.2]],
    },
  };
  assert.equal(isStandardNetwork([feature]), true);
  const display = readDisplay(undefined, new Set(Object.keys(properties)), false, true);
  assert.equal(display.zMode, "terrain-relative");
  assert.equal(display.zReference, "top");
  assert.equal(display.diameterField, "diameter_mm");
  const result = pipeVolume(feature, feature.geometry.coordinates, display, [8, 8.2]);
  assert.ok(result);
  assert.ok(Math.abs(result.positions[0][2] - (8 - 1.2 - 0.075)) < 1e-9);
  assert.ok(Math.abs(result.positions[1][2] - (8.2 - 1.6 - 0.075)) < 1e-9);

  const gallery = {
    ...feature,
    properties: {
      ...properties,
      shape_type: "rectangular",
      width_mm: 2200,
      height_mm: 1800,
    },
  };
  const galleryResult = pipeVolume(gallery, gallery.geometry.coordinates, display, [8, 8.2]);
  assert.equal(galleryResult?.radius, 0.9);
  assert.equal(galleryResult?.halfWidth, 1.1);
});

test("original Yuhang point model mappings produce three real GLB model types", () => {
  const nodes = [
    nodePlacement({ model_type: "valve_glb", point_type: "valve", depth_m: 2 }),
    nodePlacement({ model_type: "hydrant_glb", point_type: "hydrant" }),
    nodePlacement({ model_type: "manhole_simple", point_type: "manhole", depth_m: 2 }),
    nodePlacement({ model_type: "inlet_simple", point_type: "storm_inlet" }),
  ];
  assert.deepEqual(nodes.map((node) => node.modelKey), ["valve", "hydrant", "", ""]);
  assert.deepEqual(nodes.map((node) => node.hasSymbol), [true, true, true, true]);
  assert.equal(nodes[0].surface, false);
  assert.equal(nodes[1].surface, true);
  assert.equal(nodes[2].anchor, 1.5);
  assert.equal(nodes[3].surface, true);
});

test("the Yuhang demo preserves connected topology, geometry classes, and GLB models", async () => {
  const project = parseProject(
    await readFile(join(yuhangPath, "yuhang-underground.geolibre.json"), "utf8"),
  );
  assert.equal(project.name, "杭州余杭地下管网演示（模拟）");
  assert.equal(project.primaryRenderer, "cesium");
  assert.equal(project.preferences.map.terrainEnabled, true);
  assert.equal(project.layers.length, 16);
  assert.equal(project.layerGroups?.length, 8);
  assert.equal(project.bookmarks?.length, 3);
  assert.deepEqual(project.plugins?.settings["geolibre-pipeline3d"], {
    underground: true,
    transparency: 70,
  });

  const featureCounts = new Map<string, number>();
  for (const layer of project.layers) {
    const features = layer.geojson!.features;
    featureCounts.set(layer.name, features.length);
    assert.equal(features.every((feature) => feature.properties?.data_status === "SIMULATED"), true);
    assert.equal(features.every((feature) => feature.properties?.vertical_reference === "terrain-relative"), true);
  }
  assert.ok(featureCounts.get("综合管廊管线")! > 0);

  for (const network of ["water", "sewer", "gas", "power", "telecom", "heating", "industrial", "gallery"]) {
    const pipeLayer = project.layers.find((layer) => layer.id === network + "-pipe")!;
    const nodeLayer = project.layers.find((layer) => layer.id === network + "-node")!;
    assert.ok(pipeLayer, network + " pipe layer");
    assert.ok(nodeLayer, network + " node layer");
    const ids = new Set(nodeLayer.geojson!.features.map((feature) => feature.properties?.node_id));
    for (const feature of pipeLayer.geojson!.features) {
      assert.ok(ids.has(feature.properties?.start_node_id));
      assert.ok(ids.has(feature.properties?.end_node_id));
      assert.equal(feature.geometry?.type, "LineString");
      assert.ok(feature.geometry.coordinates.length >= 4);
      assert.ok(feature.properties!.burial_depth_m > 0);
    }
  }

  for (const name of ["valve.glb", "hydrant.glb", "manhole.glb"]) {
    const bytes = await readFile(join(yuhangPath, "models", name));
    assert.equal(bytes.subarray(0, 4).toString(), "glTF");
    assert.ok(bytes.length > 1024);
  }
});
