/**
 * 测试数据 - 模拟PostGIS返回的管线数据
 * 包含3条不同类型的管线（带Z坐标）
 */

import type { PipelineFeature, NodeFeature } from "./types";

/**
 * 测试管线数据（北京市中心某区域的模拟数据）
 */
export const TEST_PIPELINES: PipelineFeature[] = [
  // 给水管线
  {
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates: [
        [116.397428, 39.90923, 50], // 经度, 纬度, 高程(临时抬升50m用于测试)
        [116.398428, 39.90923, 50],
        [116.399428, 39.90923, 60],
        [116.400428, 39.90923, 60],
      ],
    },
    properties: {
      id: "pipe-water-001",
      name: "主给水干管A",
      type: "water",
      material: "steel",
      diameter: 600, // 600mm
      depth: -1.5,
      installDate: "2015-06-01",
      status: "active",
    },
  },

  // 污水管线
  {
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates: [
        [116.397428, 39.909, 40],
        [116.398428, 39.909, 40],
        [116.399428, 39.909, 45],
        [116.400428, 39.909, 50],
      ],
    },
    properties: {
      id: "pipe-sewer-001",
      name: "污水干管B",
      type: "sewer",
      material: "concrete",
      diameter: 800,
      depth: -2.5,
      installDate: "2010-03-15",
      status: "active",
    },
  },

  // 燃气管线
  {
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates: [
        [116.397428, 39.9095, 30],
        [116.398428, 39.9095, 30],
        [116.399428, 39.9095, 35],
        [116.400428, 39.9095, 35],
      ],
    },
    properties: {
      id: "pipe-gas-001",
      name: "燃气管线C",
      type: "gas",
      material: "pe",
      diameter: 300,
      depth: -1.2,
      installDate: "2018-09-20",
      status: "active",
    },
  },

  // 交叉的电力管线
  {
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates: [
        [116.398, 39.9088, 20],
        [116.398, 39.9092, 20],
        [116.398, 39.9096, 20],
      ],
    },
    properties: {
      id: "pipe-electric-001",
      name: "电力电缆D",
      type: "electric",
      material: "pvc",
      diameter: 150,
      depth: -0.8,
      installDate: "2020-01-10",
      status: "active",
    },
  },
];

/**
 * 测试管点数据
 */
export const TEST_NODES: NodeFeature[] = [
  {
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [116.397428, 39.90923, -1.5],
    },
    properties: {
      id: "node-valve-001",
      name: "阀门V1",
      type: "valve",
      elevation: -1.5,
      status: "active",
    },
  },
  {
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [116.400428, 39.90923, -1.6],
    },
    properties: {
      id: "node-valve-002",
      name: "阀门V2",
      type: "valve",
      elevation: -1.6,
      status: "active",
    },
  },
  {
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [116.398428, 39.909, -2.5],
    },
    properties: {
      id: "node-manhole-001",
      name: "检查井M1",
      type: "manhole",
      elevation: -2.5,
      status: "active",
    },
  },
];
