import type { GeoLibreAppAPI } from "@geolibre/plugins";

type SceneHandle = NonNullable<ReturnType<NonNullable<GeoLibreAppAPI["getCesiumScene"]>>>;

export function groundControls({ Cesium, scene, viewer, requestRender }: SceneHandle) {
  const globe = scene.globe;
  const camera = scene.screenSpaceCameraController;
  const originalCollision = camera.enableCollisionDetection;
  const originalDepthTest = globe?.depthTestAgainstTerrain;
  const saved = globe?.translucency;
  const original = saved && {
    enabled: saved.enabled,
    frontFaceAlpha: saved.frontFaceAlpha,
    backFaceAlpha: saved.backFaceAlpha,
    frontFaceAlphaByDistance: saved.frontFaceAlphaByDistance?.clone(),
    backFaceAlphaByDistance: saved.backFaceAlphaByDistance?.clone(),
    rectangle: saved.rectangle.clone(),
  };
  let active = false;

  function restore() {
    if (!active || viewer.isDestroyed()) return;
    active = false;
    camera.enableCollisionDetection = originalCollision;
    if (globe && originalDepthTest !== undefined) globe.depthTestAgainstTerrain = originalDepthTest;
    if (saved && original) Object.assign(saved, original);
    requestRender();
  }

  return {
    set(underground: boolean, transparency: number) {
      active = true;
      camera.enableCollisionDetection = underground ? false : originalCollision;
      if (globe) globe.depthTestAgainstTerrain = true;
      if (saved) {
        saved.enabled = transparency > 0;
        saved.frontFaceAlpha = 1 - transparency;
        saved.backFaceAlpha = 1 - transparency;
        // Cesium's setters accept undefined at runtime to remove distance ramps.
        Object.assign(saved, { frontFaceAlphaByDistance: undefined, backFaceAlphaByDistance: undefined });
        saved.rectangle = Cesium.Rectangle.MAX_VALUE;
      }
      requestRender();
    },
    restore,
  };
}
