import { readDisplay, type LayerDisplay } from "./display";

export function createDisplayForm() {
  const form = document.createElement("form");
  form.style.cssText = "display:grid;gap:8px;min-width:0";
  form.innerHTML = '<label data-mode>管线显示方式 <select name="mode"><option value="flat">二维平面</option><option value="volume">三维管体</option></select></label>' +
    '<details data-volume><summary>三维字段映射</summary><div class="pipeline-grid">' +
    '<label>Z 来源 <select name="zField"></select></label>' +
    '<label>Z 含义（米） <select name="zMode"><option value="unknown">未确认</option><option value="ellipsoid">WGS84 椭球高</option><option value="depth-positive">埋深（向下为正）</option><option value="depth-negative">埋深（向下为负）</option><option value="terrain-relative">相对当前地形的正埋深</option></select></label>' +
    '<label>Z 对应位置 <select name="zReference"><option value="center">中心线</option><option value="top">管顶</option><option value="bottom">管底</option></select></label>' +
    '<div data-depth style="display:grid;gap:8px"><label>地面椭球高来源 <select name="groundField"></select></label>' +
    '<label>地面椭球高（米） <input name="groundHeight" type="number" step="any"></label></div>' +
    '<label>管径字段 <select name="diameterField"></select></label>' +
    '<label>管径单位 <select name="diameterUnit"><option value="mm">毫米</option><option value="cm">厘米</option><option value="m">米</option></select></label>' +
    '<label>管径含义 <select name="diameterKind"><option value="unknown">未确认</option><option value="outside">外径</option><option value="inside">内径</option><option value="display">仅作显示直径</option></select></label>' +
    '<label>管壁厚度（毫米） <input name="wallMm" type="number" min="0" step="any"></label>' +
    '<label>显示管径倍率 <select name="displayScale"><option value="1">1× 原比例</option><option value="5">5×</option><option value="20">20×</option><option value="50">50×</option></select></label></div></details>' +
    '<button type="submit">应用显示设置</button>';

  function control(name: keyof LayerDisplay) {
    return form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  }

  function fieldOptions(name: "zField" | "groundField" | "diameterField", empty: string, fields: Set<string>) {
    const select = control(name) as HTMLSelectElement;
    select.replaceChildren(new Option(empty, ""));
    for (const field of [...fields].sort()) select.add(new Option(field, field));
  }

  const volume = form.querySelector<HTMLDetailsElement>("[data-volume]")!;
  const depth = form.querySelector<HTMLElement>("[data-depth]")!;
  const groundHeight = control("groundHeight");
  const wall = control("wallMm");
  const button = form.querySelector("button")!;

  function refresh() {
    volume.hidden = control("mode").parentElement!.hidden || control("mode").value !== "volume";
    depth.style.display = control("zMode").value.startsWith("depth-") ? "grid" : "none";
    groundHeight.disabled = control("groundField").value !== "";
    groundHeight.parentElement!.hidden = groundHeight.disabled;
    wall.disabled = control("diameterKind").value !== "inside";
    wall.parentElement!.hidden = wall.disabled;
  }

  form.addEventListener("change", refresh);

  return {
    form,
    load(config: LayerDisplay, fields: Set<string>, importing: boolean, lines: boolean) {
      fieldOptions("zField", "坐标第三维 Z", fields);
      fieldOptions("groundField", "输入统一地面椭球高", fields);
      fieldOptions("diameterField", "请选择字段", fields);
      for (const name of Object.keys(config) as (keyof LayerDisplay)[]) {
        control(name).value = String(config[name] ?? "");
      }
      button.textContent = importing ? "导入数据" : "应用显示设置";
      control("mode").parentElement!.hidden = !lines;
      volume.open = config.mode === "volume" && (config.zMode === "unknown" || config.diameterKind === "unknown");
      refresh();
    },
    read(fields: Set<string>, standard = false) {
      return readDisplay(Object.fromEntries(new FormData(form)), fields, false, standard);
    },
  };
}
