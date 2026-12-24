import type { GeoLibreAppAPI } from "@geolibre/plugins";
import type { mountPipes, PipelineSelection } from "./cesium";
import { mountExcavation } from "./excavation";
import type { createPipelinePanel } from "./panel";
import { showSection } from "./section-result";
import { crossSection, longitudinalSection, type LonLat } from "./sections";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;
type Tool = "excavation" | "cross";
const excavationPrompt = "在地图上点选矩形的两个对角。";
const sectionPrompt = "纵断面使用「查询」中选中的管线。";

export function mountAnalysis(
  handle: SceneHandle,
  panel: ReturnType<typeof createPipelinePanel>,
  renderer: ReturnType<typeof mountPipes>,
  selected: () => PipelineSelection | undefined,
  canInteract: () => boolean,
) {
  const { Cesium: C, scene, viewer, requestRender } = handle;
  const excavation = mountExcavation(handle);
  const depth = panel.find<HTMLInputElement>("[data-excavation-depth]");
  const clearExcavation = panel.find<HTMLButtonElement>("[data-clear-excavation]");
  const excavationStatus = panel.find("[data-excavation-status]");
  const sectionStatus = panel.find("[data-section-status]");
  const output = panel.find("[data-section-result]");
  const cancel = panel.find<HTMLButtonElement>("[data-cancel-analysis]");
  const clearResult = panel.find<HTMLButtonElement>("[data-clear-section]");
  const source = new C.CustomDataSource("Pipeline sections");
  let attached: Promise<unknown> | undefined;
  let disposed = false;
  let handler: InstanceType<typeof C.ScreenSpaceEventHandler> | undefined;
  let tool: Tool | undefined;
  let start: LonLat | undefined;
  let request = 0;
  let sampling = false;
  let resultPipes: ReturnType<typeof renderer.pipeSections> = [];
  let resultRevision = renderer.sectionRevision();
  let usesAllPipes = false;
  let exaggeration = scene.verticalExaggeration;
  let exaggerationOrigin = scene.verticalExaggerationRelativeHeight;

  function attach() {
    attached ??= viewer.dataSources.add(source).then(() => {
      if (viewer.isDestroyed()) return;
      if (disposed) viewer.dataSources.remove(source);
      else requestRender();
    });
  }

  function report(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  function stop(message?: string) {
    if (tool && message) (tool === "excavation" ? excavationStatus : sectionStatus).textContent = message;
    tool = undefined;
    start = undefined;
    handler?.destroy();
    handler = undefined;
    cancel.hidden = true;
    if (source.entities.removeById("section-start")) requestRender();
  }

  function pause() {
    stop("已取消选点。");
    if (sampling) {
      request++;
      sampling = false;
      excavation.cancelPending();
      excavationStatus.textContent = "已取消本次开挖。";
    }
  }

  function clearSection() {
    resultPipes = [];
    usesAllPipes = false;
    clearResult.hidden = true;
    output.replaceChildren();
    output.hidden = true;
    if (source.entities.removeById("section-line")) requestRender();
  }

  function recordLine(positions: readonly LonLat[]) {
    attach();
    source.entities.removeById("section-line");
    source.entities.add({ id: "section-line", polyline: {
      positions: positions.map(([lon, lat]) => C.Cartesian3.fromDegrees(lon, lat)),
      clampToGround: true, width: 3,
      material: new C.PolylineDashMaterialProperty({ color: C.Color.CYAN }),
    } });
    requestRender();
  }

  function clickedGround(position: InstanceType<typeof C.Cartesian2>): LonLat | undefined {
    const ray = scene.camera.getPickRay(position);
    if (!ray) return;
    const point = scene.globe?.pick(ray, scene) ?? scene.camera.pickEllipsoid(position, scene.globe?.ellipsoid);
    if (!point) return;
    const location = C.Cartographic.fromCartesian(point);
    if (location) return [C.Math.toDegrees(location.longitude), C.Math.toDegrees(location.latitude)];
  }

  function applyExcavation(from: LonLat, to: LonLat) {
    const current = ++request;
    sampling = true;
    cancel.hidden = false;
    cancel.textContent = "取消开挖";
    excavationStatus.textContent = "正在采样开挖边界地形…";
    const value = depth.valueAsNumber;
    void excavation.apply(from, to, value).then((applied) => {
      if (request !== current || !applied) return;
      clearExcavation.disabled = false;
      excavationStatus.textContent = `已开挖。坑底位于边界最低处下方 ${value} 米。`;
    }).catch((error: unknown) => {
      if (request === current) excavationStatus.textContent = report(error);
    }).finally(() => {
      if (request === current) {
        sampling = false;
        cancel.hidden = true;
      }
    });
  }

  function applyCrossSection(from: LonLat, to: LonLat) {
    clearSection();
    try {
      const pipes = renderer.pipeSections();
      const result = crossSection(C, from, to, pipes);
      recordLine([from, to]);
      resultPipes = pipes;
      resultRevision = renderer.sectionRevision();
      usesAllPipes = true;
      clearResult.hidden = false;
      showSection(output, result.rows, result.length, false);
      sectionStatus.textContent = `横断面 ${result.length.toFixed(2)} 米，穿过 ${result.rows.length} 处管线。` +
        (result.overlaps ? ` ${result.overlaps} 个管段与断面线重合，请调整断面方向。` : "") +
        (result.rows.length ? " 高程为 WGS84 椭球高，尺寸为映射后的管径。" : "");
    } catch (error) {
      sectionStatus.textContent = report(error);
    }
  }

  function begin(next: Tool) {
    pause();
    const status = next === "excavation" ? excavationStatus : sectionStatus;
    if (!canInteract()) {
      status.textContent = "请先结束当前地图工具。";
      return;
    }
    const message = next === "excavation" ? excavation.unavailable()
      : renderer.pipeSections().length ? undefined : "请先显示一个已生成三维管体的管线图层。";
    if (message) {
      status.textContent = message;
      return;
    }
    tool = next;
    cancel.hidden = false;
    cancel.textContent = "取消选点";
    status.textContent = next === "excavation" ? "请单击开挖矩形的第一个角。" : "请单击横断面线的起点。";
    handler = new C.ScreenSpaceEventHandler(handle.canvas);
    handler.setInputAction(({ position }: { position: InstanceType<typeof C.Cartesian2> }) => {
      if (!canInteract()) { pause(); return; }
      const point = clickedGround(position);
      if (!point) { status.textContent = "未拾取到地面，请在地图上重新选点。"; return; }
      if (!start) {
        start = point;
        attach();
        source.entities.add({ id: "section-start", position: C.Cartesian3.fromDegrees(...point), point: {
          heightReference: C.HeightReference.CLAMP_TO_GROUND, pixelSize: 9, color: C.Color.CYAN,
          outlineColor: C.Color.BLACK, outlineWidth: 1,
        } });
        requestRender();
        status.textContent = next === "excavation" ? "请单击矩形的另一个角。" : "请单击横断面线的终点。";
        return;
      }
      const from = start;
      stop();
      if (next === "excavation") applyExcavation(from, point);
      else applyCrossSection(from, point);
    }, C.ScreenSpaceEventType.LEFT_CLICK);
  }

  panel.find<HTMLButtonElement>("[data-excavate]").onclick = () => begin("excavation");
  panel.find<HTMLButtonElement>("[data-cross-section]").onclick = () => begin("cross");
  clearResult.onclick = () => {
    if (tool === "cross") pause();
    clearSection();
    sectionStatus.textContent = sectionPrompt;
  };
  cancel.onclick = pause;
  clearExcavation.onclick = () => {
    pause();
    excavation.clear();
    clearExcavation.disabled = true;
    excavationStatus.textContent = "已清除开挖。";
  };
  panel.find<HTMLButtonElement>("[data-long-section]").onclick = () => {
    pause();
    clearSection();
    const selection = selected();
    const pipes = selection ? renderer.pipeSections(selection) : [];
    if (!pipes.length) {
      sectionStatus.textContent = "请先在「查询」中选择一条已生成三维管体的管线。";
      return;
    }
    let length = 0;
    for (const [index, pipe] of pipes.entries()) {
      const profile = longitudinalSection(C, pipe);
      length += profile.length;
      const segment = document.createElement("section");
      if (pipes.length > 1) {
        const title = document.createElement("h4");
        title.textContent = `管段 ${index + 1}`;
        output.append(title);
      }
      segment.className = "pipeline-grid";
      // The canvas uses the panel's computed foreground color.
      output.append(segment);
      output.hidden = false;
      showSection(segment, profile.rows, profile.length, true);
    }
    resultPipes = pipes;
    resultRevision = renderer.sectionRevision();
    clearResult.hidden = false;
    sectionStatus.textContent = `纵断面 ${length.toFixed(2)} 米。高程为 WGS84 椭球高，尺寸为映射后的管径。`;
  };

  function terrainChanged() {
    const hadExcavation = sampling || tool === "excavation" || !clearExcavation.disabled;
    pause();
    excavation.clear();
    clearExcavation.disabled = true;
    if (hadExcavation) excavationStatus.textContent = "地形已变化，请重新选择开挖范围。";
  }

  return {
    pause,
    sync(enabled: boolean) {
      if (exaggeration !== scene.verticalExaggeration || exaggerationOrigin !== scene.verticalExaggerationRelativeHeight) {
        exaggeration = scene.verticalExaggeration;
        exaggerationOrigin = scene.verticalExaggerationRelativeHeight;
        if (sampling || !clearExcavation.disabled) terrainChanged();
      }
      excavation.sync(enabled);
    },
    invalidateSection() {
      const revision = renderer.sectionRevision();
      if (clearResult.hidden || revision === resultRevision) return;
      resultRevision = revision;
      // Layer sync runs regularly, including when a group is hidden or a pipe is rebuilt.
      const positions = new Set(renderer.pipeSections().map((pipe) => pipe.positions));
      if ((!usesAllPipes || positions.size === resultPipes.length) &&
          resultPipes.every((pipe) => positions.has(pipe.positions))) return;
      clearSection();
      sectionStatus.textContent = "管网显示或高程已变化，请重新生成断面。";
    },
    terrainChanged,
    reset() {
      pause();
      excavation.clear();
      clearExcavation.disabled = true;
      excavationStatus.textContent = excavationPrompt;
      sectionStatus.textContent = sectionPrompt;
      clearSection();
    },
    dispose() {
      disposed = true;
      pause();
      excavation.dispose();
      if (attached && !viewer.isDestroyed()) viewer.dataSources.remove(source);
    },
  };
}
