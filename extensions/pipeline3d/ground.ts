import type { GeoLibreAppAPI } from "@geolibre/plugins";
import { isRecord } from "./data";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;

export function readGroundView(state: unknown) {
  const saved = isRecord(state) ? state : {};
  const value = saved.transparency;
  return {
    underground: typeof saved.underground === "boolean" ? saved.underground : true,
    transparency: typeof value === "number" && Number.isFinite(value)
      ? Math.round(Math.max(0, Math.min(100, value))) : 50,
  };
}

export function groundControls({ Cesium, scene, viewer, requestRender }: SceneHandle) {
  const globe = scene.globe;
  const camera = scene.screenSpaceCameraController;
  const translucency = globe?.translucency;
  function readTranslucency() {
    if (!translucency) return;
    return {
      enabled: translucency.enabled,
      frontFaceAlpha: translucency.frontFaceAlpha,
      backFaceAlpha: translucency.backFaceAlpha,
      frontFaceAlphaByDistance: translucency.frontFaceAlphaByDistance?.clone(),
      backFaceAlphaByDistance: translucency.backFaceAlphaByDistance?.clone(),
      rectangle: translucency.rectangle.clone(),
    };
  }
  let originalTranslucency: ReturnType<typeof readTranslucency>;
  let originalCollision: boolean | undefined;

  function restoreCollision() {
    if (originalCollision === undefined) return;
    camera.enableCollisionDetection = originalCollision;
    originalCollision = undefined;
  }

  function restoreTranslucency() {
    if (!translucency || !originalTranslucency) return;
    Object.assign(translucency, originalTranslucency);
    originalTranslucency = undefined;
  }

  return {
    set(underground: boolean, transparency: number) {
      if (viewer.isDestroyed()) return;
      if (underground) {
        originalCollision ??= camera.enableCollisionDetection;
        camera.enableCollisionDetection = false;
      } else {
        restoreCollision();
      }
      // Keep terrain depth testing under the host's control. It also affects
      // ordinary vector layers, which may use unadjusted ellipsoid heights.
      if (translucency && transparency > 0) {
        originalTranslucency ??= readTranslucency();
        translucency.enabled = true;
        translucency.frontFaceAlpha = 1 - transparency;
        translucency.backFaceAlpha = 1 - transparency;
        // Cesium's setters accept undefined at runtime to remove distance ramps.
        Object.assign(translucency, { frontFaceAlphaByDistance: undefined, backFaceAlphaByDistance: undefined });
        translucency.rectangle = Cesium.Rectangle.MAX_VALUE;
      } else {
        restoreTranslucency();
      }
      requestRender();
    },
    restore() {
      if (viewer.isDestroyed()) return;
      restoreCollision();
      restoreTranslucency();
      requestRender();
    },
  };
}
