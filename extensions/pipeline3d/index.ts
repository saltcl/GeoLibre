import type { GeoLibrePlugin } from "@geolibre/plugins";
import manifest from "./plugin.json";
import { mountPipes } from "./cesium";
import { isNetworkFeature, isRecord, isStandardNetwork, parseNetwork, positions, type NetworkFeature } from "./data";
import { createDisplayForm } from "./display-panel";
import { readDisplay } from "./display";
import { groundControls } from "./ground";

const { id, name, version } = manifest;
const vectorStyle = { strokeOpacity: 0, fillOpacity: 0, simpleStyleEnabled: false };
let dispose: (() => void) | undefined;
let refreshProject: (() => void) | undefined;
let groundView = { underground: false, transparency: 0 };

function fieldNames(features: NetworkFeature[]) {
  return new Set(features.flatMap((feature) => Object.keys(feature.properties ?? {})));
}

const plugin: GeoLibrePlugin = {
  id, name, version,
  engines: ["cesium"],
  clearsStateOnProjectLoad: true,
  getProjectState() {
    return groundView.underground || groundView.transparency ? { ...groundView } : undefined;
  },
  applyProjectState(_app, state) {
    groundView = {
      underground: isRecord(state) && state.underground === true,
      transparency: isRecord(state) && typeof state.transparency === "number" &&
        Number.isFinite(state.transparency) ? Math.round(Math.max(0, Math.min(100, state.transparency))) : 0,
    };
    refreshProject?.();
  },
  activate(app) {
    const handle = app.getCesiumScene?.();
    if (!handle?.primary || !app.registerRightPanel || !app.listLayers ||
        !app.getProjectSnapshot || !app.registerExternalNativeLayer) return false;
    const { Cesium, scene } = handle;
    const listLayers = app.listLayers;
    const snapshot = app.getProjectSnapshot;
    const registerLayer = app.registerExternalNativeLayer;
    const panel = document.createElement("div");
    panel.style.cssText = "padding:12px;display:grid;gap:12px;align-content:start;";
    panel.innerHTML = '<label>选择管线或管点 GeoJSON <input type="file" accept=".geojson,.json"></label>' +
      '<label>已导入管线图层 <select data-layer></select></label>' +
      '<p data-edit hidden></p><div data-display></div>' +
      '<button type="button" data-focus hidden>近看管体</button>' +
      '<fieldset><legend>地面与地下视角</legend>' +
      '<label><input type="checkbox" data-underground> 开启地下视角</label><br>' +
      '<label>地面透明度 <input type="range" min="0" max="100" value="0" data-transparency> <output>0%</output></label>' +
      '<p data-ground-note hidden></p></fieldset>' +
      '<p role="status"></p><pre style="white-space:pre-wrap;overflow-wrap:anywhere;"></pre>';
    const fileInput = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
    const layerSelect = panel.querySelector<HTMLSelectElement>("[data-layer]")!;
    const editLabel = panel.querySelector<HTMLElement>("[data-edit]")!;
    const status = panel.querySelector<HTMLElement>('[role="status"]')!;
    const attributes = panel.querySelector("pre")!;
    const display = createDisplayForm();
    panel.querySelector("[data-display]")!.append(display.form);
    const focus = panel.querySelector<HTMLButtonElement>("[data-focus]")!;

    const ground = groundControls(handle);
    const underground = panel.querySelector<HTMLInputElement>("[data-underground]")!;
    const transparency = panel.querySelector<HTMLInputElement>("[data-transparency]")!;
    const transparencyValue = panel.querySelector("output")!;
    const groundNote = panel.querySelector<HTMLElement>("[data-ground-note]")!;

    function updateGround() {
      const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
      groundView = { underground: underground.checked, transparency: transparency.valueAsNumber };
      ground.set(underground.checked && is3D, transparency.valueAsNumber / 100);
      transparencyValue.value = transparency.value + "%";
      groundNote.hidden = !underground.checked;
      groundNote.textContent = is3D ? "缩放或倾斜相机可穿过地面。" : "在 Cesium 三维场景中可使用地下视角。";
    }

    function restoreGround() {
      underground.checked = groundView.underground;
      transparency.value = String(groundView.transparency);
      updateGround();
    }

    underground.onchange = () => {
      if (underground.checked && transparency.valueAsNumber === 0) transparency.value = "65";
      updateGround();
    };
    transparency.oninput = updateGround;
    const stopGroundMorph = scene.morphComplete.addEventListener(updateGround);
    const renderer = mountPipes(handle, (feature) => {
      attributes.textContent = feature ? JSON.stringify(feature.properties ?? {}, null, 2) : "";
    }, () => !app.getActiveMapTool?.());
    type StoredLayer = ReturnType<typeof snapshot>["layers"][number];
    type LayerEntry = {
      layer: StoredLayer;
      features: NetworkFeature[];
      fields: Set<string>;
      display: ReturnType<typeof readDisplay>;
      counts: Awaited<ReturnType<typeof renderer.add>>;
    };
    const mounted = new Map<string, LayerEntry>();
    let draft: { name: string; data: ReturnType<typeof parseNetwork>; fields: Set<string>; lines: boolean } | undefined;
    let live = true;

    focus.onclick = () => {
      if (!renderer.focus(layerSelect.value)) {
        status.textContent = "请在 Cesium 三维场景中打开该图层，再近看管体。";
        return;
      }
      underground.checked = true;
      transparency.value = String(Math.max(85, transparency.valueAsNumber));
      updateGround();
    };

    function showEditor() {
      const current = mounted.get(layerSelect.value);
      const fields = draft?.fields ?? current?.fields;
      focus.hidden = !!draft || !current?.counts.volumes;
      display.form.hidden = !fields;
      display.form.style.display = fields ? "grid" : "none";
      editLabel.hidden = !draft;
      if (draft) editLabel.textContent = draft.name;
      if (fields) {
        const lines = draft?.lines ?? true;
        display.load(draft ? readDisplay(undefined, fields, false, isStandardNetwork(draft.data.features))
          : current!.display, fields, !!draft, lines);
      }
    }

    let restoreGeneration = 0;
    async function restore(preferred = layerSelect.value, reset = false) {
      const generation = ++restoreGeneration;
      const summaries = listLayers();
      const layers = snapshot().layers.filter((layer) => layer.metadata.sourceKind === id);
      const ids = new Set(layers.map((layer) => layer.id));
      for (const key of mounted.keys()) {
        if (ids.has(key)) continue;
        renderer.remove(key);
        mounted.delete(key);
      }
      const choices = [new Option("选择图层修改显示设置", "")];
      for (const layer of layers) {
        const previous = mounted.get(layer.id);
        const legacy = layer.metadata.pipelineDisplay === undefined && layer.metadata.pipelineEllipsoidHeights === true;
        const features = previous && !reset
          ? previous.features
          : (app.getLayerFeatures?.(layer.id) ?? layer.geojson?.features ?? []).filter(isNetworkFeature);
        const fields = previous && !reset ? previous.fields : fieldNames(features);
        const standard = isStandardNetwork(features);
        const config = readDisplay(layer.metadata.pipelineDisplay, fields, legacy, standard);
        let entry: LayerEntry;
        if (previous && !reset && JSON.stringify(previous.display) === JSON.stringify(config)) {
          entry = { ...previous, layer };
        } else {
          if (standard) status.textContent = "正在读取 Cesium 地形并定位管线……";
          const counts = await renderer.add(layer.id, features, config);
          if (!live || generation !== restoreGeneration) return;
          entry = { layer, features, fields, display: config, counts };
        }
        mounted.set(layer.id, entry);
        if (entry.features.some((feature) => feature.geometry.type !== "Point")) {
          choices.push(new Option(layer.name, layer.id));
        }
      }
      if (!live || generation !== restoreGeneration) return;
      layerSelect.replaceChildren(...choices);
      layerSelect.value = preferred;
      if (layerSelect.selectedIndex === -1) layerSelect.selectedIndex = 0;
      layerSelect.disabled = choices.length === 1;
      renderer.sync(summaries);
      showEditor();
      const missingTerrain = [...mounted.values()].some((item) => item.counts.terrainMissing);
      status.textContent = mounted.size
        ? "当前工程管线图层 " + mounted.size +
          (missingTerrain ? "。部分管段没有可用地形，暂按地面线显示。" : "")
        : "请选择本地管线或管点文件。";
    }

    layerSelect.onchange = () => {
      draft = undefined;
      showEditor();
    };

    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      draft = undefined;
      showEditor();
      fileInput.disabled = true;
      try {
        const data = parseNetwork(await file.text());
        if (!live) return;
        draft = {
          name: file.name.replace(/\.(geojson|json)$/i, ""),
          data,
          fields: fieldNames(data.features),
          lines: data.features.some((feature) => feature.geometry.type !== "Point"),
        };
        layerSelect.value = "";
        status.textContent = "已读取 " + data.features.length + " 个要素。";
        showEditor();
      } catch (error) {
        if (live) status.textContent = error instanceof SyntaxError ? "GeoJSON 格式无效。"
          : error instanceof Error ? error.message : String(error);
      } finally {
        fileInput.value = "";
        fileInput.disabled = false;
      }
    };

    display.form.onsubmit = (event) => {
      event.preventDefault();
      const current = mounted.get(layerSelect.value);
      const fields = draft?.fields ?? current?.fields;
      if (!fields) return;
      const pending = draft;
      const standard = pending ? isStandardNetwork(pending.data.features)
        : isStandardNetwork(current!.features);
      const config = display.read(fields, standard);
      draft = undefined;
      const key = pending ? crypto.randomUUID() : current!.layer.id;
      registerLayer(pending ? {
        id: key,
        name: pending.name,
        geojson: pending.data,
        nativeLayerIds: [],
        style: vectorStyle,
        metadata: { sourceKind: id, pipelineDisplay: config },
      } : {
        id: key,
        name: current!.layer.name,
        source: current!.layer.source,
        nativeLayerIds: [],
        metadata: { sourceKind: id, pipelineDisplay: config },
      });
      void restore(key);
      if (pending) {
        const coords = pending.data.features.flatMap(positions);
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
      }
    };

    const unregister = app.registerRightPanel({
      id, title: "管线三维分析", defaultWidth: 320,
      render(container) {
        container.append(panel);
        return () => panel.remove();
      },
    });
    const stopLayers = app.onLayersChanged?.(() => void restore());
    const stopTerrain = scene.terrainProviderChanged.addEventListener(() => {
      void restore(layerSelect.value, true);
    });
    // The public layer event reports ids. Visibility and opacity can change independently.
    const timer = window.setInterval(() => renderer.sync(listLayers()), 500);
    refreshProject = () => {
      draft = undefined;
      restoreGround();
      void restore("", true);
    };
    dispose = () => {
      live = false;
      window.clearInterval(timer);
      stopLayers?.();
      stopTerrain();
      stopGroundMorph();
      ground.restore();
      unregister();
      renderer.dispose();
    };
    restoreGround();
    void restore();
    app.openRightPanel?.(id);
    return true;
  },
  deactivate() {
    refreshProject = undefined;
    dispose?.();
    dispose = undefined;
  },
};

export default plugin;
