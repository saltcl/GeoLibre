import type { Entity } from "@cesium/engine";
import type { GeoLibreAppAPI, GeoLibreLayerSummary } from "@geolibre/plugins";
import { isRecord, paths, type NetworkFeature } from "./data";
import { pipeVolume, type LayerDisplay } from "./display";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;

const TYPE_COLORS = new Map([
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
  type Drawing = { feature: NetworkFeature; flat: Entity; tube?: Tube; color: string };
  type LayerDrawing = { drawings: Drawing[]; visible?: boolean; opacity?: number };
  const layers = new Map<string, LayerDrawing>();
  const pickTargets = new Map<Entity, NetworkFeature>();
  let selected: NetworkFeature | undefined;

  function refresh(layer: LayerDrawing) {
    const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
    for (const { feature, flat, tube, color } of layer.drawings) {
      const shown = layer.visible === true && (layer.opacity ?? 0) > 0;
      const fill = Cesium.Color.fromCssColorString(feature === selected ? "#ffff00" : color)
        .withAlpha(layer.opacity ?? 1);
      flat.show = shown && !(is3D && tube);
      if (flat.point) flat.point.color = new Cesium.ConstantProperty(fill);
      if (flat.polyline) flat.polyline.material = new Cesium.ColorMaterialProperty(fill);
      if (tube) {
        tube.entity.show = shown && is3D;
        tube.entity.polylineVolume!.material = new Cesium.ColorMaterialProperty(fill);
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
    const layer = layers.get(id);
    if (!layer) return;
    for (const { feature, flat, tube } of layer.drawings) {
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
    }
    layers.delete(id);
    handle.requestRender();
  }

  return {
    add(id: string, features: NetworkFeature[], display: LayerDisplay) {
      remove(id);
      const drawings: Drawing[] = [];
      let volumes = 0;
      let lines = 0;
      source.entities.suspendEvents();
      try {
        for (const feature of features) {
          const { geometry, properties } = feature;
          const color = TYPE_COLORS.get(String(properties?.pipe_type ?? properties?.type)) ?? "#38bdf8";
          if (geometry.type === "Point") {
            const [lon, lat] = geometry.coordinates;
            const flat = source.entities.add({
              show: false,
              position: Cesium.Cartesian3.fromDegrees(lon, lat),
              point: { pixelSize: 7, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND },
            });
            pickTargets.set(flat, feature);
            drawings.push({ feature, flat, color });
            continue;
          }
          for (const path of paths({ ...feature, geometry })) {
            const flat = source.entities.add({
              show: false,
              polyline: {
                positions: path.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                width: 4,
                clampToGround: true,
              },
            });
            let tube: Tube | undefined;
            const geometry = pipeVolume(feature, path, display);
            if (geometry) {
              const radius = geometry.radius * display.displayScale;
              const positions = geometry.positions.map(([lon, lat, height]) =>
                // Cesium places the bottom of the swept shape at the input height.
                Cesium.Cartesian3.fromDegrees(lon, lat, height - radius),
              );
              const shape = Array.from({ length: 24 }, (_, i) => {
                const angle = i * Math.PI / 12;
                return new Cesium.Cartesian2(Math.cos(angle) * radius, Math.sin(angle) * radius);
              });
              const entity = source.entities.add({
                show: false,
                polylineVolume: {
                  positions,
                  shape,
                  granularity: Cesium.Math.toRadians(0.005),
                },
              });
              tube = { entity, centerline: geometry.positions, radius };
              pickTargets.set(entity, feature);
              volumes += 1;
            } else {
              lines += 1;
            }
            pickTargets.set(flat, feature);
            drawings.push({ feature, flat, tube, color });
          }
        }
        layers.set(id, { drawings });
      } finally {
        source.entities.resumeEvents();
      }
      handle.requestRender();
      return { volumes, lines };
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
    },
  };
}
