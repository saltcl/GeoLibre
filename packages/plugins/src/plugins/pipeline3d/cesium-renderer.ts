/**
 * Cesium渲染器 - 使用真正的3D圆柱体管道
 * CesiumJS提供了PolylineVolumeGraphics，可以渲染带体积的管线
 */

import type { PipelineFeature, StyleConfig } from "./types";
import { getPipelineColor } from "./style-utils";

/**
 * 生成圆形截面的形状点（用于PolylineVolume）
 * 返回 Cartesian2 数组
 */
function generateCircleShape(Cesium: any, radius: number, segments: number = 16): any[] {
  const positions: any[] = [];

  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    positions.push(new Cesium.Cartesian2(x, y));
  }

  return positions;
}

/**
 * 生成方形截面的形状点
 * 返回 Cartesian2 数组
 */
function generateSquareShape(Cesium: any, size: number): any[] {
  const half = size / 2;
  return [
    new Cesium.Cartesian2(-half, -half),
    new Cesium.Cartesian2(half, -half),
    new Cesium.Cartesian2(half, half),
    new Cesium.Cartesian2(-half, half),
  ];
}

/**
 * 在Cesium中渲染管线
 */
export function renderPipelinesInCesium(
  cesiumScene: any, // CesiumSceneHandle
  features: PipelineFeature[],
  styleConfig: StyleConfig,
): any[] {
  const Cesium = cesiumScene.Cesium;
  const viewer = cesiumScene.viewer;

  if (!Cesium || !viewer) {
    console.error("[Pipeline3D] ❌ Cesium 场景或 Viewer 未找到");
    return [];
  }

  console.log("[Pipeline3D] 开始渲染", features.length, "条管线");
  console.log("[Pipeline3D] Cesium Viewer:", viewer);

  const entities: any[] = [];

  for (const feature of features) {
    const coords = feature.geometry.coordinates;
    const color = getPipelineColor(feature, styleConfig.colorBy);
    const diameter = feature.properties.diameter / 1000; // mm -> m
    const radius = diameter / 2;

    console.log(`[Pipeline3D] 渲染管线: ${feature.properties.name}, 直径: ${diameter}m, 颜色:`, color);

    // 创建Cartesian3位置数组
    const positions = coords.map((coord: number[]) => {
      const [lng, lat, height] = coord;
      return Cesium.Cartesian3.fromDegrees(lng, lat, height);
    });

    console.log("[Pipeline3D] 管线位置数量:", positions.length);

    // 生成管道截面形状（使用 Cartesian2）
    const shape = styleConfig.pipeShape === "round"
      ? generateCircleShape(Cesium, radius, 16)
      : generateSquareShape(Cesium, diameter);

    console.log("[Pipeline3D] 管道形状点数:", shape.length);

    // 创建Cesium颜色
    const cesiumColor = Cesium.Color.fromBytes(
      color[0],
      color[1],
      color[2],
      Math.floor(255 * styleConfig.opacity)
    );

    console.log("[Pipeline3D] Cesium 颜色:", cesiumColor);

    // 创建PolylineVolume实体（带体积的管线）
    try {
      const entity = viewer.entities.add({
        name: feature.properties.name || feature.properties.id,
        polylineVolume: {
          positions: positions,
          shape: shape,
          material: cesiumColor,
          outline: false,
        },
        properties: feature.properties,
      });

      console.log("[Pipeline3D] ✅ 管线实体创建成功:", entity.id);
      entities.push(entity);
    } catch (error) {
      console.error("[Pipeline3D] ❌ 创建管线实体失败:", error);
    }
  }

  console.log("[Pipeline3D] 总共创建了", entities.length, "个管线实体");
  return entities;
}

/**
 * 清理Cesium中的管线实体
 */
export function clearPipelinesInCesium(cesiumScene: any, entities: any[]): void {
  const viewer = cesiumScene?.viewer;
  if (!viewer) return;

  for (const entity of entities) {
    viewer.entities.remove(entity);
  }
}
