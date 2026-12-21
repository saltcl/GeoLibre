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
  const urls = new Map<string, string>();
  return {
    graphics(properties: Record<string, unknown>, color: InstanceType<Cesium["Color"]>) {
      const placement = nodePlacement(properties);
      const key = placement.modelKey;
      const bytes = models.get(key);
      if (bytes) {
        let uri = urls.get(key);
        if (!uri) {
          uri = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
          urls.set(key, uri);
        }
        return { model: { uri, scale: 1, minimumPixelSize: 14, maximumScale: 4 } };
      }
      const diameter = readNumber(properties.node_diameter_m) ?? 0.6;
      const height = readNumber(properties.node_height_m) ?? 0.4;
      switch (placement.symbol) {
        case "cylinder":
          return { cylinder: { length: height, topRadius: diameter / 2, bottomRadius: diameter / 2, material: color } };
        case "box":
          return { box: { dimensions: new C.Cartesian3(diameter, diameter, height), material: color } };
        default:
          return { ellipsoid: { radii: new C.Cartesian3(diameter / 2, diameter / 2, height / 2), material: color } };
      }
    },
    dispose() {
      for (const uri of urls.values()) URL.revokeObjectURL(uri);
    },
  };
}
