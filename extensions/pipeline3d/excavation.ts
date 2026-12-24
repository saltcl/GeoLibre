import type { GeoLibreAppAPI } from "@geolibre/plugins";
import type { LonLat } from "./sections";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;
const MAX_SIDE = 2_000;
const SAMPLE_TIMEOUT_MS = 15_000;

export function mountExcavation({ Cesium: C, scene, viewer, requestRender }: SceneHandle) {
  const globe = scene.globe;
  const source = new C.CustomDataSource("Pipeline excavation");
  let attached = false;
  let disposed = false;
  let generation = 0;
  let clipping: InstanceType<typeof C.ClippingPolygonCollection> | undefined;

  function conflict() {
    return !!(globe?.clippingPolygons && globe.clippingPolygons !== clipping) || !!globe?.clippingPlanes?.enabled;
  }

  function unavailable() {
    if (!globe || scene.mode !== C.SceneMode.SCENE3D) return "开挖需要 Cesium 三维场景。";
    if (!C.ClippingPolygonCollection.isSupported(scene)) return "当前图形环境不支持地形多边形裁剪。";
    if (conflict()) return "地球已由其他工具裁剪，请先结束该工具。";
    if (!scene.terrainProvider?.availability) return "请先启用支持高程采样的地形。";
  }

  function removeClipping() {
    if (clipping && globe?.clippingPolygons === clipping) {
      // Cesium accepts undefined to release the collection and its GPU resources.
      Object.assign(globe, { clippingPolygons: undefined });
    }
    clipping = undefined;
  }

  function clear() {
    generation++;
    if (viewer.isDestroyed()) return;
    removeClipping();
    source.entities.removeAll();
    requestRender();
  }

  return {
    unavailable,
    cancelPending() { generation++; },
    clear,
    sync(enabled: boolean) {
      if (!clipping || viewer.isDestroyed()) return;
      const active = enabled && !conflict();
      if (source.show === active && (clipping !== globe?.clippingPolygons || clipping.enabled === active)) return;
      if (clipping === globe?.clippingPolygons) clipping.enabled = active;
      source.show = active;
      requestRender();
    },
    async apply(start: LonLat, end: LonLat, depth: number) {
      const message = unavailable();
      if (message) throw new Error(message);
      if (!Number.isFinite(depth) || depth < 0.1 || depth > 100) throw new Error("开挖深度须在 0.1 至 100 米之间。");
      const rectangle = C.Rectangle.fromCartographicArray([
        C.Cartographic.fromDegrees(...start), C.Cartographic.fromDegrees(...end),
      ]);
      const corners = [C.Rectangle.southwest(rectangle), C.Rectangle.southeast(rectangle),
        C.Rectangle.northeast(rectangle), C.Rectangle.northwest(rectangle)];
      const edgePositions = corners.map((corner) => C.Cartographic.toCartesian(corner));
      const ring: InstanceType<typeof C.Cartographic>[] = [];
      for (let i = 0; i < corners.length; i++) {
        const next = (i + 1) % corners.length;
        const chord = C.Cartesian3.distance(edgePositions[i], edgePositions[next]);
        if (chord < 1.99 || chord > MAX_SIDE) throw new Error("开挖矩形每条边的长度须在 2 至 2000 米之间。");
        const edge = new C.EllipsoidGeodesic(corners[i], corners[next]);
        if (edge.surfaceDistance < 2 || edge.surfaceDistance > MAX_SIDE) {
          throw new Error("开挖矩形每条边的长度须在 2 至 2000 米之间。");
        }
        const steps = Math.ceil(edge.surfaceDistance / 15);
        for (let step = 0; step < steps; step++) {
          const point = edge.interpolateUsingFraction(step / steps);
          point.height = Number.NaN;
          ring.push(point);
        }
      }

      const request = ++generation;
      const provider = scene.terrainProvider!;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          C.sampleTerrainMostDetailed(provider, ring, false),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error("地形高程采样超时，请重试。")), SAMPLE_TIMEOUT_MS);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      if (disposed || request !== generation || viewer.isDestroyed()) return false;
      if (provider !== scene.terrainProvider) throw new Error("地形来源已变化，请重新选择范围。");
      const blocked = unavailable();
      if (blocked) throw new Error(blocked);
      if (ring.some(({ height }) => !Number.isFinite(height))) throw new Error("开挖边界缺少地形高程，请缩小范围后重试。");

      if (!attached) {
        await viewer.dataSources.add(source);
        if (disposed || viewer.isDestroyed()) {
          if (!viewer.isDestroyed()) viewer.dataSources.remove(source);
          return false;
        }
        attached = true;
      }
      if (request !== generation || scene.mode !== C.SceneMode.SCENE3D) return false;
      if (conflict() || provider !== scene.terrainProvider) throw new Error("场景已变化，请重新选择范围。");

      const exaggerate = (height: number) => scene.verticalExaggerationRelativeHeight +
        (height - scene.verticalExaggerationRelativeHeight) * scene.verticalExaggeration;
      const bottom = exaggerate(Math.min(...ring.map(({ height }) => height)) - depth);
      const floor = corners.map((corner) => C.Cartesian3.fromRadians(corner.longitude, corner.latitude, bottom));
      const rim = [...ring, ring[0]];
      const rimPositions = rim.map(({ longitude, latitude, height }) => C.Cartesian3.fromRadians(longitude, latitude, exaggerate(height)));
      const polygon = new C.ClippingPolygon({ positions: edgePositions });
      const nextClipping = new C.ClippingPolygonCollection({ polygons: [polygon] });
      source.entities.suspendEvents();
      try {
        source.entities.removeAll();
        source.entities.add({ wall: {
          positions: rimPositions,
          maximumHeights: rim.map(({ height }) => exaggerate(height)),
          minimumHeights: rim.map(() => bottom),
          material: C.Color.fromCssColorString("#866044"),
        } });
        source.entities.add({ polygon: {
          hierarchy: new C.PolygonHierarchy(floor), perPositionHeight: true,
          material: C.Color.fromCssColorString("#594536"),
        } });
        globe!.clippingPolygons = nextClipping;
        clipping = nextClipping;
        source.show = true;
      } finally {
        source.entities.resumeEvents();
      }
      requestRender();
      return true;
    },
    dispose() {
      disposed = true;
      clear();
      if (attached && !viewer.isDestroyed()) viewer.dataSources.remove(source);
    },
  };
}
