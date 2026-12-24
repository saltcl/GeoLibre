import type { GeoLibrePlugin } from "@geolibre/plugins";
import manifest from "./plugin.json";
import { mountAnalysis } from "./analysis-panel";
import { mountPipes, type PipelineSelection } from "./cesium";
import { mountClearance } from "./clearance-panel";
import { featureLabel, isNetworkFeature, isRecord, isStandardNetwork, networkCollection, parseNetwork, positions } from "./data";
import { readDisplay } from "./display";
import { groundControls, readGroundView } from "./ground";
import { createPipelinePanel } from "./panel";
import { createQueryPanel } from "./query-panel";

const { id, name, version } = manifest;
const vectorStyle = { strokeOpacity: 0, fillOpacity: 0, simpleStyleEnabled: false };
const TERRAIN_START_TIMEOUT_MS = 15_000;
const IMPORT_PROMPT = "选择文件后，在下方确认导入。";
let dispose: (() => void) | undefined;
let refreshProject: (() => void) | undefined;
let groundView = readGroundView(undefined);
let selectedLayerId = "";

function describeError(error: unknown) {
  return error instanceof SyntaxError ? "GeoJSON 格式无效。" : error instanceof Error ? error.message : String(error);
}

const plugin: GeoLibrePlugin = {
  id, name, version,
  engines: ["cesium"],
  clearsStateOnProjectLoad: true,
  // The workbench starts closed. Menu actions are explicit user opens even
  // when the plugin was originally activated by a project restore.
  restoresPanelCollapseState: true,
  getProjectState() {
    if (!selectedLayerId && groundView.underground && groundView.transparency === 50) return;
    return { ...groundView, ...(selectedLayerId ? { selectedLayerId } : {}) };
  },
  applyProjectState(_app, state) {
    groundView = readGroundView(state);
    selectedLayerId = isRecord(state) && typeof state.selectedLayerId === "string" ? state.selectedLayerId : "";
    refreshProject?.();
  },
  activate(app) {
    const handle = app.getCesiumScene?.();
    if (!handle?.primary || !app.registerRightPanel || !app.listLayers ||
        !app.getProjectSnapshot || !app.registerExternalNativeLayer) return false;
    const { Cesium, scene, camera } = handle;
    const listLayers = app.listLayers;
    const snapshot = app.getProjectSnapshot;
    const registerLayer = app.registerExternalNativeLayer;
    const panel = createPipelinePanel();
    const { display, file, layers, sourceLayer, status, underground, transparency } = panel;
    const ground = groundControls(handle);
    let panelMounted = false;
    let live = true;
    let fileReadGeneration = 0;
    let panelVisible = false;
    let openedInProject = false;
    let sceneSettings = "";
    let terrainSession = false;
    let terrainRequest: { started: number; owned: boolean } | undefined;
    let terrainMessage = "";
    const renderer = mountPipes(handle, (items) => query.pick(items), () =>
      panelVisible && !app.getActiveMapTool?.() && panel.currentPage() !== "analysis");

    type StoredLayer = ReturnType<typeof snapshot>["layers"][number];
    type Counts = Awaited<ReturnType<typeof renderer.add>>;
    type LayerEntry = {
      layer: StoredLayer;
      features: ReturnType<typeof parseNetwork>["features"];
      fields: Set<string>;
      display: ReturnType<typeof readDisplay>;
      counts?: Counts;
    };
    const mounted = new Map<string, LayerEntry>();
    let draft: { name: string; data: ReturnType<typeof parseNetwork>; fields: Set<string>; lines: number; standard: boolean } | undefined;
    let edited: LayerEntry | typeof draft;
    const layerName = (layerId: string) => mounted.get(layerId)?.layer.name ?? layerId;
    const query = createQueryPanel(panel, (term) => {
      const visible = visibleLayers();
      const result: PipelineSelection[] = [];
      for (const [layerId, entry] of mounted) {
        if (!visible.has(layerId)) continue;
        for (const feature of entry.features) {
          if (featureLabel(feature).toLowerCase().includes(term) ||
              String(feature.properties?.name ?? "").toLowerCase().includes(term)) {
            result.push({ layerId, feature });
            if (result.length === 100) return result;
          }
        }
      }
      return result;
    }, layerName, renderer.select, ({ layerId, feature }) => {
      if (!renderer.focus(layerId, feature, true)) locate(positions(feature));
    });
    const analysis = mountAnalysis(handle, panel, renderer, query.selected, () =>
      panelVisible && panel.currentPage() === "analysis" && !app.getActiveMapTool?.() &&
      scene.mode !== Cesium.SceneMode.MORPHING);
    const clearance = mountClearance(handle, panel, renderer, query.selected, layerName);
    panel.onPageChange((page) => { if (page !== "analysis") analysis.pause(); });
    const stopMapTool = app.onActiveMapToolChange?.((tool) => { if (tool) analysis.pause(); });
    query.clear();

    function locate(coordinates: number[][]) {
      if (!coordinates.length || scene.mode === Cesium.SceneMode.MORPHING) return;
      const extent = Cesium.Rectangle.fromCartesianArray(coordinates.map(([lon, lat]) =>
        Cesium.Cartesian3.fromDegrees(lon, lat)));
      const margin = Cesium.Math.toRadians(0.001);
      if (extent.width < margin) {
        extent.west = Cesium.Math.negativePiToPi(extent.west - margin);
        extent.east = Cesium.Math.negativePiToPi(extent.east + margin);
      }
      if (extent.height < margin) {
        extent.south = Math.max(-Math.PI / 2, extent.south - margin);
        extent.north = Math.min(Math.PI / 2, extent.north + margin);
      }
      camera.flyTo({ destination: extent, duration: 0 });
    }

    function syncScene() {
      // GeoLibre unmounts the shared-rail wrapper when retracted, and hides
      // positional panels with CSS. The render callback persists across both.
      const visible = live && panelMounted && panel.root.isConnected && panel.root.getClientRects().length > 0;
      if (visible && !panelVisible) openedInProject = true;
      if (!visible && panelVisible) analysis.pause();
      panelVisible = visible;
      renderer.setPicking(panelVisible && mounted.size > 0);
      const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
      // A reopened project can render its network before the workbench opens.
      // An untouched project without a network keeps GeoLibre's own view.
      const enabled = live && is3D && groundView.underground && (openedInProject || mounted.size > 0);
      const alpha = enabled ? groundView.transparency : 0;
      const settings = `${enabled}/${alpha}`;
      if (sceneSettings !== settings) {
        sceneSettings = settings;
        ground.set(enabled, alpha / 100);
        renderer.setUndergroundVisible(enabled);
      }
      transparency.disabled = !groundView.underground;
      panel.transparencyValue.value = (groundView.underground ? groundView.transparency : 0) + "%";
      const note = !is3D ? "地下视角适用于 Cesium 三维场景。"
        : enabled ? "可缩放或倾斜相机查看地下管网。" : "";
      if (panel.groundNote.textContent !== note) panel.groundNote.textContent = note;
      panel.groundNote.hidden = !note;
      analysis.sync(is3D);
      clearance.sync();
      syncTerrain(panelVisible && openedInProject && is3D);
    }

    function hasTerrain() {
      return !!scene.terrainProvider && !(scene.terrainProvider instanceof Cesium.EllipsoidTerrainProvider);
    }

    function showTerrain(message: string, retry = false) {
      if (terrainMessage !== message) {
        terrainMessage = message;
        panel.terrainStatus.textContent = message;
      }
      panel.terrainStatus.hidden = !message;
      panel.retryTerrain.hidden = !retry;
    }

    function startTerrain() {
      terrainSession = true;
      if (hasTerrain()) {
        showTerrain("地形已开启。");
        return;
      }
      const owned = !app.isTerrainEnabled?.();
      terrainRequest = { started: performance.now(), owned };
      showTerrain("正在开启地形…");
      if (owned && !app.setTerrainEnabled?.(true)) {
        terrainRequest = undefined;
        showTerrain("未能开启地形。", true);
      }
    }

    function syncTerrain(active: boolean) {
      if (!active) {
        terrainSession = false;
      }
      if (active && !terrainSession && !terrainRequest) {
        startTerrain();
        return;
      }
      const request = terrainRequest;
      if (hasTerrain()) {
        // A provider can be installed synchronously. Keep the start status
        // visible briefly and persist only after the provider is available.
        if (request && performance.now() - request.started < 500) return;
        terrainRequest = undefined;
        if (request?.owned) app.setTerrainEnabled?.(true, { persist: true });
        showTerrain(active ? "地形已开启。" : "");
      } else if (request) {
        if (app.isTerrainEnabled?.() === false) {
          terrainRequest = undefined;
          showTerrain(active ? "未能开启地形，请检查地形来源。" : "", active);
        } else if (performance.now() - request.started >= TERRAIN_START_TIMEOUT_MS) {
          showTerrain(active ? "地形仍在加载，可以先导入管网。" : "");
        }
      } else if (!active) {
        showTerrain("");
      } else if (terrainMessage === "地形已开启。") {
        showTerrain("地形已关闭。", true);
      }
      if (active) terrainSession = true;
    }
    panel.retryTerrain.onclick = startTerrain;

    function restoreGround() {
      underground.checked = groundView.underground;
      transparency.value = String(groundView.transparency);
      syncScene();
    }

    underground.onchange = () => {
      openedInProject = true;
      groundView.underground = underground.checked;
      syncScene();
    };
    transparency.oninput = () => {
      groundView.transparency = transparency.valueAsNumber;
      syncScene();
    };
    const stopMorph = scene.morphComplete.addEventListener(syncScene);
    const stopMorphStart = scene.morphStart.addEventListener(() => {
      analysis.pause();
      analysis.sync(false);
      clearance.sync();
    });

    panel.focus.onclick = () => {
      if (!renderer.focus(layers.value)) status.textContent = "请先显示一个已生成管体的三维图层。";
    };

    function showEditor() {
      const current = mounted.get(layers.value);
      const fields = draft?.fields ?? current?.fields;
      panel.focus.hidden = !!draft || !current?.counts?.volumes;
      panel.placeEditor(!!draft);
      panel.preview.hidden = !draft && !current;
      panel.editor.hidden = !fields;
      if (draft) {
        const { name: label, lines, standard, data } = draft;
        panel.preview.textContent = `${label} · 管线 ${lines} · 管点 ${data.features.length - lines}${standard ? " · 已识别标准字段" : ""}`;
      } else if (current) {
        const lines = current.features.filter((feature) => feature.geometry.type !== "Point").length;
        panel.preview.textContent = current.counts
          ? `管线 ${lines} · 管点 ${current.features.length - lines} · 三维管段 ${current.counts.volumes}`
          : `管线 ${lines} · 管点 ${current.features.length - lines} · 正在定位`;
      }
      const target = draft ?? current;
      if (fields && edited !== target) {
        const lines = draft ? draft.lines > 0 : current!.features.some((feature) => feature.geometry.type !== "Point");
        display.load(draft ? readDisplay(undefined, fields, false, draft.standard) : current!.display, fields, !!draft, lines);
      }
      edited = target;
    }

    function setLayerChoices(preferred: string, projectLayers: StoredLayer[]) {
      const choices = [...mounted.values()].map(({ layer }) => new Option(layer.name, layer.id));
      layers.replaceChildren(new Option(choices.length ? "选择管网图层" : "暂无管网图层", ""), ...choices);
      layers.value = preferred || (choices.length === 1 ? choices[0].value : "");
      if (layers.selectedIndex < 0) layers.selectedIndex = 0;
      selectedLayerId = layers.value;
      layers.disabled = !choices.length;
      const original = sourceLayer.value;
      const candidates = projectLayers.filter((layer) => layer.metadata.sourceKind !== id &&
        (layer.type === "geojson" || !!layer.geojson));
      sourceLayer.replaceChildren(new Option(candidates.length ? "选择源图层" : "暂无可用矢量图层", ""),
        ...candidates.map((layer) => new Option(layer.name, layer.id)));
      sourceLayer.value = original;
      if (sourceLayer.selectedIndex < 0) sourceLayer.selectedIndex = 0;
      sourceLayer.disabled = !candidates.length;
      panel.useLayer.disabled = !sourceLayer.value;
    }

    function updateStatus() {
      if (draft) return;
      const entries = [...mounted.values()];
      const count = entries.length;
      if (!count) {
        status.textContent = "导入管网后可查看三维和查询属性。";
        return;
      }
      const pending = entries.filter((entry) => !entry.counts).length;
      const missing = entries.filter((entry) => entry.counts?.terrainMissing).length;
      status.textContent = `管网图层 ${count}` + (pending ? ` · ${pending} 个图层正在定位` : "") +
        (missing ? `。有 ${missing} 个图层缺少部分地形高程，受影响的要素暂以平面虚线或点显示。` : "");
    }

    function pipelineSummaries() {
      const groups = new Map(app.listLayerGroups?.().map((group) => [group.id, group]));
      return listLayers().map((summary) => {
        let groupId = mounted.get(summary.id)?.layer.groupId;
        if (!groupId || !groups.size) return summary;
        let { visible, opacity } = summary;
        const visited = new Set<string>();
        while (groupId && !visited.has(groupId)) {
          visited.add(groupId);
          const group = groups.get(groupId);
          if (!group) break;
          visible &&= group.visible;
          opacity *= group.opacity;
          groupId = group.parentId ?? undefined;
        }
        return { ...summary, visible, opacity };
      });
    }

    function visibleLayers(summaries = pipelineSummaries()) {
      return new Set(summaries.filter((layer) => layer.visible && layer.opacity > 0).map((layer) => layer.id));
    }

    function syncLayers() {
      const summaries = pipelineSummaries();
      renderer.sync(summaries);
      analysis.invalidateSection();
      const visible = visibleLayers(summaries);
      query.prune(({ layerId, feature }) => visible.has(layerId) && !!mounted.get(layerId)?.features.includes(feature));
      syncScene();
    }

    function restore(preferred = layers.value, reset = false) {
      if (!live) return;
      const projectLayers = snapshot().layers;
      const pipelineLayers = projectLayers.filter((layer) => layer.metadata.sourceKind === id);
      const ids = new Set(pipelineLayers.map((layer) => layer.id));
      for (const key of mounted.keys()) {
        if (ids.has(key)) continue;
        renderer.remove(key);
        mounted.delete(key);
      }
      const summaries = new Map(listLayers().map((summary) => [summary.id, summary]));
      for (const layer of pipelineLayers) {
        const previous = mounted.get(layer.id);
        const hasSameData = previous?.layer.geojson === layer.geojson && !!layer.geojson;
        const features = previous && hasSameData ? previous.features
          : (layer.geojson?.features ?? app.getLayerFeatures?.(layer.id) ?? []).filter(isNetworkFeature);
        const fields = features === previous?.features ? previous.fields
          : new Set(features.flatMap((feature) => Object.keys(feature.properties ?? {})));
        const legacy = layer.metadata.pipelineDisplay === undefined && layer.metadata.pipelineEllipsoidHeights === true;
        const config = readDisplay(layer.metadata.pipelineDisplay, fields, legacy, isStandardNetwork(features));
        if (previous && !reset && (features === previous.features ||
            (features.length === previous.features.length && features.every((feature, index) => feature === previous.features[index]))) &&
            JSON.stringify(previous.display) === JSON.stringify(config)) {
          previous.layer = layer;
          continue;
        }
        const entry: LayerEntry = { layer, features, fields, display: config };
        mounted.set(layer.id, entry);
        void renderer.add(layer.id, features, config, summaries.get(layer.id)).then((counts) => {
          if (!live || mounted.get(layer.id) !== entry) return;
          entry.counts = counts;
          analysis.invalidateSection();
          if (layer.id === layers.value && !draft) showEditor();
          syncScene();
          updateStatus();
        }).catch((error: unknown) => {
          if (!live || mounted.get(layer.id) !== entry) return;
          status.textContent = `${layer.name}：${describeError(error)}`;
        });
      }
      setLayerChoices(preferred, projectLayers);
      syncLayers();
      showEditor();
      updateStatus();
    }

    function cancelDraft() {
      fileReadGeneration++;
      draft = undefined;
      file.value = "";
      file.disabled = false;
      panel.importStatus.textContent = IMPORT_PROMPT;
      showEditor();
      updateStatus();
    }

    function previewDraft(label: string, data: ReturnType<typeof parseNetwork>) {
      draft = {
        name: label, data,
        fields: new Set(data.features.flatMap((feature) => Object.keys(feature.properties ?? {}))),
        lines: data.features.filter((feature) => feature.geometry.type !== "Point").length,
        standard: isStandardNetwork(data.features),
      };
      panel.importStatus.textContent = "已读取数据，请确认显示方式并导入。";
      status.textContent = "";
      showEditor();
    }

    layers.onchange = () => {
      selectedLayerId = layers.value;
      cancelDraft();
    };
    panel.cancel.onclick = cancelDraft;
    sourceLayer.onchange = () => { panel.useLayer.disabled = !sourceLayer.value; };
    panel.useLayer.onclick = () => {
      const layer = snapshot().layers.find((entry) => entry.id === sourceLayer.value);
      if (!layer || layer.metadata.sourceKind === id) return;
      cancelDraft();
      try {
        const features = layer.geojson?.features ?? app.getLayerFeatures?.(layer.id) ?? [];
        previewDraft(`${layer.name}（管网）`, networkCollection(features));
      } catch (error) {
        panel.importStatus.textContent = describeError(error);
      }
    };
    file.onchange = async () => {
      const selection = file.files?.[0];
      if (!selection) return;
      cancelDraft();
      const generation = fileReadGeneration;
      file.disabled = true;
      panel.importStatus.textContent = `正在读取 ${selection.name}…`;
      try {
        const data = parseNetwork(await selection.text());
        if (live && generation === fileReadGeneration) previewDraft(selection.name.replace(/\.(geojson|json)$/i, ""), data);
      } catch (error) {
        if (live && generation === fileReadGeneration) {
          panel.importStatus.textContent = `${selection.name}：${describeError(error)}`;
        }
      } finally {
        if (generation === fileReadGeneration) file.disabled = false;
      }
    };

    display.form.onsubmit = (event) => {
      event.preventDefault();
      const pending = draft;
      const current = mounted.get(layers.value);
      const fields = pending?.fields ?? current?.fields;
      if (!fields) return;
      const config = display.read(fields, pending ? pending.standard : isStandardNetwork(current!.features));
      const hasPipes = pending ? pending.lines > 0 : current!.features.some((feature) => feature.geometry.type !== "Point");
      if (config.mode === "volume" && hasPipes &&
          (config.zMode === "unknown" || config.diameterKind === "unknown")) {
        const feedback = pending ? panel.importStatus : status;
        feedback.textContent = "请确认 Z 含义和管径含义，或选择二维平面。";
        return;
      }
      const key = pending ? crypto.randomUUID() : current!.layer.id;
      try {
        registerLayer({
          id: key,
          name: pending?.name ?? current!.layer.name,
          geojson: pending?.data,
          source: pending ? undefined : current!.layer.source,
          nativeLayerIds: [],
          style: vectorStyle,
          metadata: { sourceKind: id, pipelineDisplay: config },
        });
      } catch (error) {
        const feedback = pending ? panel.importStatus : status;
        feedback.textContent = describeError(error);
        return;
      }
      draft = undefined;
      if (pending) panel.importStatus.textContent = `已导入 ${pending.name}，共 ${pending.data.features.length} 个要素。`;
      restore(key);
      if (pending) locate(pending.data.features.flatMap(positions));
    };

    function suspendPanel() {
      panelVisible = false;
      renderer.setPicking(false);
      analysis.pause();
      syncTerrain(false);
    }
    const unregister = app.registerRightPanel({
      id, title: "管线三维分析", defaultWidth: 350,
      onCollapse: suspendPanel,
      onClose() {
        panelMounted = false;
        suspendPanel();
      },
      render(container) {
        container.append(panel.root);
        panelMounted = true;
        syncScene();
        return () => {
          panelMounted = false;
          panel.root.remove();
          suspendPanel();
        };
      },
    });
    const unregisterMenu = app.registerMenuContribution?.({
      id, menu: "controls",
      items: [{ id: "open", label: "打开管线三维分析", onSelect: () => { app.openRightPanel?.(id); } }],
    });
    const stopLayers = app.onLayersChanged?.(() => restore());
    const stopTerrain = scene.terrainProviderChanged.addEventListener(() => {
      analysis.terrainChanged();
      if (mounted.size) restore(layers.value, true);
    });
    const timer = window.setInterval(syncLayers, 250);
    refreshProject = () => {
      openedInProject = false;
      terrainSession = false;
      terrainRequest = undefined;
      cancelDraft();
      query.clear();
      analysis.reset();
      clearance.reset();
      panel.show("data");
      restore(selectedLayerId, true);
      restoreGround();
    };
    dispose = () => {
      live = false;
      window.clearInterval(timer);
      stopLayers?.();
      stopTerrain();
      stopMorph();
      stopMorphStart();
      stopMapTool?.();
      unregisterMenu?.();
      unregister();
      analysis.dispose();
      clearance.dispose();
      ground.restore();
      renderer.dispose();
    };
    restoreGround();
    restore(selectedLayerId);
    return true;
  },
  deactivate() {
    refreshProject = undefined;
    dispose?.();
    dispose = undefined;
  },
};

export default plugin;
