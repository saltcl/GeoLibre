import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { parseProject } from "@geolibre/core";
import { isNetworkFeature } from "../extensions/pipeline3d/data";
import { pipeVolume, readDisplay } from "../extensions/pipeline3d/display";

const demoPath = join(import.meta.dirname, "../extensions/pipeline3d/data/hangzhou-demo");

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
