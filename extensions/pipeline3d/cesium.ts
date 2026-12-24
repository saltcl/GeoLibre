import type { Entity } from "@cesium/engine";
import type { GeoLibreAppAPI, GeoLibreLayerSummary } from "@geolibre/plugins";
import { isRecord, paths, type NetworkFeature } from "./data";
import { pipeVolume, type LayerDisplay } from "./display";
import { nodeModels } from "./node-models";
import { nodePlacement } from "./node-placement";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;
const TERRAIN_SAMPLE_TIMEOUT_MS = 15_000;

export type PipelineSelection = { layerId: string; feature: NetworkFeature };
export type PipeSection = PipelineSelection & {
  positions: readonly [number, number, number][];
  radius: number;
  halfWidth?: number;
  displayDiameter?: boolean;
};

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
  onPick: (hits: PipelineSelection[]) => void,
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
    geometry: NonNullable<ReturnType<typeof pipeVolume>>;
    radius: number;
  };
  type Drawing = {
    feature: NetworkFeature;
    flat: Entity;
    solid?: Entity;
    tube?: Tube;
    path?: number[][];
    node?: ReturnType<typeof nodePlacement>;
    approximate?: boolean;
    undergroundOnly?: boolean;
    color: string;
  };
  type LayerDrawing = { drawings: Drawing[]; visible: boolean; opacity: number; displayDiameter: boolean };
  const layers = new Map<string, LayerDrawing>();
  const pickTargets = new Map<Entity, PipelineSelection>();
  const revisions = new Map<string, number>();
  const pendingLayers = new Set<string>();
  let selected: PipelineSelection | undefined;
  let showUnderground = false;
  let sectionRevision = 0;

  function refresh(layer: LayerDrawing) {
    const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
    for (const { feature, flat, tube, solid, approximate, undergroundOnly, color } of layer.drawings) {
      const shown = layer.visible === true && (layer.opacity ?? 0) > 0;
      const undergroundShown = !undergroundOnly || showUnderground;
      const fill = Cesium.Color.fromCssColorString(feature === selected?.feature ? "#ffff00" : color)
        .withAlpha(layer.opacity ?? 1);
      flat.show = shown && !(is3D && (tube || solid));
      if (flat.point) flat.point.color = new Cesium.ConstantProperty(fill);
      if (flat.polyline) {
        flat.polyline.material = approximate
          ? new Cesium.PolylineDashMaterialProperty({ color: fill })
          : new Cesium.ColorMaterialProperty(fill);
      }
      if (tube) {
        tube.entity.show = shown && is3D && undergroundShown;
        tube.entity.polylineVolume!.material = new Cesium.ColorMaterialProperty(fill);
      }
      if (solid) {
        solid.show = shown && is3D && undergroundShown;
        const material = new Cesium.ColorMaterialProperty(fill);
        if (solid.ellipsoid) solid.ellipsoid.material = material;
        if (solid.box) solid.box.material = material;
        if (solid.cylinder) solid.cylinder.material = material;
        if (solid.point) solid.point.color = new Cesium.ConstantProperty(fill);
        if (solid.model) {
          solid.model.color = new Cesium.ConstantProperty(
            Cesium.Color.WHITE.withAlpha(layer.opacity),
          );
          solid.model.silhouetteSize = new Cesium.ConstantProperty(feature === selected?.feature ? 2 : 0);
          solid.model.silhouetteColor = new Cesium.ConstantProperty(Cesium.Color.YELLOW);
        }
      }
    }
  }

  function select(selection: PipelineSelection | undefined) {
    if (selected?.feature === selection?.feature && selected?.layerId === selection?.layerId) return;
    selected = selection;
    for (const layer of layers.values()) refresh(layer);
    handle.requestRender();
  }

  const stopMorph = scene.morphComplete.addEventListener(() => {
    for (const layer of layers.values()) refresh(layer);
    handle.requestRender();
  });
  let input: InstanceType<typeof Cesium.ScreenSpaceEventHandler> | undefined;
  function setPicking(enabled: boolean) {
    if (!enabled) {
      input?.destroy();
      input = undefined;
      return;
    }
    if (input) return;
    input = new Cesium.ScreenSpaceEventHandler(handle.canvas);
    input.setInputAction(({ position }: { position: InstanceType<typeof Cesium.Cartesian2> }) => {
      if (!canPick() || !pickTargets.size) return;
      const hits = new Set<PipelineSelection>();
      for (const item of scene.drillPick(position, 16)) {
        const target = isRecord(item) ? pickTargets.get(item.id as Entity) : undefined;
        if (target) hits.add(target);
      }
      if (hits.size) onPick([...hits]);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  function remove(id: string) {
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
    pendingLayers.delete(id);
    const layer = layers.get(id);
    if (!layer) return;
    if (selected?.layerId === id) select(undefined);
    for (const { flat, tube, solid } of layer.drawings) {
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
    sectionRevision++;
    handle.requestRender();
  }

  return {
    select,
    setPicking,
    setUndergroundVisible(visible: boolean) {
      if (visible === showUnderground) return;
      showUnderground = visible;
      for (const layer of layers.values()) refresh(layer);
      handle.requestRender();
    },
    async add(id: string, features: NetworkFeature[], display: LayerDisplay, summary?: GeoLibreLayerSummary) {
      remove(id);
      const revision = revisions.get(id)!;
      pendingLayers.add(id);
      const drawings: Drawing[] = [];
      const layer: LayerDrawing = {
        drawings, visible: summary?.visible ?? true, opacity: summary?.opacity ?? 1,
        displayDiameter: display.diameterKind === "display",
      };
      const selectionByFeature = new Map<NetworkFeature, PipelineSelection>();
      const terrainRelativePipes = display.mode === "volume" && display.zMode === "terrain-relative";
      source.entities.suspendEvents();
      try {
        for (const feature of features) {
          const { geometry, properties } = feature;
          const selection = { layerId: id, feature };
          selectionByFeature.set(feature, selection);
          const type = String(properties?.utility_type ?? properties?.pipeline_type ?? properties?.pipe_type ?? properties?.type);
          const featureColor = typeof properties?.color === "string" && Cesium.Color.fromCssColorString(properties.color);
          const color = featureColor ? featureColor.toCssColorString() : TYPE_COLORS.get(type) ?? "#38bdf8";
          if (geometry.type === "Point") {
            const [lon, lat] = geometry.coordinates;
            const placement = nodePlacement(properties ?? {});
            const name = String(properties?.node_id ?? properties?.point_id ?? feature.id ?? "");
            const flat = source.entities.add({
              name,
              show: true,
              position: Cesium.Cartesian3.fromDegrees(lon, lat),
              point: {
                pixelSize: placement.hasSymbol || placement.buried ? 5 : 8,
                color: Cesium.Color.fromCssColorString(color),
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              },
            });
            pickTargets.set(flat, selection);
            const drawing: Drawing = {
              feature,
              flat,
              color,
              node: placement,
              undergroundOnly: placement.buried,
            };
            if (placement.hasSymbol && placement.surface) {
              const graphics = pointModels.graphics(
                properties ?? {},
                Cesium.Color.fromCssColorString(color),
              );
              const solid = source.entities.add({
                name,
                show: false,
                position: Cesium.Cartesian3.fromDegrees(lon, lat),
                ...graphics,
              });
              drawing.solid = solid;
              pickTargets.set(solid, selection);
            }
            drawings.push(drawing);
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
            pickTargets.set(flat, selection);
            drawings.push({
              feature,
              flat,
              path,
              color,
              approximate: display.mode === "volume",
              undergroundOnly: terrainRelativePipes || display.zMode === "depth-positive" ||
                display.zMode === "depth-negative" || properties?.position_reference === "buried",
            });
          }
        }
        layers.set(id, layer);
      } finally {
        source.entities.resumeEvents();
      }
      refresh(layer);
      handle.requestRender();

      const terrainKey = (lon: number, lat: number) => lon.toFixed(7) + "," + lat.toFixed(7);
      const terrainHeights = new Map<string, number>();
      const provider = scene.terrainProvider;
      if (provider?.availability) {
        const locations = new Map<string, InstanceType<typeof Cesium.Cartographic>>();
        for (const { feature, node, path } of drawings) {
          const coordinates = feature.geometry.type === "Point" && node?.buried
            ? [feature.geometry.coordinates] : terrainRelativePipes ? path : undefined;
          for (const [lon, lat] of coordinates ?? []) {
            const key = terrainKey(lon, lat);
            if (!locations.has(key)) {
              const position = Cesium.Cartographic.fromDegrees(lon, lat);
              // Detect points the provider leaves untouched, including outside its coverage.
              position.height = Number.NaN;
              locations.set(key, position);
            }
          }
        }
        if (locations.size) {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          try {
            const sampled = await Promise.race([
              Cesium.sampleTerrainMostDetailed(provider, [...locations.values()], false),
              new Promise<null>((resolve) => {
                timeoutId = setTimeout(() => resolve(null), TERRAIN_SAMPLE_TIMEOUT_MS);
              }),
            ]);
            let index = 0;
            for (const key of locations.keys()) {
              const height = sampled?.[index++]?.height;
              if (height !== undefined && Number.isFinite(height)) terrainHeights.set(key, height);
            }
          } catch {
            // Leave the projected symbols available if terrain cannot be sampled.
          } finally {
            if (timeoutId !== undefined) clearTimeout(timeoutId);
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
          const { feature, flat, node, path } = drawing;
          if (!path) {
            if (feature.geometry.type !== "Point" || !node?.buried) continue;
            const [lon, lat] = feature.geometry.coordinates;
            const ground = terrainHeights.get(terrainKey(lon, lat));
            if (ground === undefined) {
              terrainMissing = true;
              continue;
            }
            const graphics = node.hasSymbol
              ? pointModels.graphics(feature.properties ?? {}, Cesium.Color.fromCssColorString(drawing.color))
              : { point: { pixelSize: 5 } };
            const solid = source.entities.add({
              name: flat.name,
              show: false,
              position: Cesium.Cartesian3.fromDegrees(lon, lat, ground - node.depth + node.anchor),
              ...graphics,
            });
            drawing.solid = solid;
            pickTargets.set(solid, selectionByFeature.get(feature)!);
            continue;
          }
          const sampled = terrainRelativePipes
            ? path.map(([lon, lat]) => terrainHeights.get(terrainKey(lon, lat)) ?? null)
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
          drawing.tube = { entity, geometry: volumeGeometry, radius };
          pickTargets.set(entity, selectionByFeature.get(feature)!);
          volumes += 1;
        }
      } finally {
        source.entities.resumeEvents();
      }
      refresh(layer);
      pendingLayers.delete(id);
      sectionRevision++;
      handle.requestRender();
      return { volumes, lines, terrainMissing };
    },
    sectionRevision: () => sectionRevision,
    pipeSections(selection?: PipelineSelection, requireComplete = false): PipeSection[] {
      const sections: PipeSection[] = [];
      for (const [layerId, layer] of layers) {
        if (!layer.visible || layer.opacity <= 0 || (selection && selection.layerId !== layerId)) continue;
        for (const { feature, tube } of layer.drawings) {
          if (selection && selection.feature !== feature) continue;
          if (tube) sections.push({ layerId, feature, ...tube.geometry, displayDiameter: layer.displayDiameter });
          else if (requireComplete) return [];
        }
      }
      return sections;
    },
    focus(id: string, feature = selected?.feature, selectedOnly = false) {
      const layer = layers.get(id);
      if (scene.mode !== Cesium.SceneMode.SCENE3D || !layer?.visible || !layer.opacity) return false;
      const tube = layer.drawings.find((drawing) => drawing.feature === feature && drawing.tube)?.tube
        ?? (selectedOnly ? undefined : layer.drawings.find((drawing) => drawing.tube)?.tube);
      if (!tube) return false;
      const { geometry: { positions: centerline }, radius } = tube;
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
          sectionRevision++;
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
      setPicking(false);
      if (!viewer.isDestroyed()) {
        sources.remove(source);
        handle.requestRender();
      }
    },
  };
}
