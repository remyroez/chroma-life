/**
 * ピクセル中心がセル境界とちょうど重なったとき、Canvas2D の丸め（0.5 は切り上げ）と
 * 同じ側のセルを選ぶための微小なずらし量（物理 px）。
 */
const PIXEL_POSITION = /* glsl */ `
vec2 pixelPosition() {
  return vec2(gl_FragCoord.x, u_viewport.y - gl_FragCoord.y) - 1.0 / 512.0;
}`;

/** `a_rect`（物理 px の左, 上, 右, 下）を覆う四角形。頂点バッファは使わない。 */
const RECT_POSITION = /* glsl */ `
vec4 rectPosition() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 clip = mix(a_rect.xy, a_rect.zw, corner) / u_viewport * 2.0 - 1.0;
  return vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const CHUNK_VERTEX_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_rect;
layout(location = 1) in vec2 a_origin;
layout(location = 2) in vec4 a_tile;
uniform vec2 u_viewport;
flat out vec2 v_origin;
flat out ivec4 v_tile;
${RECT_POSITION}
void main() {
  v_origin = a_origin;
  v_tile = ivec4(a_tile);
  gl_Position = rectPosition();
}`;

/**
 * `v_origin` は `v_tile.xy` のテクセルに対応するセルの左上（物理 px）、`v_tile.zw` は描画するセル数。
 * 縮小時は 1 テクセルが 1px 以上になるミップレベルを `texelFetch` で読むため、どのテクセルも必ず
 * いずれかのピクセルに現れ、アトラス内の隣のチャンクが混ざることもない。
 */
export const CHUNK_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec2 u_viewport;
uniform vec2 u_scale;
uniform int u_lod;
uniform sampler2D u_cells;
flat in vec2 v_origin;
flat in ivec4 v_tile;
out vec4 outColor;
${PIXEL_POSITION}
void main() {
  ivec2 cell = ivec2(floor((pixelPosition() - v_origin) / u_scale));
  cell = v_tile.xy + clamp(cell, ivec2(0), v_tile.zw - 1);
  vec4 texel = texelFetch(u_cells, cell >> u_lod, u_lod);
  if (texel.a == 0.0) discard;
  // ミップは死亡セル（透明な黒）との平均なので、色を生存セルだけの平均へ戻し、密度は不透明度で表す
  outColor = u_lod == 0
    ? vec4(texel.rgb, 1.0)
    : vec4(min(texel.rgb / texel.a, 1.0), max(0.5, sqrt(texel.a)));
}`;

export const RECT_VERTEX_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_rect;
uniform vec2 u_viewport;
${RECT_POSITION}
void main() {
  gl_Position = rectPosition();
}`;

/** 単色の矩形。`u_gridScale.x > 0` なら、その間隔の 1px 格子線だけを描く。 */
export const RECT_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_viewport;
uniform vec4 u_color;
uniform vec2 u_gridOrigin;
uniform vec2 u_gridScale;
out vec4 outColor;
${PIXEL_POSITION}
void main() {
  if (u_gridScale.x > 0.0) {
    vec2 offset = pixelPosition() - u_gridOrigin;
    offset -= floor(offset / u_gridScale) * u_gridScale;
    if (offset.x >= 1.0 && offset.y >= 1.0) discard;
  }
  outColor = u_color;
}`;
