import assert from "node:assert/strict";
import { it } from "node:test";
import { Cartesian3, Cartographic, Matrix4, Rectangle, Visibility } from "@cesium/core";
import * as Cesium from "@cesium/engine";

interface Tile {
  level: number;
  rectangle: Rectangle;
  renderable: boolean;
  _distance: number;
}

interface TestTileProvider {
  tilingScheme: Cesium.WebMercatorTilingScheme;
  initialize(): void;
  beginUpdate(): void;
  endUpdate(): void;
  getLevelMaximumGeometricError(level: number): number;
  computeTileVisibility(tile: Tile): Visibility;
  canRefine(tile: Tile): boolean;
  showTileThisFrame(tile: Tile): void;
}

interface TestFrameState {
  passes: { render: boolean };
  frameNumber: number;
  mode: Cesium.SceneMode;
  camera: {
    positionWC: Cartesian3;
    positionCartographic: Cartographic;
    transform: Matrix4;
    frustum: { sseDenominator: number };
  };
  fog: { enabled: boolean };
  context: { drawingBufferHeight: number };
  pixelRatio: number;
}

// Cesium exports the JS constructor but omits this private class from its declarations.
const { QuadtreePrimitive } = Cesium as unknown as {
  QuadtreePrimitive: new (options: { tileProvider: TestTileProvider }) => {
    beginFrame(frame: TestFrameState): void;
    render(frame: TestFrameState): void;
    _levelZeroTiles: Tile[];
  };
};

it("keeps rendering when the camera intersects terrain and requests more than 30 levels", () => {
  const longitude = 119.99;
  const latitude = 30.27;
  const position = Cartographic.fromDegrees(longitude, latitude, 8);
  const renderedLevels: number[] = [];
  const tileProvider: TestTileProvider = {
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    initialize() {},
    beginUpdate() {},
    endUpdate() {},
    getLevelMaximumGeometricError: (level) => 100_000 / 2 ** level,
    computeTileVisibility(tile) {
      if (!Rectangle.contains(tile.rectangle, position)) return Visibility.NONE;
      tile._distance = 0;
      tile.renderable = true;
      return Visibility.PARTIAL;
    },
    canRefine: () => true,
    showTileThisFrame: (tile) => renderedLevels.push(tile.level),
  };
  const quadtree = new QuadtreePrimitive({ tileProvider });
  const frame: TestFrameState = {
    passes: { render: true },
    frameNumber: 1,
    mode: Cesium.SceneMode.SCENE3D,
    camera: {
      positionWC: Cartesian3.fromDegrees(longitude, latitude, 8),
      positionCartographic: position,
      transform: Matrix4.IDENTITY,
      frustum: { sseDenominator: 1 },
    },
    fog: { enabled: false },
    context: { drawingBufferHeight: 900 },
    pixelRatio: 1,
  };

  quadtree.beginFrame(frame);
  quadtree.render(frame);
  quadtree._levelZeroTiles[0].renderable = true;
  for (const frameNumber of [2, 3]) {
    frame.frameNumber = frameNumber;
    quadtree.beginFrame(frame);
    quadtree.render(frame);
  }

  assert.deepEqual(renderedLevels, [30, 30]);
});
