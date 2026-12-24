import type { GeoLibreAppAPI } from "@geolibre/plugins";
import hydrant from "./data/yuhang-demo/models/hydrant.glb";
import manhole from "./data/yuhang-demo/models/manhole.glb";
import valve from "./data/yuhang-demo/models/valve.glb";
import { nodePlacement } from "./node-placement";
import { readNumber } from "./display";

type Cesium = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>["Cesium"];

const models = new Map([
  ["hydrant", hydrant],
  ["manhole", manhole],
  ["valve", valve],
]);

export function nodeModels(C: Cesium) {
  return {
    graphics(properties: Record<string, unknown>, color: InstanceType<Cesium["Color"]>) {
      const placement = nodePlacement(properties);
      const key = placement.modelKey;
      const heightReference = placement.surface
        ? C.HeightReference.CLAMP_TO_GROUND
        : C.HeightReference.NONE;
      const base64 = models.get(key);
      if (base64) {
        return {
          model: {
            uri: `data:model/gltf-binary;base64,${base64}`,
            scale: 1,
            minimumPixelSize: 32,
            maximumScale: 12,
            heightReference,
            color: C.Color.WHITE,
          },
        };
      }
      const diameter = readNumber(properties.node_diameter_m) ?? 0.6;
      const height = readNumber(properties.node_height_m) ?? 0.4;
      switch (placement.symbol) {
        case "cylinder":
          return {
            cylinder: {
              length: height,
              topRadius: diameter / 2,
              bottomRadius: diameter / 2,
              material: color,
              heightReference,
            },
          };
        case "box":
          return {
            box: {
              dimensions: new C.Cartesian3(diameter, diameter, height),
              material: color,
              heightReference,
            },
          };
        default:
          return {
            ellipsoid: {
              radii: new C.Cartesian3(diameter / 2, diameter / 2, height / 2),
              material: color,
              heightReference,
            },
          };
      }
    },
  };
}
