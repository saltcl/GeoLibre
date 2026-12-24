import { createDisplayForm } from "./display-panel";

type Page = "data" | "query" | "analysis";

export function createPipelinePanel() {
  const root = document.createElement("div");
  root.className = "pipeline-workbench";
  root.innerHTML = `
    <style>
      .pipeline-workbench { display:grid; align-content:start; gap:14px; padding:14px; min-width:0; font-size:13px; }
      .pipeline-workbench [hidden] { display:none !important; }
      .pipeline-workbench h3 { margin:0; font-size:13px; font-weight:650; }
      .pipeline-workbench p { margin:0; overflow-wrap:anywhere; }
      .pipeline-workbench .pipeline-card { display:grid; gap:9px; min-width:0; border:1px solid hsl(var(--border)); border-radius:8px; padding:10px; }
      .pipeline-workbench .pipeline-page { display:grid; gap:12px; min-width:0; }
      .pipeline-workbench .pipeline-grid { display:grid; gap:8px; min-width:0; }
      .pipeline-workbench label:not(.pipeline-inline) { display:grid; gap:4px; min-width:0; }
      .pipeline-workbench .pipeline-inline { display:flex; align-items:center; gap:7px; }
      .pipeline-workbench .pipeline-range { display:grid; grid-template-columns:minmax(0,1fr) 4ch; align-items:center; gap:8px; }
      .pipeline-workbench :is(select,input:not([type=checkbox],[type=range],[type=file]),button) {
        min-width:0; min-height:30px; border:1px solid hsl(var(--border)); border-radius:5px; padding:4px 8px;
        background:hsl(var(--background)); color:hsl(var(--foreground));
      }
      .pipeline-workbench input[type=file] { min-width:0; width:100%; overflow:hidden; }
      .pipeline-workbench button:disabled,.pipeline-workbench select:disabled { opacity:.55; }
      .pipeline-workbench .pipeline-tabs { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px; }
      .pipeline-workbench [data-clearance-actions] { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .pipeline-workbench :is(.pipeline-tabs button[aria-pressed=true], button[type=submit]) {
        background:hsl(var(--primary)); color:hsl(var(--primary-foreground)); border-color:transparent;
      }
      .pipeline-workbench details > summary { cursor:pointer; padding-block:4px; }
      .pipeline-workbench .pipeline-note { color:hsl(var(--muted-foreground)); }
      .pipeline-workbench .pipeline-attributes { margin:0; display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:5px 8px; }
      .pipeline-workbench .pipeline-attributes > * { margin:0; overflow-wrap:anywhere; }
      .pipeline-workbench .pipeline-attributes dt { color:hsl(var(--muted-foreground)); }
      .pipeline-workbench .pipeline-section-table { overflow:auto; max-height:16rem; }
      .pipeline-workbench table { border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums; }
      .pipeline-workbench :is(th,td) { text-align:left; padding:4px 6px; border-bottom:1px solid hsl(var(--border)); }
      .pipeline-workbench canvas { width:100%; height:auto; }
    </style>
    <section class="pipeline-card" aria-label="地下视图">
      <label class="pipeline-inline"><input type="checkbox" data-underground> 开启地下视角</label>
      <label>地面透明度<span class="pipeline-range">
        <input type="range" min="0" max="100" step="1" value="50" data-transparency>
        <output>50%</output>
      </span></label>
      <p class="pipeline-note" data-ground-note></p>
      <p class="pipeline-note" data-terrain-status role="status" hidden></p>
      <button type="button" data-retry-terrain hidden>重试开启地形</button>
    </section>
    <nav class="pipeline-tabs" aria-label="管线工作台">
      <button type="button" data-tab="data" aria-pressed="true">数据</button>
      <button type="button" data-tab="query" aria-pressed="false">查询</button>
      <button type="button" data-tab="analysis" aria-pressed="false">分析</button>
    </nav>
    <section class="pipeline-page" data-page="data" aria-label="管网数据">
      <div class="pipeline-card">
        <h3>添加管网数据</h3>
        <label>选择本地 GeoJSON <input type="file" accept=".geojson,.json,application/geo+json,application/json"></label>
        <p data-import-status class="pipeline-note" role="status">选择文件后，在下方确认导入。</p>
        <details data-existing>
          <summary>从现有图层添加</summary>
          <div class="pipeline-grid">
            <label>源矢量图层 <select data-source-layer></select></label>
            <button type="button" data-use-layer>预览导入</button>
          </div>
        </details>
        <div class="pipeline-grid" data-import-preview hidden></div>
      </div>
      <div class="pipeline-card" data-layer-settings>
        <label>管网图层 <select data-layer></select></label>
        <p data-preview hidden></p>
        <div data-display hidden></div>
        <button type="button" data-focus hidden>近看管体</button>
      </div>
    </section>
    <section class="pipeline-page" data-page="query" aria-label="管网查询" hidden>
      <div class="pipeline-card">
        <p class="pipeline-note" data-query-hint>单击地图上的管线或管点查看属性。</p>
        <label>按编号或名称查找 <input type="search" data-search></label>
        <label>查询结果 <select data-results></select></label>
        <button type="button" data-locate disabled>定位所选</button>
      </div>
      <section class="pipeline-card" data-attributes hidden aria-label="要素属性">
        <h3 data-feature-title></h3>
        <dl class="pipeline-attributes" data-summary></dl>
        <div class="pipeline-tabs" data-clearance-actions hidden>
          <button type="button" data-pipe-a>设为管线 A</button>
          <button type="button" data-pipe-b>设为管线 B</button>
        </div>
        <p data-clearance-query-status class="pipeline-note" role="status" hidden></p>
        <details><summary>原始属性</summary><dl class="pipeline-attributes" data-raw></dl></details>
      </section>
    </section>
    <section class="pipeline-page" data-page="analysis" aria-label="管网分析" hidden>
      <section class="pipeline-card" aria-label="地形开挖">
        <h3>地形开挖</h3>
        <label>开挖深度（米） <input type="number" data-excavation-depth min="0.1" max="100" step="0.1" value="5"></label>
        <button type="button" data-excavate>选择开挖范围</button>
        <button type="button" data-clear-excavation disabled>清除开挖</button>
        <p data-excavation-status class="pipeline-note" role="status">在地图上点选矩形的两个对角。</p>
      </section>
      <section class="pipeline-card" aria-label="管线断面">
        <h3>管线断面</h3>
        <button type="button" data-cross-section>绘制横断面线</button>
        <button type="button" data-long-section>生成所选管线纵断面</button>
        <button type="button" data-clear-section hidden>清除断面</button>
        <button type="button" data-cancel-analysis hidden>取消选点</button>
        <p data-section-status class="pipeline-note" role="status">纵断面使用「查询」中选中的管线。</p>
        <div data-section-result class="pipeline-grid" hidden></div>
      </section>
      <section class="pipeline-card" aria-label="净距与碰撞">
        <h3>净距与碰撞</h3>
        <dl class="pipeline-attributes">
          <dt>管线 A</dt><dd data-clearance-a>未选择</dd>
          <dt>管线 B</dt><dd data-clearance-b>未选择</dd>
        </dl>
        <button type="button" data-compare-pipes disabled>计算净距与碰撞</button>
        <button type="button" data-clear-comparison hidden>清除比较</button>
        <p data-clearance-status class="pipeline-note" role="status">在「查询」中分别指定管线 A 和 B。</p>
        <div data-clearance-output class="pipeline-grid" hidden>
          <dl class="pipeline-attributes" data-clearance-values></dl>
          <label>定位指标 <select data-clearance-metric></select></label>
          <button type="button" data-clearance-locate>定位计算位置</button>
          <p class="pipeline-note" data-clearance-method></p>
        </div>
      </section>
    </section>
    <p class="pipeline-note" role="status" data-layer-status></p>`;
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[data-tab]")];
  const pages = [...root.querySelectorAll<HTMLElement>("[data-page]")];
  let page: Page = "data";
  let pageChange: ((next: Page) => void) | undefined;
  function show(next: Page) {
    const changed = page !== next;
    page = next;
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.tab === next));
    for (const section of pages) section.hidden = section.dataset.page !== next;
    if (changed) pageChange?.(next);
  }
  for (const tab of tabs) tab.onclick = () => show(tab.dataset.tab as Page);
  const display = createDisplayForm();
  const editor = find("[data-display]");
  const preview = find("[data-preview]");
  const layerSettings = find("[data-layer-settings]");
  const importPreview = find("[data-import-preview]");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "取消导入";
  editor.append(display.form);
  return {
    root, find, show, editor, display,
    onPageChange(callback: (next: Page) => void) { pageChange = callback; },
    placeEditor(importing: boolean) {
      importPreview.hidden = !importing;
      if (importing) {
        if (editor.parentElement !== importPreview) importPreview.append(preview, editor, cancel);
      } else if (editor.parentElement !== layerSettings) {
        find("[data-focus]").before(preview, editor);
      }
    },
    currentPage: () => page,
    status: find("[data-layer-status]"),
    importStatus: find("[data-import-status]"),
    file: find<HTMLInputElement>('input[type="file"]'),
    layers: find<HTMLSelectElement>("[data-layer]"),
    sourceLayer: find<HTMLSelectElement>("[data-source-layer]"),
    useLayer: find<HTMLButtonElement>("[data-use-layer]"),
    preview,
    cancel,
    focus: find<HTMLButtonElement>("[data-focus]"),
    underground: find<HTMLInputElement>("[data-underground]"),
    transparency: find<HTMLInputElement>("[data-transparency]"),
    transparencyValue: find<HTMLOutputElement>("output"),
    groundNote: find("[data-ground-note]"),
    terrainStatus: find("[data-terrain-status]"),
    retryTerrain: find<HTMLButtonElement>("[data-retry-terrain]"),
  };
}
