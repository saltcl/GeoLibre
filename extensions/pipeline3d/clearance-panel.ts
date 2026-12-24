import type { GeoLibreAppAPI } from "@geolibre/plugins";
import type { mountPipes, PipelineSelection } from "./cesium";
import { pipeClearance, type ClearanceLocation, type PipePosition } from "./clearance";
import { featureLabel } from "./data";
import type { createPipelinePanel } from "./panel";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;
const prompt = "在「查询」中分别指定管线 A 和 B。";
const metrics = [
  { key: "horizontal", label: "最小水平净距" },
  { key: "vertical", label: "最小垂直净距" },
  { key: "spatial", label: "最小三维包络间距" },
] as const;
const collisionText = { clear: "未发现包络相交", contact: "包络接触或重叠", possible: "矩形外接包络相交，需复核" };

export function mountClearance(
  { Cesium: C, scene, viewer, camera, requestRender }: SceneHandle,
  panel: ReturnType<typeof createPipelinePanel>,
  renderer: ReturnType<typeof mountPipes>,
  selected: () => PipelineSelection | undefined,
  layerName: (id: string) => string,
) {
  const queryStatus = panel.find("[data-clearance-query-status]");
  const status = panel.find("[data-clearance-status]");
  const labelA = panel.find("[data-clearance-a]");
  const labelB = panel.find("[data-clearance-b]");
  const compare = panel.find<HTMLButtonElement>("[data-compare-pipes]");
  const clear = panel.find<HTMLButtonElement>("[data-clear-comparison]");
  const output = panel.find("[data-clearance-output]");
  const values = panel.find("[data-clearance-values]");
  const method = panel.find("[data-clearance-method]");
  const metric = panel.find<HTMLSelectElement>("[data-clearance-metric]");
  const locate = panel.find<HTMLButtonElement>("[data-clearance-locate]");
  const source = new C.CustomDataSource("Pipeline clearance");
  let attached: Promise<unknown> | undefined;
  let disposed = false;
  let a: PipelineSelection | undefined;
  let b: PipelineSelection | undefined;
  let result: ReturnType<typeof pipeClearance> | undefined;
  let resultPaths: (readonly PipePosition[])[] = [];
  let revision = renderer.sectionRevision();

  function displayName(selection: PipelineSelection | undefined) {
    return selection ? `${featureLabel(selection.feature)} · ${layerName(selection.layerId)}` : "未选择";
  }

  function syncChoices() {
    labelA.textContent = displayName(a);
    labelB.textContent = displayName(b);
    compare.disabled = !a || !b;
    clear.hidden = !a && !b;
  }

  function clearResult() {
    result = undefined;
    resultPaths = [];
    output.hidden = true;
    if (source.entities.values.length) {
      source.entities.removeAll();
      requestRender();
    }
  }

  function reset() {
    a = b = undefined;
    queryStatus.hidden = true;
    status.textContent = prompt;
    clearResult();
    syncChoices();
  }

  function assign(slot: "A" | "B") {
    const selection = selected();
    if (!selection || !renderer.pipeSections(selection, true).length) {
      queryStatus.textContent = "请选中所有管段均已生成三维管体的管线。";
    } else {
      const other = slot === "A" ? b : a;
      if (other?.layerId === selection.layerId && other.feature === selection.feature) {
        queryStatus.textContent = "请为 A、B 选择两条不同的管线。";
      } else {
        if (slot === "A") a = selection;
        else b = selection;
        clearResult();
        syncChoices();
        status.textContent = a && b ? "已选两条管线，可以计算。" : prompt;
        queryStatus.textContent = `已设为管线 ${slot}。${a && b ? "转到「分析」计算净距。" : "继续选择另一条管线。"}`;
      }
    }
    queryStatus.hidden = false;
  }

  function selectedLocation() {
    const choice = metrics.find(({ key }) => key === metric.value);
    return choice && result?.[choice.key];
  }

  function world(location: ClearanceLocation) {
    return [location.a, location.b].map((point) => C.Cartesian3.fromDegrees(...point));
  }

  function mark() {
    const location = selectedLocation();
    if (!location) return;
    attached ??= viewer.dataSources.add(source).then(() => {
      if (viewer.isDestroyed()) return;
      if (disposed) viewer.dataSources.remove(source);
      else requestRender();
    });
    const points = world(location);
    const distance = C.Cartesian3.distance(points[0], points[1]);
    source.entities.removeAll();
    const colors = [C.Color.CYAN, C.Color.ORANGE];
    for (const [index, point] of points.entries()) {
      source.entities.add({ position: point, point: {
        pixelSize: 9, color: colors[index], outlineColor: C.Color.BLACK, outlineWidth: 1,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      } });
    }
    if (distance > 0.001) {
      source.entities.add({ polyline: {
        positions: points, arcType: C.ArcType.NONE, width: 3,
        material: new C.PolylineDashMaterialProperty({ color: C.Color.YELLOW }),
        depthFailMaterial: new C.PolylineDashMaterialProperty({ color: C.Color.YELLOW }),
      } });
    }
    requestRender();
  }

  function showResult(next: ReturnType<typeof pipeClearance>, rectangular: boolean, displayDiameter: boolean) {
    values.replaceChildren();
    const rows = metrics.map(({ key, label }) => {
      const location = next[key];
      if (!location) return [label, "无中心线平面交点"];
      const gap = Math.abs(location.gap) < 0.0005 ? 0 : location.gap;
      return [label, `${gap.toFixed(3)} 米`];
    });
    rows.push(["三维碰撞初筛", collisionText[next.collision]]);
    for (const [label, value] of rows) {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = value;
      values.append(term, detail);
    }
    metric.replaceChildren(...metrics.filter(({ key }) => next[key]).map(({ key, label }) => new Option(label, key)));
    metric.value = "spatial";
    method.textContent = "负值表示投影或包络重叠。垂直净距在中心线平面交点计算。地图标记对应两条中心线的计算位置。" +
      (rectangular ? " 矩形断面采用内接与外接包络进行三维碰撞初筛。" : " 三维初筛使用圆管中心线与半径包络，端部和弯头需复核。") +
      (displayDiameter ? " 有管线使用显示直径，请确认实际外径后再作工程判断。" : "");
    output.hidden = false;
    mark();
  }

  panel.find<HTMLButtonElement>("[data-pipe-a]").onclick = () => assign("A");
  panel.find<HTMLButtonElement>("[data-pipe-b]").onclick = () => assign("B");
  clear.onclick = reset;
  metric.onchange = mark;
  locate.onclick = () => {
    const location = selectedLocation();
    if (!location || scene.mode !== C.SceneMode.SCENE3D) return;
    const sphere = C.BoundingSphere.fromPoints(world(location));
    camera.flyToBoundingSphere(sphere, { duration: 0,
      offset: new C.HeadingPitchRange(camera.heading, -0.65, Math.max(12, sphere.radius * 5)),
    });
    requestRender();
  };
  compare.onclick = () => {
    clearResult();
    if (!a || !b) return;
    const first = renderer.pipeSections(a, true);
    const second = renderer.pipeSections(b, true);
    if (!first.length || !second.length) {
      status.textContent = "两条管线都需要可用的三维中心线和管径。";
      return;
    }
    try {
      const next = pipeClearance(C, first, second);
      const pipes = [...first, ...second];
      result = next;
      resultPaths = pipes.map((pipe) => pipe.positions);
      status.textContent = "已完成净距和三维碰撞初筛。";
      showResult(next, pipes.some((pipe) => pipe.halfWidth !== undefined), pipes.some((pipe) => pipe.displayDiameter));
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  };

  return {
    reset,
    sync() {
      const is3D = scene.mode === C.SceneMode.SCENE3D;
      locate.disabled = !is3D;
      if (source.show !== is3D) {
        source.show = is3D;
        if (attached) requestRender();
      }
      const current = renderer.sectionRevision();
      if (revision === current) return;
      revision = current;
      if (!result || !a || !b) return;
      const paths = [...renderer.pipeSections(a, true), ...renderer.pipeSections(b, true)].map((pipe) => pipe.positions);
      if (paths.length === resultPaths.length && paths.every((path, index) => path === resultPaths[index])) return;
      clearResult();
      syncChoices();
      status.textContent = "管线显示或高程已变化，请重新计算。";
    },
    dispose() {
      disposed = true;
      if (attached && !viewer.isDestroyed()) viewer.dataSources.remove(source);
    },
  };
}
