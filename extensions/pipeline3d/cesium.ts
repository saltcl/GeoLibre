import type { Entity } from "@cesium/engine";
import type { GeoLibreAppAPI, GeoLibreLayerSummary } from "@geolibre/plugins";
import { isRecord, paths, type NetworkFeature } from "./data";
import { pipeVolume, readNumber, type LayerDisplay } from "./display";
import { nodeModels } from "./node-models";
import { nodePlacement } from "./node-placement";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;
const TERRAIN_SAMPLE_TIMEOUT_MS = 15_000;

const TYPE_COLORS = new Map([
  ["electricity", "#a855f7"], ["potable-water", "#1687e8"], ["district-heating", "#f97316"],
  ["power", "#f87171"], ["heating", "#c084fc"], ["industrial", "#94a3b8"], ["gallery", "#22d3ee"],
  ["water", "#0078ff"], ["sewer", "#996747"], ["gas", "#ffa500"],
  ["electric", "#a855f7"], ["telecom", "#9858df"], ["heat", "#f97316"],
  ["给水", "#0078ff"], ["排水", "#996747"], ["燃气", "#f44336"],
  ["电力", "#a855f7"], ["通信", "#9ca3af"], ["热力", "#f97316"],
]);

export function mountPipes(
  handle: SceneHandle,
  onPick: (feature: NetworkFeature | undefined) => void,
  canPick: () => boolean,
) {
  const { Cesium, scene, viewer, camera } = handle;
  const pointModels = nodeModels(Cesium);
  // CesiumWidget has no Viewer.entities; the widget renders its data sources.
  const source = new Cesium.CustomDataSource("Pipeline 3D");
  const sources = viewer.dataSources;
  let disposed = false;
  void sources.add(source).then(() => {
    if (viewer.isDestroyed()) return;
    if (disposed) sources.remove(source);
    else handle.requestRender();
  });

  type Tube = {
    entity: Entity;
    centerline: [number, number, number][];
    radius: number;
  };
  type Drawing = { feature: NetworkFeature; flat: Entity; solid?: Entity; tube?: Tube; path?: number[][]; color: string };
  type LayerDrawing = { drawings: Drawing[]; visible: boolean; opacity: number };
  const layers = new Map<string, LayerDrawing>();
  const pickTargets = new Map<Entity, NetworkFeature>();
  const revisions = new Map<string, number>();
  const pendingLayers = new Set<string>();
  let selected: NetworkFeature | undefined;

  function refresh(layer: LayerDrawing) {
    const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
    for (const { feature, flat, tube, solid, color } of layer.drawings) {
      const shown = layer.visible === true && (layer.opacity ?? 0) > 0;
      const fill = Cesium.Color.fromCssColorString(feature === selected ? "#ffff00" : color)
        .withAlpha(layer.opacity ?? 1);
      flat.show = shown && !(is3D && (tube || solid));
      if (flat.point) flat.point.color = new Cesium.ConstantProperty(fill);
      if (flat.polyline) flat.polyline.material = new Cesium.ColorMaterialProperty(fill);
      if (tube) {
        tube.entity.show = shown && is3D;
        tube.entity.polylineVolume!.material = new Cesium.ColorMaterialProperty(fill);
      }
      if (solid) {
        solid.show = shown && is3D;
        const material = new Cesium.ColorMaterialProperty(fill);
        if (solid.ellipsoid) solid.ellipsoid.material = material;
        if (solid.box) solid.box.material = material;
        if (solid.cylinder) solid.cylinder.material = material;
        if (solid.model) {
          solid.model.color = new Cesium.ConstantProperty(
            Cesium.Color.WHITE.withAlpha(layer.opacity),
          );
          solid.model.silhouetteSize = new Cesium.ConstantProperty(feature === selected ? 2 : 0);
          solid.model.silhouetteColor = new Cesium.ConstantProperty(Cesium.Color.YELLOW);
        }
      }
    }
  }

  const stopMorph = scene.morphComplete.addEventListener(() => {
    for (const layer of layers.values()) refresh(layer);
    handle.requestRender();
  });
  const input = new Cesium.ScreenSpaceEventHandler(handle.canvas);
  input.setInputAction(({ position }: { position: InstanceType<typeof Cesium.Cartesian2> }) => {
    if (!canPick()) return;
    const hit = scene.drillPick(position).find((item: unknown) =>
      isRecord(item) && pickTargets.has(item.id as Entity),
    );
    selected = pickTargets.get(hit?.id);
    for (const layer of layers.values()) refresh(layer);
    handle.requestRender();
    onPick(selected);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  function remove(id: string) {
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
    pendingLayers.delete(id);
    const layer = layers.get(id);
    if (!layer) return;
    for (const { feature, flat, tube, solid } of layer.drawings) {
      if (feature === selected) {
        selected = undefined;
        onPick(undefined);
      }
      pickTargets.delete(flat);
      source.entities.remove(flat);
      if (tube) {
        pickTargets.delete(tube.entity);
        source.entities.remove(tube.entity);
      }
      if (solid) {
        pickTargets.delete(solid);
        source.entities.remove(solid);
      }
    }
    layers.delete(id);
    handle.requestRender();
  }

  return {
    async add(id: string, features: NetworkFeature[], display: LayerDisplay) {
      remove(id);
      const revision = revisions.get(id)!;
      pendingLayers.add(id);
      const drawings: Drawing[] = [];
      const layer: LayerDrawing = { drawings, visible: true, opacity: 1 };
      source.entities.suspendEvents();
      try {
        for (const feature of features) {
          const { geometry, properties } = feature;
          const color = TYPE_COLORS.get(
            String(properties?.color ?? properties?.utility_type ?? properties?.pipeline_type ?? properties?.pipe_type ?? properties?.type),
          ) ?? "#38bdf8";
          if (geometry.type === "Point") {
            const [lon, lat] = geometry.coordinates;
            const placement = nodePlacement(properties ?? {});
            const placed3D = placement.hasSymbol || !!properties?.position_reference;
            const flat = source.entities.add({
              name: String(properties?.node_id ?? feature.id ?? ""),
              show: true,
              position: Cesium.Cartesian3.fromDegrees(lon, lat),
              point: {
                pixelSize: placed3D ? 5 : 8,
                color: Cesium.Color.fromCssColorString(color),
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              },
            });
            pickTargets.set(flat, feature);
            drawings.push({ feature, flat, color });
            continue;
          }
          for (const path of paths({ ...feature, geometry })) {
            const flat = source.entities.add({
              name: String(properties?.pipe_id ?? feature.id ?? ""),
              show: true,
              polyline: {
                positions: path.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                width: 4,
                clampToGround: true,
              },
            });
            pickTargets.set(flat, feature);
            drawings.push({ feature, flat, path, color });
          }
        }
        layers.set(id, layer);
      } finally {
        source.entities.resumeEvents();
      }
      refresh(layer);
      handle.requestRender();

      const requiresPointHeight = (feature: NetworkFeature) =>
        !!feature.properties && (
          feature.properties.position_reference === "buried" ||
          feature.properties.position_reference === "surface" ||
          !!nodePlacement(feature.properties).modelKey ||
          nodePlacement(feature.properties).hasSymbol
        );
      const requiresPipeHeight = display.mode === "volume" && display.zMode === "terrain-relative";
      const requiresTerrain = requiresPipeHeight ||
        features.some((feature) => feature.geometry.type === "Point" && requiresPointHeight(feature));
      const terrainHeights = new Map<string, number | null>();
      if (requiresTerrain) {
        const provider = scene.terrainProvider;
        if (provider?.availability) {
          const locations = new Map<string, InstanceType<typeof Cesium.Cartographic>>();
          for (const feature of features) {
            const coordinates = feature.geometry.type === "Point"
              ? requiresPointHeight(feature) ? [feature.geometry.coordinates] : []
              : requiresPipeHeight
                ? paths({ ...feature, geometry: feature.geometry }).flat()
                : [];
            for (const [lon, lat] of coordinates) {
              const key = lon.toFixed(7) + "," + lat.toFixed(7);
              if (!locations.has(key)) locations.set(key, Cesium.Cartographic.fromDegrees(lon, lat));
            }
          }
          const entries = [...locations.entries()];
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          try {
            const sampled = await Promise.race([
              Cesium.sampleTerrainMostDetailed(
                provider,
                entries.map(([, position]) => position),
                false,
              ),
              new Promise<null>((resolve) => {
                timeoutId = setTimeout(() => resolve(null), TERRAIN_SAMPLE_TIMEOUT_MS);
              }),
            ]);
            if (sampled) {
              for (let index = 0; index < entries.length; index++) {
                terrainHeights.set(entries[index][0], sampled[index]?.height ?? null);
              }
            } else {
              for (const [key] of entries) terrainHeights.set(key, null);
            }
          } catch {
            for (const [key] of entries) terrainHeights.set(key, null);
          } finally {
            if (timeoutId !== undefined) clearTimeout(timeoutId);
          }
        } else {
          for (const feature of features) {
            const coordinates = feature.geometry.type === "Point"
              ? requiresPointHeight(feature) ? [feature.geometry.coordinates] : []
              : requiresPipeHeight
                ? paths({ ...feature, geometry: feature.geometry }).flat()
                : [];
            for (const [lon, lat] of coordinates) {
              terrainHeights.set(lon.toFixed(7) + "," + lat.toFixed(7), null);
            }
          }
        }
      }
      if (revisions.get(id) !== revision || disposed) {
        return { volumes: 0, lines: 0, terrainMissing: false };
      }
      let volumes = 0;
      let lines = 0;
      let terrainMissing = false;
      source.entities.suspendEvents();
      try {
        for (const drawing of drawings) {
          const { feature, flat, path } = drawing;
          if (!path) {
            if (!requiresPointHeight(feature) || feature.geometry.type !== "Point") continue;
            const [lon, lat] = feature.geometry.type === "Point" ? feature.geometry.coordinates : [0, 0];
            const ground = terrainHeights.get(lon.toFixed(7) + "," + lat.toFixed(7));
            const properties = feature.properties ?? {};
            const placement = nodePlacement(properties);
            const depth = placement.surface ? 0 : placement.depth;
            if (ground === null || ground === undefined || depth === null) {
              terrainMissing = true;
              continue;
            }
            if (placement.hasSymbol) {
              const graphics = pointModels.graphics(properties, Cesium.Color.fromCssColorString(drawing.color));
              const solid = source.entities.add({
                name: String(properties.node_id ?? properties.point_id ?? feature.id ?? ""),
                show: false,
                position: Cesium.Cartesian3.fromDegrees(lon, lat, ground - depth + placement.anchor),
                ...graphics,
              });
              drawing.solid = solid;
              pickTargets.set(solid, feature);
            } else {
              flat.position = new Cesium.ConstantPositionProperty(
                Cesium.Cartesian3.fromDegrees(lon, lat, ground - depth),
              );
              flat.point!.heightReference = new Cesium.ConstantProperty(Cesium.HeightReference.NONE);
            }
            continue;
          }
          const sampled = requiresPipeHeight
            ? path.map(([lon, lat]) => terrainHeights.get(lon.toFixed(7) + "," + lat.toFixed(7)) ?? null)
            : undefined;
          if (sampled?.some((height) => height === null)) terrainMissing = true;
          const volumeGeometry = pipeVolume(feature, path, display, sampled);
          if (!volumeGeometry) {
            lines += 1;
            continue;
          }
          const radius = volumeGeometry.radius * display.displayScale;
          const positions = volumeGeometry.positions.map(([lon, lat, height]) =>
            // Cesium places the bottom of the swept shape at the input height.
            Cesium.Cartesian3.fromDegrees(lon, lat, height - radius),
          );
          const halfWidth = volumeGeometry.halfWidth === undefined
            ? undefined : volumeGeometry.halfWidth * display.displayScale;
          const shape = halfWidth === undefined ? Array.from({ length: 24 }, (_, index) => {
            const angle = index * Math.PI / 12;
            return new Cesium.Cartesian2(Math.cos(angle) * radius, Math.sin(angle) * radius);
          }) : [
            new Cesium.Cartesian2(-halfWidth, -radius),
            new Cesium.Cartesian2(halfWidth, -radius),
            new Cesium.Cartesian2(halfWidth, radius),
            new Cesium.Cartesian2(-halfWidth, radius),
          ];
          const entity = source.entities.add({
            name: String(feature.properties?.pipe_id ?? feature.id ?? ""),
            show: false,
            polylineVolume: {
              positions,
              shape,
              granularity: Cesium.Math.toRadians(0.005),
            },
          });
          drawing.tube = { entity, centerline: volumeGeometry.positions, radius };
          pickTargets.set(entity, feature);
          volumes += 1;
        }
      } finally {
        source.entities.resumeEvents();
      }
      refresh(layer);
      pendingLayers.delete(id);
      handle.requestRender();
      return { volumes, lines, terrainMissing };
    },
    focus(id: string) {
      const layer = layers.get(id);
      if (scene.mode !== Cesium.SceneMode.SCENE3D || !layer?.visible || !layer.opacity) return false;
      const tube = layer.drawings.find((drawing) => drawing.feature === selected && drawing.tube)?.tube
        ?? layer.drawings.find((drawing) => drawing.tube)?.tube;
      if (!tube) return false;
      const { centerline, radius } = tube;
      const [lon, lat, height] = centerline[0];
      const [endLon, endLat, endHeight] = centerline.find(([x, y]) => x !== lon || y !== lat)!;
      const start = Cesium.Cartesian3.fromDegrees(lon, lat, height);
      const end = Cesium.Cartesian3.fromDegrees(endLon, endLat, endHeight);
      const middle = Cesium.Cartographic.fromCartesian(
        Cesium.Cartesian3.midpoint(start, end, new Cesium.Cartesian3()),
      );
      if (!middle) return false;
      middle.height = (height + endHeight) / 2;
      const target = Cesium.Cartographic.toCartesian(middle);
      const local = Cesium.Matrix4.inverseTransformation(
        Cesium.Transforms.eastNorthUpToFixedFrame(target), new Cesium.Matrix4(),
      );
      const direction = Cesium.Matrix4.multiplyByPoint(local, end, new Cesium.Cartesian3());
      const heading = Math.atan2(direction.x, direction.y) + Cesium.Math.PI_OVER_FOUR;
      camera.lookAt(target, new Cesium.HeadingPitchRange(heading, -0.55, Math.max(3, radius * 65)));
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      handle.requestRender();
      return true;
    },
    sync(summaries: GeoLibreLayerSummary[]) {
      const live = new Map(summaries.map((layer) => [layer.id, layer]));
      for (const id of pendingLayers) {
        if (!live.has(id)) remove(id);
      }
      let changed = false;
      for (const [id, layer] of layers) {
        const summary = live.get(id);
        if (!summary) remove(id);
        else if (layer.visible !== summary.visible || layer.opacity !== summary.opacity) {
          layer.visible = summary.visible;
          layer.opacity = summary.opacity;
          refresh(layer);
          changed = true;
        }
      }
      if (changed && !viewer.isDestroyed()) handle.requestRender();
    },
    remove,
    dispose() {
      disposed = true;
      stopMorph();
      input.destroy();
      if (!viewer.isDestroyed()) {
        sources.remove(source);
        handle.requestRender();
      }
      pointModels.dispose();
    },
  };
}
