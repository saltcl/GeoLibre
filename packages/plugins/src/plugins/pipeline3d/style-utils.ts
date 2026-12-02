/**
 * 样式工具函数
 * 处理管线和管点的颜色、粗细等样式映射
 */

import type { PipelineType, PipelineMaterial, PipelineFeature } from "./types";

/**
 * 管线类型颜色映射
 */
const TYPE_COLORS: Record<PipelineType, [number, number, number]> = {
  water: [0, 120, 255], // 蓝色 - 给水
  sewer: [139, 69, 19], // 棕色 - 污水
  gas: [255, 165, 0], // 橙色 - 燃气
  electric: [255, 215, 0], // 金色 - 电力
  telecom: [128, 0, 128], // 紫色 - 通信
  heat: [255, 0, 0], // 红色 - 热力
};

/**
 * 材质颜色映射
 */
const MATERIAL_COLORS: Record<PipelineMaterial, [number, number, number]> = {
  steel: [192, 192, 192], // 银灰色
  pvc: [255, 255, 255], // 白色
  concrete: [128, 128, 128], // 灰色
  "cast-iron": [64, 64, 64], // 深灰色
  pe: [255, 228, 196], // 浅橙色
  other: [128, 128, 128], // 灰色
};

/**
 * 根据类型获取颜色
 */
export function getColorByType(type: PipelineType): [number, number, number] {
  return TYPE_COLORS[type] || [128, 128, 128];
}

/**
 * 根据材质获取颜色
 */
export function getColorByMaterial(material: PipelineMaterial): [number, number, number] {
  return MATERIAL_COLORS[material] || [128, 128, 128];
}

/**
 * 根据埋深获取颜色（深度越大颜色越深）
 */
export function getColorByDepth(depth: number): [number, number, number] {
  const normalizedDepth = Math.min(Math.abs(depth) / 5, 1);
  const r = Math.floor(255 * (1 - normalizedDepth));
  const g = Math.floor(200 * (1 - normalizedDepth));
  const b = 255;
  return [r, g, b];
}

/**
 * 根据管径获取颜色（管径越大颜色越深）
 */
export function getColorByDiameter(diameter: number): [number, number, number] {
  const normalizedDiameter = Math.min(diameter / 1000, 1);
  const r = Math.floor(255 * normalizedDiameter);
  const g = Math.floor(100 * (1 - normalizedDiameter));
  const b = 50;
  return [r, g, b];
}

/**
 * 根据管径计算线宽（像素）
 */
export function getWidthByDiameter(diameter: number): number {
  return Math.sqrt(diameter) * 0.3 + 2;
}

/**
 * 获取管线颜色（根据配置）
 */
export function getPipelineColor(
  feature: PipelineFeature,
  colorBy: "type" | "material" | "depth" | "diameter",
): [number, number, number] {
  const { type, material, depth, diameter } = feature.properties;

  switch (colorBy) {
    case "type":
      return getColorByType(type);
    case "material":
      return getColorByMaterial(material);
    case "depth":
      return getColorByDepth(depth);
    case "diameter":
      return getColorByDiameter(diameter);
    default:
      return [128, 128, 128];
  }
}

/**
 * 获取管线宽度（根据配置）
 */
export function getPipelineWidth(
  feature: PipelineFeature,
  sizeBy: "diameter" | "fixed",
): number {
  if (sizeBy === "diameter") {
    return getWidthByDiameter(feature.properties.diameter);
  }
  return 3;
}
