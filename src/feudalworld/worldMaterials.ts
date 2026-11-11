import * as THREE from "three";
import { megascanSurface } from "./megascanTextures";

export type WorldLook = "toon" | "cinematic" | "megascan";
export const LOOK_STORAGE_KEY = "feudalworld-look-v1";
export function readWorldLook(): WorldLook {
  try {
    const stored = localStorage.getItem(LOOK_STORAGE_KEY);
    return stored === "cinematic" || stored === "megascan" ? stored : "toon";
  } catch { return "toon"; }
}
export function saveWorldLook(look: WorldLook) {
  try { localStorage.setItem(LOOK_STORAGE_KEY, look); } catch { /* Storage can be disabled. */ }
}

export type Surface = "plain" | "plaster" | "stone" | "wood" | "roof" | "grass" | "water" | "terrain" | "leaf";
const surfaceIds: Record<Surface, number> = { plain: 0, plaster: 1, stone: 2, wood: 3, roof: 4, grass: 5, water: 6, terrain: 7, leaf: 8 };
const surfaceById = Object.keys(surfaceIds) as Surface[];
// Placeholder so sampler uniforms always bind before a texture set is requested.
const emptyTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
emptyTexture.needsUpdate = true;
const palette: Partial<Record<Surface, string>> = {
  plaster: "#ecdfbd #d2c6ae #e3d9c2 #c8d0ba #e8cfb0 #d9c9a3 #efe4cf #cbbfa6 #e2d0bb #d6d9c4",
  roof: "#a7604a #587c7d #7f7356 #8f6554 #9a4f3f #4f6f78 #6e6a4f #7d5a4a #b06e4f #5b6e5a #8f4a3c #5b4a3c",
  grass: "#789367 #708f56 #94ad75 #657a60 #5f8a48 #557d45 #668f4c #4a6e40",
  wood: "#68503c #81684e #80674b #55746a #916643 #b68a60 #6a594a #645449 #86745c #655449 #987e59 #b7986b #806b54 #a6895e #a88c69 #92764f #7c6550 #b9996b #6b5845 #5d4d40 #8a7058 #4a3527 #5b4030 #3f2f25 #6a4c36 #c2a35d #b39250 #cfae68 #8f7442 #7a5a3e #9c7a52 #a07a52",
};

// World coordinates keep grain and masonry at a consistent size on merged/scaled meshes.
const surfaceGLSL = /* glsl */`
uniform float fwToon;
uniform float fwSurface;
uniform float fwTime;
uniform sampler2D fwAlbedo;
uniform sampler2D fwHeightTex;
uniform vec3 fwAvg;
uniform float fwTexScale;
uniform float fwTexMode;
varying vec3 fwPosition;
float fwHash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float fwNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(fwHash(i),fwHash(i+vec2(1,0)),f.x),mix(fwHash(i+vec2(0,1)),fwHash(i+vec2(1)),f.x),f.y);
}
vec2 fwPattern(vec3 p, vec3 n) {
  vec3 weights = abs(n);
  bool top = weights.y > max(weights.x, weights.z);
  vec2 uv = top ? p.xz : (weights.x > weights.z ? p.zy : p.xy);
  float grain = fwNoise(uv * 24.0);
  float blotch = fwNoise(uv * 1.3 + 7.0) * 0.6 + fwNoise(uv * 4.1) * 0.4;
  float shade = 0.97 + 0.06 * grain, height = grain * 0.025;
  // Ground-up grime: wet, darker bases on walls and stone near each street level.
  float level = mod(p.y + 0.02, 6.4);
  float grime = top ? 0.0 : (1.0 - smoothstep(0.0, 0.9 + blotch * 0.5, level)) * 0.18;
  if (fwSurface > 0.5 && fwSurface < 1.5) {
    // Plaster: patchy limewash, hairline cracks and exposed brick at worn corners.
    float crack = smoothstep(0.985, 1.0, 1.0 - abs(fwNoise(uv * vec2(3.0, 9.0)) - 0.5) * 2.0) * 0.12;
    vec2 bricks = uv * vec2(4.0, 8.0); bricks.x += mod(floor(bricks.y), 2.0) * 0.5;
    float worn = smoothstep(0.72, 0.8, blotch) * (1.0 - smoothstep(1.2, 2.4, level));
    shade = 0.92 + blotch * 0.12 + grain * 0.04 - crack - grime;
    shade = mix(shade, 0.62 + fwHash(floor(bricks)) * 0.18, worn);
    height = grain * 0.02 + worn * min(fract(bricks.x), fract(bricks.y)) * 0.04;
  } else if (fwSurface > 1.5 && fwSurface < 2.5 || fwSurface > 3.5 && fwSurface < 4.5) {
    bool roof = fwSurface > 3.5;
    vec2 tiles = uv * (roof ? vec2(3.4,5.2) : (top ? vec2(1.7,2.3) : vec2(2.0,2.8)));
    tiles.x += mod(floor(tiles.y),2.0)*0.5;
    vec2 cell = fract(tiles);
    vec2 edge = min(cell,1.0-cell);
    vec2 aa = max(fwidth(tiles),vec2(0.004));
    float mortar = min(smoothstep(0.015,0.04+aa.x,edge.x),smoothstep(0.018,0.045+aa.y,edge.y));
    float tile = fwHash(floor(tiles));
    float bevel = roof ? smoothstep(0.0, 0.7, cell.y) : smoothstep(0.0, 0.25, min(edge.x, edge.y));
    shade = mix(0.6,0.82+tile*0.3,mortar) * mix(0.9, 1.04, bevel) + grain*0.05 - grime;
    // Moss and lichen gather in shaded mortar and roof valleys.
    float moss = smoothstep(0.62, 0.8, blotch) * (roof ? 0.35 : 0.2);
    shade -= moss * 0.12;
    height = mortar * (roof ? 0.09 : 0.055) * bevel + grain*0.015;
  } else if (fwSurface > 2.5 && fwSurface < 3.5) {
    float plank = floor(uv.y * 3.2 + fwNoise(uv * 0.3) * 0.2);
    float seam = smoothstep(0.0, 0.06, min(fract(uv.y * 3.2), 1.0 - fract(uv.y * 3.2)));
    float grainLine = sin(uv.x*85.0 + fwNoise(uv*vec2(4.0,0.6) + plank)*12.0);
    float knot = smoothstep(0.9, 0.97, fwNoise(uv * vec2(2.0, 6.0) + plank * 3.1));
    shade = (0.84 + fwHash(vec2(plank, 2.0)) * 0.16 + grainLine*0.06 + fwNoise(uv*vec2(3,0.5))*0.12 - knot * 0.25) * mix(0.72, 1.0, seam) - grime * 0.6;
    height = grainLine*0.012 + seam * 0.02;
  } else if (fwSurface > 4.5 && fwSurface < 5.5) {
    shade = 0.8 + fwNoise(uv*0.8)*0.3 + grain*0.12 + fwNoise(uv * 9.0) * 0.08;
    height = grain*0.05;
  } else if (fwSurface > 5.5 && fwSurface < 6.5) {
    float waves = sin(p.x*3.2 + p.z*1.6 + fwTime*1.1) + sin(p.z*6.0-p.x*1.2-fwTime*1.5)*0.45 + sin(p.x*11.0+p.z*9.0+fwTime*2.3)*0.18;
    height = waves*0.11;
    shade = 0.9 + waves*0.08 + pow(max(0.0,sin(p.x*7.0+p.z*4.0+fwTime)),20.0)*0.2;
  } else if (fwSurface > 6.5 && fwSurface < 7.5) {
    // Landscape: grass/soil mottling up close, strata bands on steep rock.
    float strata = sin(p.y * 2.4 + fwNoise(uv * 0.15) * 6.0) * 0.5 + 0.5;
    float steep = 1.0 - smoothstep(0.55, 0.85, weights.y);
    shade = 0.84 + fwNoise(uv * 0.35) * 0.18 + grain * 0.1 + fwNoise(uv * 3.0) * 0.08;
    shade = mix(shade, 0.78 + strata * 0.22 + grain * 0.06, steep);
    height = grain * 0.06 + steep * strata * 0.08;
  } else if (fwSurface > 7.5) {
    // Foliage: leaf clusters break up the low-poly crowns.
    float leaves = fwNoise(uv * 5.5) * 0.6 + fwNoise(uv * 13.0) * 0.4;
    shade = 0.72 + leaves * 0.42 + max(n.y, 0.0) * 0.1;
    height = leaves * 0.1;
  }
  return vec2(max(shade, 0.25),height);
}
`;

type FwUniforms = {
  fwToon: { value: number }; fwTime: { value: number }; fwSurface: { value: number };
  fwAlbedo: { value: THREE.Texture | null }; fwHeightTex: { value: THREE.Texture | null };
  fwAvg: { value: THREE.Vector3 }; fwTexScale: { value: number }; fwTexMode: { value: number };
};

/** Retains original maps, skinning, alpha and PBR reflections while adding a soft cel ramp. */
export function styleMaterial(material: THREE.MeshStandardMaterial, look: WorldLook, time: number) {
  let uniforms = material.userData.fwUniforms as FwUniforms | undefined;
  if (!uniforms) {
    uniforms = { fwToon: { value: 1 }, fwTime: { value: time }, fwSurface: { value: material.userData.fwSurface ?? 0 },
      fwAlbedo: { value: emptyTexture }, fwHeightTex: { value: emptyTexture },
      fwAvg: { value: new THREE.Vector3(1, 1, 1) }, fwTexScale: { value: 0.5 }, fwTexMode: { value: 0 } };
    material.userData.fwUniforms = uniforms;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = "varying vec3 fwPosition;\n" + shader.vertexShader.replace("#include <project_vertex>", `
        #include <project_vertex>
        vec4 fwVertex = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fwVertex = instanceMatrix * fwVertex;
        #endif
        fwPosition = (modelMatrix * fwVertex).xyz / 12.5;
      `);
      shader.fragmentShader = surfaceGLSL + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace("#include <lights_physical_pars_fragment>", THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        "reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );",
        `float ramp = 0.10 + 0.48*smoothstep(0.18,0.23,dotNL) + 0.42*smoothstep(0.60,0.65,dotNL);
         reflectedLight.directDiffuse += mix(dotNL,ramp,fwToon) * directLight.color * BRDF_Lambert( material.diffuseContribution );`,
      ));
      shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_maps>", `
        #include <normal_fragment_maps>
        if (fwSurface > 0.5) {
          vec3 fwWorldNormal = inverseTransformDirection(normal, viewMatrix);
          vec3 fwMul; float fwBump;
          if (fwTexMode > 0.5 && (fwSurface < 5.5 || fwSurface > 6.5)) {
            // Megascans: triplanar albedo normalized by its own average keeps the
            // authored per-color tint; the map's own channel doubles as bump height.
            vec3 fwWeights = abs(fwWorldNormal);
            vec2 fwTuv = (fwWeights.y > max(fwWeights.x, fwWeights.z) ? fwPosition.xz
              : (fwWeights.x > fwWeights.z ? fwPosition.zy : fwPosition.xy)) * fwTexScale;
            fwMul = texture2D(fwAlbedo, fwTuv).rgb / fwAvg;
            fwBump = texture2D(fwHeightTex, fwTuv).g * 0.22;
          } else {
            vec2 pattern = fwPattern(fwPosition, fwWorldNormal);
            fwMul = vec3(pattern.x); fwBump = pattern.y;
          }
          diffuseColor.rgb *= mix(fwMul, vec3(0.6) + fwMul*0.4, fwToon*0.55);
          vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
          vec3 r1 = cross(q1,normal), r2 = cross(normal,q0);
          float det = dot(q0,r1);
          vec3 grad = sign(det)*(dFdx(fwBump)*r1 + dFdy(fwBump)*r2);
          normal = normalize(abs(det)*normal - grad*mix(1.0,0.45,fwToon));
        }
      `);
      shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
        float fwRim = pow(1.0-saturate(dot(normal,normalize(vViewPosition))),3.0);
        outgoingLight += diffuseColor.rgb * vec3(0.28,0.36,0.42) * fwRim * fwToon * 0.28;
        #include <opaque_fragment>
      `);
    };
    material.customProgramCacheKey = () => `${previousKey}/feudalworld-surface-v3`;
    material.needsUpdate = true;
  }
  uniforms.fwToon.value = look === "toon" ? 1 : 0;
  uniforms.fwTime.value = time;
  const set = look === "megascan" ? megascanSurface(surfaceById[uniforms.fwSurface.value] ?? "plain") : null;
  if (set) {
    uniforms.fwAlbedo.value = set.albedo;
    uniforms.fwHeightTex.value = set.height;
    uniforms.fwAvg.value.copy(set.avg);
    uniforms.fwTexScale.value = set.scale;
  }
  uniforms.fwTexMode.value = set?.ready ? 1 : 0;
}

export function createWorldMaterial(color: string, surface?: Surface): THREE.MeshStandardMaterial {
  surface ??= (Object.entries(palette).find(([, colors]) => colors?.split(" ").includes(color))?.[0] as Surface | undefined) ?? "stone";
  const material = new THREE.MeshStandardMaterial({ color, roughness: surface === "wood" ? 0.72 : 0.9, envMapIntensity: 0.55 });
  material.name = `Riverbend / ${surface} / ${color}`;
  material.userData.fwSurface = surfaceIds[surface];
  if (["#f5f1e5", "#376e73"].includes(color)) material.userData.fwSurface = 0;
  if (surface === "water") {
    material.roughness = 0.19; material.metalness = 0.15;
    material.transparent = true; material.opacity = 0.9;
    material.envMapIntensity = 1.4;
  }
  styleMaterial(material, "toon", 0);
  return material;
}
