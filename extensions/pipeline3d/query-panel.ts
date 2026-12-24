import type { PipelineSelection } from "./cesium";
import { featureLabel } from "./data";
import type { createPipelinePanel } from "./panel";

const summaryFields = [
  ["类型", ["utility_label_zh", "utility_type", "pipeline_type", "pipe_type", "node_type", "point_type", "type"]],
  ["外径（毫米）", ["outer_diameter_mm"]],
  ["埋深（米）", ["burial_depth_m", "depth_m"]],
  ["起点覆土（米）", ["cover_depth_start_m"]],
  ["终点覆土（米）", ["cover_depth_end_m"]],
  ["权属", ["owner", "ownership"]],
  ["建设年份", ["install_year", "year"]],
] as const;

function attributes(target: HTMLElement, rows: [string, unknown][]) {
  const fragment = document.createDocumentFragment();
  for (const [label, value] of rows) {
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
    fragment.append(term, detail);
  }
  target.replaceChildren(fragment);
}

export function createQueryPanel(
  panel: ReturnType<typeof createPipelinePanel>,
  search: (term: string) => PipelineSelection[],
  layerName: (id: string) => string,
  highlight: (selection: PipelineSelection | undefined) => void,
  locate: (selection: PipelineSelection) => void,
) {
  const input = panel.find<HTMLInputElement>("[data-search]");
  const results = panel.find<HTMLSelectElement>("[data-results]");
  const button = panel.find<HTMLButtonElement>("[data-locate]");
  const details = panel.find("[data-attributes]");
  const hint = panel.find("[data-query-hint]");
  const comparison = panel.find("[data-clearance-actions]");
  const comparisonStatus = panel.find("[data-clearance-query-status]");
  let candidates: PipelineSelection[] = [];
  let selected: PipelineSelection | undefined;

  function choose(candidate: PipelineSelection | undefined) {
    selected = candidate;
    highlight(candidate);
    button.disabled = details.hidden = !candidate;
    comparison.hidden = !candidate || candidate.feature.geometry.type === "Point";
    comparisonStatus.hidden = true;
    if (!candidate) return;
    const { feature, layerId } = candidate;
    const properties = feature.properties ?? {};
    panel.find("[data-feature-title]").textContent = featureLabel(feature);
    const rows: [string, unknown][] = [["图层", layerName(layerId)]];
    if (properties.width_mm != null && properties.height_mm != null) {
      rows.push(["宽 × 高（毫米）", `${properties.width_mm} × ${properties.height_mm}`]);
    }
    for (const [label, keys] of summaryFields) {
      const key = keys.find((field) => properties[field] != null && properties[field] !== "");
      if (key) rows.push([label, properties[key]]);
    }
    attributes(panel.find("[data-summary]"), rows);
    attributes(panel.find("[data-raw]"), Object.entries(properties));
  }

  function show(items: PipelineSelection[], message: string, selectFirst = false) {
    candidates = items;
    const options = items.map(({ feature, layerId }, index) =>
      new Option(`${featureLabel(feature)} · ${layerName(layerId)}`, String(index)));
    results.replaceChildren(new Option("选择要素", ""), ...options);
    results.disabled = !items.length;
    results.value = selectFirst && items.length ? "0" : "";
    hint.textContent = message;
    choose(selectFirst ? items[0] : undefined);
  }

  results.onchange = () => choose(results.value === "" ? undefined : candidates[Number(results.value)]);
  button.onclick = () => { if (selected) locate(selected); };
  input.oninput = () => {
    const term = input.value.trim().toLowerCase();
    const matches = term ? search(term) : [];
    show(matches, term ? (matches.length ? "选择匹配要素查看属性。" : "可见管网中没有匹配项。")
      : "单击地图上的管线或管点查看属性。", matches.length === 1);
  };
  return {
    selected: () => selected,
    pick(items: PipelineSelection[]) {
      input.value = "";
      panel.show("query");
      show(items, items.length > 1 ? `当前位置有 ${items.length} 个可选要素。` : "已选中地图要素。", true);
    },
    prune(keep: (candidate: PipelineSelection) => boolean) {
      const remaining = candidates.filter(keep);
      if (remaining.length === candidates.length) return;
      const previous = selected;
      show(remaining, remaining.length ? "选择要素查看属性。" : "单击地图上的管线或管点查看属性。");
      if (!previous) return;
      const index = remaining.indexOf(previous);
      if (index >= 0) {
        results.value = String(index);
        choose(previous);
      }
    },
    clear() {
      input.value = "";
      show([], "单击地图上的管线或管点查看属性。");
    },
  };
}
