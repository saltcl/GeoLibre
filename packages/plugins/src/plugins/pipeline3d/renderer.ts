/**
 * deck.gl渲染器
 * 负责将管线数据转换为deck.gl图层
 */

import type { Layer } from "@deck.gl/core";
import type { GeoLibreDeckGL } from "../../types";
import type { PipelineFeature, StyleConfig } from "./types";
import { getPipelineColor } from "./style-utils";

/**
 * 创建管线的deck.gl图层
 * 使用PathLayer，配置为3D模式并放大以便观察
 */
export function createPipelineLayers(
  deckGL: GeoLibreDeckGL,
  features: PipelineFeature[],
  styleConfig: StyleConfig,
): Layer[] {
  const { PathLayer } = deckGL.layers;

  return [
    new PathLayer({
      id: "pipeline3d-paths",
      data: features,

      // 从GeoJSON提取路径坐标（包含Z值）
      getPath: (d: PipelineFeature) => d.geometry.coordinates,

      // 管线宽度（放大显示，单位：像素）
      getWidth: (d: PipelineFeature) => {
        const diameter = d.properties.diameter; // 毫米
        // 映射到像素：600mm -> 15px, 150mm -> 5px
        return Math.sqrt(diameter) * 0.6 + 3;
      },

      // 管线颜色
      getColor: (d: PipelineFeature) => {
        const color = getPipelineColor(d, styleConfig.colorBy);
        return [...color, Math.floor(255 * styleConfig.opacity)];
      },

      // 3D渲染配置
      billboard: false, // 不面向相机
      widthUnits: "pixels",
      widthScale: 1,
      widthMinPixels: 3,
      widthMaxPixels: 50,

      // 管道形状
      rounded: styleConfig.pipeShape === "round",
      jointRounded: styleConfig.pipeShape === "round",
      capRounded: styleConfig.pipeShape === "round",

      // 交互配置
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 0, 200],

      // 更新触发器
      updateTriggers: {
        getColor: [styleConfig.colorBy, styleConfig.opacity],
        getWidth: [styleConfig.sizeBy],
        rounded: [styleConfig.pipeShape],
      },
    }),
  ];
}
