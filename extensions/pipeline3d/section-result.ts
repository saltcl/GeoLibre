import type { crossSection } from "./sections";

type SectionRow = ReturnType<typeof crossSection>["rows"][number];

export function showSection(target: HTMLElement, rows: SectionRow[], length: number, longitudinal: boolean) {
  target.replaceChildren();
  target.hidden = !rows.length;
  if (!rows.length) return;

  const canvas = document.createElement("canvas");
  canvas.width = 560;
  canvas.height = 286;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", longitudinal ? "管线纵断面高程图" : "管线横断面高程图");
  const context = canvas.getContext("2d");
  if (context) {
    let min = Infinity;
    let max = -Infinity;
    for (const row of rows) {
      min = Math.min(min, row.bottom);
      max = Math.max(max, row.top);
    }
    const padding = Math.max(0.1, (max - min) * 0.1);
    min -= padding;
    max += padding;
    const left = 76;
    const right = canvas.width - 22;
    const top = 23;
    const bottom = canvas.height - 44;
    const x = (station: number) => left + station / Math.max(length, 0.01) * (right - left);
    const y = (height: number) => bottom - (height - min) / (max - min) * (bottom - top);
    context.font = "19px sans-serif";
    context.fillStyle = getComputedStyle(target).color;
    context.strokeStyle = context.fillStyle;
    context.globalAlpha = 0.65;
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(left, bottom);
    context.lineTo(right, bottom);
    context.stroke();
    context.fillText(max.toFixed(2), 3, top + 8);
    context.fillText(min.toFixed(2), 3, bottom);
    context.fillText("0 m", left, bottom + 28);
    context.textAlign = "right";
    context.fillText(`${length.toFixed(1)} m`, right, bottom + 28);
    context.globalAlpha = 1;
    context.strokeStyle = "#1687e8";
    context.fillStyle = "#1687e8";
    context.lineWidth = 3;
    if (longitudinal) {
      context.globalAlpha = 0.25;
      context.beginPath();
      rows.forEach((value, i) => i ? context.lineTo(x(value.station), y(value.top)) : context.moveTo(x(value.station), y(value.top)));
      for (const value of [...rows].reverse()) context.lineTo(x(value.station), y(value.bottom));
      context.closePath();
      context.fill();
      context.globalAlpha = 1;
      context.beginPath();
      rows.forEach((value, i) => i ? context.lineTo(x(value.station), y(value.center)) : context.moveTo(x(value.station), y(value.center)));
      context.stroke();
    } else {
      for (const value of rows) {
        context.beginPath();
        context.moveTo(x(value.station), y(value.top));
        context.lineTo(x(value.station), y(value.bottom));
        context.stroke();
        context.beginPath();
        context.arc(x(value.station), y(value.center), 4, 0, Math.PI * 2);
        context.fill();
      }
    }
    target.append(canvas);
  }

  const wrapper = document.createElement("div");
  wrapper.className = "pipeline-section-table";
  const table = document.createElement("table");
  table.setAttribute("aria-label", "断面结果，里程、椭球高和管径均为米");
  const head = table.createTHead().insertRow();
  for (const label of ["管线", "里程", "管顶", "中心", "管底", "尺寸"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    head.append(cell);
  }
  const body = table.createTBody();
  for (const { label, station, top, center, bottom, size } of rows) {
    const tr = body.insertRow();
    for (const value of [label, station.toFixed(2), top.toFixed(3), center.toFixed(3), bottom.toFixed(3), size]) {
      tr.insertCell().textContent = value;
    }
  }
  wrapper.append(table);
  target.append(wrapper);
}
