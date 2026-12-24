import type { Cartesian3 } from "@cesium/core";
import type { PipeSection } from "./cesium";

type Cesium = typeof import("@cesium/engine");
export type PipePosition = PipeSection["positions"][number];
type Vertex = { xy: Cartesian3; xyz: Cartesian3 };
type Segment = { start: Vertex; end: Vertex; width: number; radius: number; outerRadius: number };
export type ClearanceLocation = { a: PipePosition; b: PipePosition; gap: number };

const MAX_NETWORK_RADIUS = 20_000;
const MAX_SEGMENT_PAIRS = 1_000_000;
const TOLERANCE = 1e-6;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function pipeClearance(C: Cesium, first: readonly PipeSection[], second: readonly PipeSection[]) {
  const { Cartesian3: V } = C;
  const firstPosition = first[0]?.positions[0];
  if (!firstPosition || !second.length) throw new Error("请选择两条可比较的三维管线。");
  const origin = V.fromDegrees(firstPosition[0], firstPosition[1]);
  const local = C.Matrix4.inverseTransformation(C.Transforms.eastNorthUpToFixedFrame(origin), new C.Matrix4());

  function segments(sections: readonly PipeSection[]) {
    const result: Segment[] = [];
    for (const section of sections) {
      const width = section.halfWidth ?? section.radius;
      const outerRadius = section.halfWidth === undefined ? section.radius : Math.hypot(width, section.radius);
      const vertices = section.positions.map((position): Vertex => {
        const [lon, lat, height] = position;
        const point = V.fromDegrees(lon, lat);
        if (V.distance(point, origin) > MAX_NETWORK_RADIUS) {
          throw new Error("两条管线须位于同一局部区域（距管线 A 起点不超过 20 公里）。");
        }
        const xy = C.Matrix4.multiplyByPoint(local, point, new V());
        xy.z = 0;
        return { xy, xyz: new V(xy.x, xy.y, height) };
      });
      for (let i = 1; i < vertices.length; i++) {
        result.push({ start: vertices[i - 1], end: vertices[i], width, radius: section.radius, outerRadius });
      }
    }
    return result;
  }

  // The constrained minimum is either on the boundary of the parameter square
  // or at the stationary point of the two infinite lines.
  const u = new V(), v = new V(), w = new V(), normal = new V(), scratch = new V();
  function closest(a0: Cartesian3, a1: Cartesian3, b0: Cartesian3, b1: Cartesian3) {
    V.subtract(a1, a0, u);
    V.subtract(b1, b0, v);
    V.subtract(a0, b0, w);
    const uu = V.magnitudeSquared(u), vv = V.magnitudeSquared(v);
    const uv = V.dot(u, v), uw = V.dot(u, w), vw = V.dot(v, w);
    let best = Infinity, atA = 0, atB = 0;
    function consider(s: number, t: number) {
      const x = w.x + s * u.x - t * v.x;
      const y = w.y + s * u.y - t * v.y;
      const z = w.z + s * u.z - t * v.z;
      const squared = x * x + y * y + z * z;
      if (squared >= best) return;
      best = squared;
      atA = s;
      atB = t;
    }
    consider(0, vv ? clamp(vw / vv) : 0);
    consider(1, vv ? clamp((vw + uv) / vv) : 0);
    consider(uu ? clamp(-uw / uu) : 0, 0);
    consider(uu ? clamp((uv - uw) / uu) : 0, 1);
    const denominator = V.magnitudeSquared(V.cross(u, v, normal));
    if (denominator > 0) {
      const s = -V.dot(V.cross(w, v, scratch), normal) / denominator;
      const t = -V.dot(V.cross(w, u, scratch), normal) / denominator;
      if (s >= 0 && s <= 1 && t >= 0 && t <= 1) consider(s, t);
    }
    return { atA, atB, distance: Math.sqrt(best) };
  }

  const world = new V();
  const ground = new V();
  const forward = C.Matrix4.inverseTransformation(local, new C.Matrix4());
  function position(segment: Segment, fraction: number): PipePosition {
    const { start, end } = segment;
    V.lerp(start.xy, end.xy, fraction, ground);
    const point = C.Matrix4.multiplyByPoint(forward, ground, world);
    const coordinates = C.Cartographic.fromCartesian(point);
    return [C.Math.toDegrees(coordinates.longitude), C.Math.toDegrees(coordinates.latitude),
      start.xyz.z + fraction * (end.xyz.z - start.xyz.z)];
  }

  function location(a: Segment, b: Segment, s: number, t: number, gap: number): ClearanceLocation {
    return { a: position(a, s), b: position(b, t), gap };
  }

  const aSegments = segments(first);
  const bSegments = segments(second);
  if (aSegments.length * bSegments.length > MAX_SEGMENT_PAIRS) {
    throw new Error("所选管线的线段过多，请拆分管线后比较。");
  }
  let horizontal: ClearanceLocation | undefined;
  let vertical: ClearanceLocation | undefined;
  let spatial: ClearanceLocation | undefined;
  let innerGap = Infinity;
  const spatialLowerRadius = (segment: Segment) => Math.min(segment.radius, segment.width);

  function verticalAt(a: Segment, b: Segment, s: number, t: number) {
    const dz = a.start.xyz.z + s * (a.end.xyz.z - a.start.xyz.z) -
      b.start.xyz.z - t * (b.end.xyz.z - b.start.xyz.z);
    const gap = Math.abs(dz) - a.radius - b.radius;
    if (!vertical || gap < vertical.gap) vertical = location(a, b, s, t, gap);
    return dz;
  }

  function verticalAlongOverlap(a: Segment, b: Segment) {
    V.subtract(a.end.xy, a.start.xy, u);
    V.subtract(b.end.xy, b.start.xy, v);
    const length = V.magnitude(u), otherLength = V.magnitude(v);
    if (length <= TOLERANCE || otherLength <= TOLERANCE) return;
    if (V.magnitude(V.cross(u, v, normal)) > TOLERANCE * Math.max(length, otherLength)) return;
    V.subtract(b.start.xy, a.start.xy, w);
    if (V.magnitude(V.cross(w, u, normal)) > TOLERANCE * length) return;
    const start = V.dot(w, u) / (length * length);
    const end = start + V.dot(v, u) / (length * length);
    if (end === start) return;
    const lo = Math.max(0, Math.min(start, end));
    const hi = Math.min(1, Math.max(start, end));
    if (lo > hi) return;
    const atB = (s: number) => clamp((s - start) / (end - start));
    const lowHeight = verticalAt(a, b, lo, atB(lo));
    const highHeight = verticalAt(a, b, hi, atB(hi));
    if (lowHeight * highHeight < 0) {
      const s = lo + (hi - lo) * lowHeight / (lowHeight - highHeight);
      verticalAt(a, b, s, atB(s));
    }
  }

  for (const a of aSegments) {
    for (const b of bSegments) {
      const plan = closest(a.start.xy, a.end.xy, b.start.xy, b.end.xy);
      const planGap = plan.distance - a.width - b.width;
      if (!horizontal || planGap < horizontal.gap) horizontal = location(a, b, plan.atA, plan.atB, planGap);
      if (plan.distance <= TOLERANCE) {
        verticalAt(a, b, plan.atA, plan.atB);
        verticalAlongOverlap(a, b);
      }

      const space = closest(a.start.xyz, a.end.xyz, b.start.xyz, b.end.xyz);
      const outerGap = space.distance - a.outerRadius - b.outerRadius;
      if (!spatial || outerGap < spatial.gap) spatial = location(a, b, space.atA, space.atB, outerGap);
      innerGap = Math.min(innerGap, space.distance - spatialLowerRadius(a) - spatialLowerRadius(b));
    }
  }
  if (!horizontal || !spatial) throw new Error("所选管线没有可比较的线段。");
  const collision = spatial.gap > TOLERANCE ? "clear" : innerGap <= TOLERANCE ? "contact" : "possible";
  return { horizontal, vertical, spatial, collision } as const;
}
