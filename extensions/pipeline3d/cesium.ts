import type { Entity } from "@cesium/engine";
import type { GeoLibreAppAPI, GeoLibreLayerSummary } from "@geolibre/plugins";
import { isRecord, paths, type Pipe } from "./data";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;

const TYPE_COLORS = new Map([
  ["water", "#0078ff"], ["sewer", "#996747"], ["gas", "#ffa500"],
  ["electric", "#ffd700"], ["telecom", "#9858df"], ["heat", "#f44336"],
]);

export function mountPipes(
  handle: SceneHandle,
  onPick: (pipe: Pipe | undefined) => void,
  canPick: () => boolean,
) {
  const { Cesium, scene, viewer } = handle;
  // CesiumWidget has no Viewer.entities; the widget renders its data sources.
  const source = new Cesium.CustomDataSource("Pipeline 3D");
  const sources = viewer.dataSources;
  let disposed = false;
  void sources.add(source).then(() => {
    if (viewer.isDestroyed()) return;
    if (disposed) sources.remove(source);
    else handle.requestRender();
  });

  type Drawing = { pipe: Pipe; line: Entity; volume: Entity | undefined; color: string };
  type LayerDrawing = { drawings: Drawing[]; visible?: boolean; opacity?: number };
  const layers = new Map<string, LayerDrawing>();
  const pickTargets = new Map<Entity, Pipe>();
  let selected: Pipe | undefined;

  function refresh(layer: LayerDrawing) {
    const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
    for (const { pipe, line, volume, color } of layer.drawings) {
      const shown = layer.visible === true && (layer.opacity ?? 0) > 0;
      const fill = Cesium.Color.fromCssColorString(pipe === selected ? "#ffff00" : color)
        .withAlpha(layer.opacity ?? 1);
      line.show = shown && !(is3D && volume);
      line.polyline!.material = new Cesium.ColorMaterialProperty(fill);
      if (volume) {
        volume.show = shown && is3D;
        volume.polylineVolume!.material = new Cesium.ColorMaterialProperty(fill);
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
    for (const { pipe, line, volume } of layer.drawings) {
      if (pipe === selected) {
        selected = undefined;
        onPick(undefined);
      }
      pickTargets.delete(line);
      source.entities.remove(line);
      if (volume) {
        pickTargets.delete(volume);
        source.entities.remove(volume);
      }
    }
    layers.delete(id);
    handle.requestRender();
  }

  return {
    add(id: string, pipes: Pipe[], useHeights: boolean) {
      const drawings: Drawing[] = [];
      source.entities.suspendEvents();
      try {
        for (const pipe of pipes) {
          const rawDiameter = pipe.properties?.diameter;
          const diameter = typeof rawDiameter === "number" || typeof rawDiameter === "string"
            ? Number(rawDiameter) : 0;
          const color = TYPE_COLORS.get(String(pipe.properties?.type)) ?? "#38bdf8";
          for (const path of paths(pipe)) {
            const line = source.entities.add({
              show: false,
              polyline: {
                positions: path.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                width: 4,
                clampToGround: true,
              },
            });
            let volume: Entity | undefined;
            if (useHeights && Number.isFinite(diameter) && diameter > 0 && path.every((point) => point.length === 3)) {
              const radius = diameter / 2000;
              const shape = Array.from({ length: 16 }, (_, i) => {
                const angle = i * Math.PI / 8;
                return new Cesium.Cartesian2(Math.cos(angle) * radius, Math.sin(angle) * radius);
              });
              volume = source.entities.add({
                show: false,
                polylineVolume: {
                  positions: path.map(([lon, lat, height]) => Cesium.Cartesian3.fromDegrees(lon, lat, height)),
                  shape,
                },
              });
              pickTargets.set(volume, pipe);
            }
            pickTargets.set(line, pipe);
            drawings.push({ pipe, line, volume, color });
          }
        }
        layers.set(id, { drawings });
      } finally {
        source.entities.resumeEvents();
      }
      handle.requestRender();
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
