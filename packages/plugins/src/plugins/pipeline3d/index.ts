/**
 * Pipeline3D Plugin - 管网三维展示与分析插件
 *
 * 功能：
 * - 加载PostGIS中的LINESTRING Z管线数据
 * - 使用deck.gl (MapLibre) 或 CesiumJS 进行三维渲染
 * - 提供管线样式配置（颜色、粗细映射）
 * - 空间分析功能（净距、交叉检测、剖面分析）
 */

import type { GeoLibreAppAPI, GeoLibrePlugin } from "../../types";
import type { Pipeline3DState, StyleConfig } from "./types";
import { TEST_PIPELINES } from "./test-data";
import { createPipelineLayers } from "./renderer";
import { renderPipelinesInCesium, clearPipelinesInCesium } from "./cesium-renderer";
import { setSharedDeckLayers } from "../shared-deck-overlay";

export const PIPELINE3D_PLUGIN_ID = "geolibre-pipeline3d";
const PLUGIN_ID = PIPELINE3D_PLUGIN_ID;
const PANEL_ID = "pipeline3d-panel";

let deckGL: Awaited<ReturnType<NonNullable<GeoLibreAppAPI["getDeckGL"]>>> | null = null;
let cesiumScene: any = null; // CesiumSceneHandle
let cesiumEntities: any[] = [];
let currentEngine: "maplibre" | "cesium" | null = null;

let currentState: Pipeline3DState = {
  styleConfig: {
    colorBy: "type",
    sizeBy: "diameter",
    pipeShape: "round", // 默认圆管
    opacity: 0.8,
    showLabels: false,
    showNodes: false,
  },
  loadedLayers: [],
};

/**
 * 创建控制面板HTML
 */
function createPanelHTML(): HTMLElement {
  const container = document.createElement("div");
  container.className = "pipeline3d-panel";
  container.style.cssText = `
    padding: 16px;
    font-family: system-ui, -apple-system, sans-serif;
    color: #333;
  `;

  container.innerHTML = `
    <style>
      .pipeline3d-section {
        margin-bottom: 20px;
      }
      .pipeline3d-section h3 {
        font-size: 14px;
        font-weight: 600;
        margin: 0 0 12px 0;
        color: #1a1a1a;
      }
      .pipeline3d-label {
        display: block;
        font-size: 13px;
        margin-bottom: 8px;
        color: #666;
      }
      .pipeline3d-select {
        width: 100%;
        padding: 6px 8px;
        border: 1px solid #d1d5db;
        border-radius: 4px;
        font-size: 13px;
        margin-bottom: 12px;
      }
      .pipeline3d-button {
        width: 100%;
        padding: 8px 16px;
        background: #3b82f6;
        color: white;
        border: none;
        border-radius: 4px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        margin-bottom: 8px;
      }
      .pipeline3d-button:hover {
        background: #2563eb;
      }
      .pipeline3d-button.secondary {
        background: #6b7280;
      }
      .pipeline3d-button.secondary:hover {
        background: #4b5563;
      }
      .pipeline3d-info {
        padding: 12px;
        background: #f3f4f6;
        border-radius: 4px;
        font-size: 12px;
        color: #6b7280;
        line-height: 1.5;
      }
      .pipeline3d-engine-info {
        padding: 8px 12px;
        background: #dbeafe;
        border-left: 3px solid #3b82f6;
        border-radius: 4px;
        font-size: 12px;
        color: #1e40af;
        margin-bottom: 12px;
      }
    </style>

    <div class="pipeline3d-section">
      <div class="pipeline3d-engine-info" id="engine-info">
        🎮 当前引擎：检测中...
      </div>
    </div>

    <div class="pipeline3d-section">
      <h3>🗺️ 数据加载</h3>
      <button class="pipeline3d-button" id="load-test-data">加载测试数据</button>
      <div class="pipeline3d-info">
        当前版本使用内置测试数据（北京市区模拟管线）
        <br><br>
        包含：给水、污水、燃气、电力管线
      </div>
    </div>

    <div class="pipeline3d-section">
      <h3>🎨 样式配置</h3>

      <label class="pipeline3d-label">
        管道形状
        <select class="pipeline3d-select" id="pipe-shape">
          <option value="round">圆管</option>
          <option value="square">方管</option>
        </select>
      </label>

      <label class="pipeline3d-label">
        颜色映射
        <select class="pipeline3d-select" id="color-by">
          <option value="type">按管线类型</option>
          <option value="material">按材质</option>
          <option value="depth">按埋深</option>
          <option value="diameter">按管径</option>
        </select>
      </label>

      <label class="pipeline3d-label">
        粗细映射
        <select class="pipeline3d-select" id="size-by">
          <option value="diameter">按管径</option>
          <option value="fixed">固定粗细</option>
        </select>
      </label>

      <button class="pipeline3d-button" id="apply-style">应用样式</button>
    </div>

    <div class="pipeline3d-section">
      <h3>🔧 分析工具</h3>
      <button class="pipeline3d-button secondary" id="clearance-analysis" disabled>净距分析 (开发中)</button>
      <button class="pipeline3d-button secondary" id="intersection-analysis" disabled>交叉检测 (开发中)</button>
      <button class="pipeline3d-button secondary" id="profile-analysis" disabled>剖面分析 (开发中)</button>
    </div>

    <div class="pipeline3d-section">
      <h3>ℹ️ 状态</h3>
      <div class="pipeline3d-info" id="status-info">
        未加载数据
      </div>
    </div>
  `;

  return container;
}

/**
 * 绑定面板事件
 */
function bindPanelEvents(container: HTMLElement, app: GeoLibreAppAPI): void {
  const loadButton = container.querySelector("#load-test-data") as HTMLButtonElement;
  const applyStyleButton = container.querySelector("#apply-style") as HTMLButtonElement;
  const pipeShapeSelect = container.querySelector("#pipe-shape") as HTMLSelectElement;
  const colorBySelect = container.querySelector("#color-by") as HTMLSelectElement;
  const sizeBySelect = container.querySelector("#size-by") as HTMLSelectElement;
  const statusInfo = container.querySelector("#status-info") as HTMLDivElement;
  const engineInfo = container.querySelector("#engine-info") as HTMLDivElement;

  // 更新引擎信息
  const updateEngineInfo = () => {
    if (currentEngine === "cesium") {
      engineInfo.innerHTML = "🎮 当前引擎：<strong>CesiumJS</strong> (真3D圆柱体)";
      engineInfo.style.background = "#dcfce7";
      engineInfo.style.borderColor = "#16a34a";
      engineInfo.style.color = "#166534";
    } else if (currentEngine === "maplibre") {
      engineInfo.innerHTML = "🎮 当前引擎：<strong>MapLibre</strong> (2.5D渲染)";
    } else {
      engineInfo.innerHTML = "🎮 当前引擎：未知";
    }
  };

  updateEngineInfo();

  // 加载测试数据
  loadButton.addEventListener("click", async () => {
    try {
      loadButton.disabled = true;
      loadButton.textContent = "加载中...";
      statusInfo.textContent = "正在加载管线数据...";

      if (currentEngine === "cesium" && cesiumScene) {
        // Cesium渲染
        clearPipelinesInCesium(cesiumScene, cesiumEntities);
        cesiumEntities = renderPipelinesInCesium(cesiumScene, TEST_PIPELINES, currentState.styleConfig);
        statusInfo.textContent = `✅ 已加载 ${TEST_PIPELINES.length} 条管线 (Cesium真3D圆柱体)`;

        // 飞到管线位置
        if (cesiumEntities.length > 0) {
          cesiumScene.viewer.flyTo(cesiumEntities);
        }
      } else if (currentEngine === "maplibre" && deckGL) {
        // MapLibre + deck.gl渲染
        const layers = createPipelineLayers(deckGL, TEST_PIPELINES, currentState.styleConfig);
        setSharedDeckLayers("pipeline3d", layers);
        statusInfo.textContent = `✅ 已加载 ${TEST_PIPELINES.length} 条管线 (MapLibre 2.5D)`;

        // 缩放到管线范围
        app.fitBounds?.([116.397, 39.908, 116.401, 39.910]);
      } else {
        statusInfo.textContent = "❌ 渲染引擎未初始化";
      }

      loadButton.textContent = "重新加载";
      loadButton.disabled = false;
    } catch (error) {
      console.error("加载管线数据失败:", error);
      statusInfo.textContent = `❌ 加载失败: ${error}`;
      loadButton.disabled = false;
      loadButton.textContent = "加载测试数据";
    }
  });

  // 应用样式
  applyStyleButton.addEventListener("click", () => {
    currentState.styleConfig.pipeShape = pipeShapeSelect.value as StyleConfig["pipeShape"];
    currentState.styleConfig.colorBy = colorBySelect.value as StyleConfig["colorBy"];
    currentState.styleConfig.sizeBy = sizeBySelect.value as StyleConfig["sizeBy"];

    if (currentEngine === "cesium" && cesiumScene) {
      // 重新渲染Cesium管线
      clearPipelinesInCesium(cesiumScene, cesiumEntities);
      cesiumEntities = renderPipelinesInCesium(cesiumScene, TEST_PIPELINES, currentState.styleConfig);
      statusInfo.textContent = `✅ 样式已更新 (Cesium)`;
    } else if (currentEngine === "maplibre" && deckGL) {
      // 重新渲染deck.gl图层
      const layers = createPipelineLayers(deckGL, TEST_PIPELINES, currentState.styleConfig);
      setSharedDeckLayers("pipeline3d", layers);
      statusInfo.textContent = `✅ 样式已更新 (MapLibre)`;
    }
  });
}

/**
 * 插件定义
 */
export const pipeline3dPlugin: GeoLibrePlugin = {
  id: PLUGIN_ID,
  name: "Pipeline 3D",
  version: "0.1.0",
  engines: ["maplibre", "cesium"],

  async activate(app: GeoLibreAppAPI) {
    console.log("[Pipeline3D] 插件激活中...");

    try {
      // 检测当前渲染引擎（优先检测 Cesium）
      const scene = app.getCesiumScene?.();

      if (scene?.primary) {
        currentEngine = "cesium";
        cesiumScene = scene;
        console.log("[Pipeline3D] ✅ 检测到 Cesium 渲染引擎");
        console.log("[Pipeline3D] Cesium Scene:", cesiumScene);
        console.log("[Pipeline3D] Cesium Viewer:", cesiumScene.viewer);
      } else if (app.getDeckGL) {
        currentEngine = "maplibre";
        deckGL = await app.getDeckGL();
        console.log("[Pipeline3D] ✅ 检测到 MapLibre + deck.gl 渲染引擎");
      } else {
        console.error("[Pipeline3D] ❌ 未找到支持的渲染引擎");
        return false;
      }

      console.log("[Pipeline3D] 当前引擎:", currentEngine);

      // 创建控制面板
      const panelContainer = createPanelHTML();
      bindPanelEvents(panelContainer, app);

      // 注册右侧面板
      app.registerRightPanel({
        id: PANEL_ID,
        title: "管网三维分析",
        dock: "replace-style",
        defaultWidth: 320,
        render: (container) => {
          container.appendChild(panelContainer);
          return () => {
            panelContainer.remove();
          };
        },
      });

      // 打开面板
      if (!app.openRightPanel(PANEL_ID)) {
        console.warn("[Pipeline3D] 无法打开面板");
      }

      console.log("[Pipeline3D] 插件激活成功");
      return true;
    } catch (error) {
      console.error("[Pipeline3D] 激活失败:", error);
      return false;
    }
  },

  deactivate(app: GeoLibreAppAPI) {
    console.log("[Pipeline3D] 插件停用");

    // 清理渲染资源
    if (currentEngine === "cesium" && cesiumScene) {
      clearPipelinesInCesium(cesiumScene, cesiumEntities);
      cesiumEntities = [];
    } else if (currentEngine === "maplibre") {
      setSharedDeckLayers("pipeline3d", []);
    }

    // 关闭面板
    app.closeRightPanel?.(PANEL_ID);

    // 重置状态
    deckGL = null;
    cesiumScene = null;
    currentEngine = null;
  },

  getProjectState() {
    return currentState;
  },

  applyProjectState(_app: GeoLibreAppAPI, state: unknown) {
    if (state && typeof state === "object") {
      currentState = { ...currentState, ...(state as Pipeline3DState) };
    }
  },
};
