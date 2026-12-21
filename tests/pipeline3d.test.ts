import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { parseProject } from "@geolibre/core";
import { isNetworkFeature, isStandardNetwork } from "../extensions/pipeline3d/data";
import { pipeVolume, readDisplay } from "../extensions/pipeline3d/display";
import { nodePlacement } from "../extensions/pipeline3d/node-placement";

const demoPath = join(import.meta.dirname, "../extensions/pipeline3d/data/hangzhou-demo");
const yuhangPath = join(import.meta.dirname, "../extensions/pipeline3d/data/yuhang-demo");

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
