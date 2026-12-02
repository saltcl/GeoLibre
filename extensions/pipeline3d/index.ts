import type { GeoLibrePlugin } from "@geolibre/plugins";
import manifest from "./plugin.json";
import { isNetworkFeature, parseNetwork, positions } from "./data";
import { mountPipes } from "./cesium";

const { id, name, version } = manifest;
let dispose: (() => void) | undefined;

const plugin: GeoLibrePlugin = {
  id, name, version,
  engines: ["cesium"],
  activate(app) {
    const handle = app.getCesiumScene?.();
    if (!handle?.primary || !app.registerRightPanel || !app.listLayers ||
        !app.getProjectSnapshot || !app.registerExternalNativeLayer) return false;
    const { Cesium, scene } = handle;
    const listLayers = app.listLayers;
    const snapshot = app.getProjectSnapshot;
    const registerLayer = app.registerExternalNativeLayer;
    const panel = document.createElement("div");
    panel.style.cssText = "padding: 12px; display: grid; gap: 10px; align-content: start;";
    panel.innerHTML = '<label>导入管线或管点 GeoJSON <input type="file" accept=".geojson,.json"></label>' +
      '<label><input type="checkbox"> 管线 Z 为 WGS84 椭球高（米），且管径字段为外径（毫米）</label>' +
      '<div><button type="button">二维</button> <button type="button">三维</button></div>' +
      '<p role="status"></p><pre style="white-space: pre-wrap; overflow-wrap: anywhere;"></pre>';
    const fileInput = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
    const heights = panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const status = panel.querySelector<HTMLElement>('[role="status"]')!;
    const attributes = panel.querySelector("pre")!;
    const [twoD, threeD] = panel.querySelectorAll("button");
    twoD.onclick = () => scene.morphTo2D(0);
    threeD.onclick = () => scene.morphTo3D(0);

    const renderer = mountPipes(handle, (pipe) => {
      attributes.textContent = pipe ? JSON.stringify(pipe.properties ?? {}, null, 2) : "";
    }, () => !app.getActiveMapTool?.());
    const mounted = new Set<string>();
    let live = true;

    function restore() {
      const summaries = listLayers();
      const ids = new Set(summaries.map((layer) => layer.id));
      for (const key of mounted) {
        if (!ids.has(key)) {
          renderer.remove(key);
          mounted.delete(key);
        }
      }
      for (const layer of snapshot().layers) {
        if (layer.metadata.sourceKind !== id || mounted.has(layer.id)) continue;
        const features = (layer.geojson?.features ?? []).filter(isNetworkFeature);
        renderer.add(layer.id, features, layer.metadata.pipelineEllipsoidHeights === true);
        mounted.add(layer.id);
      }
      renderer.sync(summaries);
      status.textContent = mounted.size ? "当前工程管线图层 " + mounted.size : "请选择本地管线文件。";
    }

    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const useHeights = heights.checked;
      fileInput.disabled = true;
      try {
        const data = parseNetwork(await file.text());
        if (!live) return;
        registerLayer({
          id: crypto.randomUUID(),
          name: file.name.replace(/\.(geojson|json)$/i, ""),
          geojson: data,
          nativeLayerIds: [],
          style: { strokeOpacity: 0, fillOpacity: 0, simpleStyleEnabled: false },
          metadata: { sourceKind: id, pipelineEllipsoidHeights: useHeights },
        });
        restore();
        const coords = data.features.flatMap(positions);
        const extent = Cesium.Rectangle.fromCartesianArray(coords.map(([lon, lat]) =>
          Cesium.Cartesian3.fromDegrees(lon, lat),
        ));
        const minMargin = Cesium.Math.toRadians(0.001);
        if (extent.width < minMargin) {
          extent.west = Cesium.Math.negativePiToPi(extent.west - minMargin);
          extent.east = Cesium.Math.negativePiToPi(extent.east + minMargin);
        }
        if (extent.height < minMargin) {
          extent.south = Math.max(-Math.PI / 2, extent.south - minMargin);
          extent.north = Math.min(Math.PI / 2, extent.north + minMargin);
        }
        handle.camera.flyTo({ destination: extent, duration: 0 });
      } catch (error) {
        if (live) status.textContent = error instanceof SyntaxError ? "GeoJSON 格式无效。"
          : error instanceof Error ? error.message : String(error);
      } finally {
        fileInput.value = "";
        fileInput.disabled = false;
      }
    };

    const unregister = app.registerRightPanel({
      id, title: "管线三维分析", defaultWidth: 320,
      render(container) {
        container.append(panel);
        return () => panel.remove();
      },
    });
    const stopLayers = app.onLayersChanged?.(restore);
    // The public layer event reports ids. Visibility and opacity can change independently.
    const timer = window.setInterval(() => renderer.sync(listLayers()), 250);
    dispose = () => {
      live = false;
      window.clearInterval(timer);
      stopLayers?.();
      unregister();
      renderer.dispose();
    };
    restore();
    app.openRightPanel?.(id);
    return true;
  },
  deactivate() {
    dispose?.();
    dispose = undefined;
  },
};

export default plugin;
