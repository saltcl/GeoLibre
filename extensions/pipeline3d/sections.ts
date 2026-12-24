import type { PipeSection } from "./cesium";
import { featureLabel } from "./data";

export type LonLat = [number, number];
type Cesium = typeof import("@cesium/engine");
type SectionRow = {
  label: string;
  station: number;
  top: number;
  center: number;
  bottom: number;
  size: string;
};

const MAX_SECTION_LENGTH = 5_000;
const STATION_TOLERANCE = 0.001;

function row(pipe: PipeSection, station: number, center: number): SectionRow {
  const height = pipe.radius * 2;
  return {
    label: featureLabel(pipe.feature), station, center,
    top: center + pipe.radius, bottom: center - pipe.radius,
    size: pipe.halfWidth === undefined ? `Ø${height.toFixed(3)}`
      : `${(pipe.halfWidth * 2).toFixed(3)} × ${height.toFixed(3)}`,
  };
}

export function crossSection(C: Cesium, start: LonLat, end: LonLat, pipes: readonly PipeSection[]) {
  const origin = C.Cartesian3.fromDegrees(...start);
  const endpoint = C.Cartesian3.fromDegrees(...end);
  const chord = C.Cartesian3.distance(origin, endpoint);
  if (chord < 0.99 || chord > MAX_SECTION_LENGTH) {
    throw new Error("横断面选线长度须在 1 至 5000 米之间。");
  }
  const frame = C.Matrix4.inverseTransformation(
    C.Transforms.eastNorthUpToFixedFrame(origin), new C.Matrix4(),
  );
  const result = new C.Cartesian3();
  const project = (lon: number, lat: number) =>
    C.Matrix4.multiplyByPoint(frame, C.Cartesian3.fromDegrees(lon, lat, 0, undefined, result), result);
  const { x, y } = project(...end);
  const length = Math.hypot(x, y);
  const geodesic = new C.EllipsoidGeodesic(C.Cartographic.fromDegrees(...start), C.Cartographic.fromDegrees(...end));
  const distance = geodesic.surfaceDistance;
  if (distance < 1 || distance > MAX_SECTION_LENGTH) {
    throw new Error("横断面选线长度须在 1 至 5000 米之间。");
  }
  const ux = x / length;
  const uy = y / length;
  const rows: SectionRow[] = [];
  let overlaps = 0;
  for (const pipe of pipes) {
    const hits: SectionRow[] = [];
    let overlapsSection = false;
    for (let i = 1; i < pipe.positions.length; i++) {
      const [ax, ay, az] = pipe.positions[i - 1];
      const [bx, by, bz] = pipe.positions[i];
      const { x: px, y: py, z: pz } = project(ax, ay);
      const { x: qx, y: qy, z: qz } = project(bx, by);
      // Distant coordinates on the far side of the ellipsoid can project into this local plane.
      if (pz < -MAX_SECTION_LENGTH || qz < -MAX_SECTION_LENGTH) continue;
      const sideA = ux * py - uy * px;
      const sideB = ux * qy - uy * qx;
      const stationA = ux * px + uy * py;
      const stationB = ux * qx + uy * qy;
      if (Math.abs(sideA) <= STATION_TOLERANCE && Math.abs(sideB) <= STATION_TOLERANCE) {
        overlapsSection ||= Math.max(stationA, stationB) >= 0 && Math.min(stationA, stationB) <= length;
        continue;
      }
      if (sideA * sideB > 0) continue;
      const fraction = sideA / (sideA - sideB);
      const station = stationA + (stationB - stationA) * fraction;
      if (station < -STATION_TOLERANCE || station > length + STATION_TOLERANCE) continue;
      const chainage = Math.min(1, Math.max(0, station / length)) * distance;
      const center = az + (bz - az) * fraction;
      if (!hits.some((hit) => Math.abs(hit.station - chainage) < STATION_TOLERANCE &&
          Math.abs(hit.center - center) < STATION_TOLERANCE)) {
        hits.push(row(pipe, chainage, center));
      }
    }
    if (overlapsSection) overlaps++;
    rows.push(...hits);
  }
  rows.sort((a, b) => a.station - b.station);
  return { rows, length: distance, overlaps };
}

export function longitudinalSection(C: Cesium, pipe: PipeSection) {
  const geodesic = new C.EllipsoidGeodesic();
  let length = 0;
  const rows = pipe.positions.map(([lon, lat, center], index) => {
    if (index) {
      const [prevLon, prevLat] = pipe.positions[index - 1];
      if (lon !== prevLon || lat !== prevLat) {
        geodesic.setEndPoints(C.Cartographic.fromDegrees(prevLon, prevLat), C.Cartographic.fromDegrees(lon, lat));
        length += geodesic.surfaceDistance;
      }
    }
    return row(pipe, length, center);
  });
  return { rows, length };
}
