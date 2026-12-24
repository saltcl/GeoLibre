import { readNumber } from "./display";

export function nodePlacement(properties: Record<string, unknown>) {
  const pointType = String(properties.point_type ?? properties.node_type ?? "");
  const sourceModel = String(properties.model_type ?? "");
  const modelKey = String(properties.model_key ?? (
    sourceModel === "hydrant_glb" ? "hydrant"
      : sourceModel === "valve_glb" ? "valve"
        : sourceModel === "manhole_glb" ? "manhole" : ""
  ));
  const simpleSymbol = sourceModel === "manhole_simple" ? "cylinder"
    : sourceModel === "inlet_simple" ? "box"
      : sourceModel === "junction_simple" ? "sphere" : undefined;
  const positionReference = String(
    properties.position_reference ??
    (pointType === "hydrant" || pointType === "storm_inlet" || modelKey === "hydrant"
      ? "surface" : sourceModel || modelKey || properties.node_symbol ? "buried" : ""),
  );
  const depth = readNumber(properties.burial_depth_m ?? properties.depth_m) ?? 0;
  const defaultAnchor = modelKey === "manhole" || sourceModel === "manhole_simple"
    ? depth - 0.5 : modelKey === "valve" ? depth - 0.18 : 0;
  return {
    modelKey,
    hasSymbol: !!modelKey || !!properties.node_symbol || !!simpleSymbol,
    symbol: String(properties.node_symbol ?? simpleSymbol ?? "sphere"),
    surface: positionReference === "surface",
    buried: positionReference === "buried",
    depth,
    anchor: readNumber(properties.anchor_offset_m) ?? defaultAnchor,
  };
}
