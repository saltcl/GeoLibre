/**
 * Pipeline3D Plugin Types
 * 管网三维展示插件的类型定义
 */

import type { Feature, LineString, Point } from "geojson";

/**
 * 管线类型
 */
export type PipelineType = "water" | "sewer" | "gas" | "electric" | "telecom" | "heat";

/**
 * 管线材质
 */
export type PipelineMaterial = "steel" | "pvc" | "concrete" | "cast-iron" | "pe" | "other";

/**
 * 管线要素属性
 */
export interface PipelineProperties {
  id: string;
  name?: string;
  type: PipelineType;
  material: PipelineMaterial;
  diameter: number; // 管径 (mm)
  depth: number; // 埋深 (m，负值表示地下)
  installDate?: string;
  status?: "active" | "inactive" | "maintenance";
  [key: string]: unknown;
}

/**
 * 管线要素（LineString with Z）
 */
export interface PipelineFeature extends Feature<LineString> {
  properties: PipelineProperties;
}

/**
 * 管点类型
 */
export type NodeType = "valve" | "manhole" | "pump" | "meter" | "junction";

/**
 * 管点属性
 */
export interface NodeProperties {
  id: string;
  name?: string;
  type: NodeType;
  elevation: number; // 高程 (m)
  status?: "active" | "inactive" | "maintenance";
  [key: string]: unknown;
}

/**
 * 管点要素（Point with Z）
 */
export interface NodeFeature extends Feature<Point> {
  properties: NodeProperties;
}

/**
 * PostGIS 数据源配置
 */
export interface PostGISConfig {
  host: string;
  port: number;
  database: string;
  username?: string;
  password?: string;
  pipelineTable: string;
  nodeTable?: string;
}

/**
 * 样式配置
 */
export interface StyleConfig {
  colorBy: "type" | "material" | "depth" | "diameter";
  sizeBy: "diameter" | "fixed";
  pipeShape: "round" | "square"; // 新增：管道形状
  opacity: number;
  showLabels: boolean;
  showNodes: boolean;
}

/**
 * 插件状态（用于持久化）
 */
export interface Pipeline3DState {
  dataSource?: PostGISConfig;
  styleConfig: StyleConfig;
  loadedLayers: string[];
  analysisResults?: unknown;
}
