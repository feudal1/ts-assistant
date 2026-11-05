import * as THREE from "three";

export type WorldLook = "toon" | "cinematic";
export const LOOK_STORAGE_KEY = "feudalworld-look-v1";
export function readWorldLook(): WorldLook {
  try { return localStorage.getItem(LOOK_STORAGE_KEY) === "cinematic" ? "cinematic" : "toon"; } catch { return "toon"; }
}
export function saveWorldLook(look: WorldLook) {
  try { localStorage.setItem(LOOK_STORAGE_KEY, look); } catch { /* Storage can be disabled. */ }
}

type Surface = "plain" | "plaster" | "stone" | "wood" | "roof" | "grass" | "water";
const surfaceIds: Record<Surface, number> = { plain: 0, plaster: 1, stone: 2, wood: 3, roof: 4, grass: 5, water: 6 };
const palette: Partial<Record<Surface, string>> = {
  plaster: "#ecdfbd #d2c6ae #e3d9c2 #c8d0ba",
  roof: "#a7604a #587c7d #7f7356 #8f6554",
  grass: "#789367 #708f56 #94ad75 #657a60",
  wood: "#68503c #81684e #80674b #55746a #916643 #b68a60 #6a594a #645449 #86745c #655449 #987e59 #b7986b #806b54 #a6895e #a88c69 #92764f #7c6550 #b9996b",
};

// World coordinates keep grain and masonry at a consistent size on merged/scaled meshes.
const surfaceGLSL = /* glsl */`
uniform float fwToon;
uniform float fwSurface;
uniform float fwTime;
varying vec3 fwPosition;
float fwHash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float fwNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(fwHash(i),fwHash(i+vec2(1,0)),f.x),mix(fwHash(i+vec2(0,1)),fwHash(i+vec2(1)),f.x),f.y);
}
vec2 fwPattern(vec3 p, vec3 n) {
  vec3 weights = abs(n);
  vec2 uv = weights.y > max(weights.x, weights.z) ? p.xz : (weights.x > weights.z ? p.zy : p.xy);
  float grain = fwNoise(uv * 24.0);
  float shade = 0.97 + 0.06 * grain, height = grain * 0.025;
  if (fwSurface > 1.5 && fwSurface < 2.5 || fwSurface > 3.5 && fwSurface < 4.5) {
    bool roof = fwSurface > 3.5;
    vec2 tiles = uv * (roof ? vec2(3.4,5.2) : vec2(2.0,2.8));
    tiles.x += mod(floor(tiles.y),2.0)*0.5;
    vec2 edge = min(fract(tiles),1.0-fract(tiles));
    vec2 aa = max(fwidth(tiles),vec2(0.004));
    float mortar = min(smoothstep(0.015,0.04+aa.x,edge.x),smoothstep(0.018,0.045+aa.y,edge.y));
    float tile = fwHash(floor(tiles));
    shade = mix(0.63,0.88+tile*0.22,mortar) + grain*0.045;
    height = mortar * (roof ? 0.09 : 0.055) + grain*0.015;
  } else if (fwSurface > 2.5 && fwSurface < 3.5) {
    float grainLine = sin(uv.x*85.0 + fwNoise(uv*vec2(4.0,0.6))*12.0);
    shade = 0.88 + grainLine*0.065 + fwNoise(uv*vec2(3,0.5))*0.14;
    height = grainLine*0.012;
  } else if (fwSurface > 4.5 && fwSurface < 5.5) {
    shade = 0.82 + fwNoise(uv*0.8)*0.3 + grain*0.1;
    height = grain*0.045;
  } else if (fwSurface > 5.5) {
    float waves = sin(p.x*3.2 + p.z*1.6 + fwTime*1.1) + sin(p.z*6.0-p.x*1.2-fwTime*1.5)*0.45;
    height = waves*0.11;
    shade = 0.9 + waves*0.08 + pow(max(0.0,sin(p.x*7.0+p.z*4.0+fwTime)),20.0)*0.2;
  }
  return vec2(shade,height);
}
`;

/** Retains original maps, skinning, alpha and PBR reflections while adding a soft cel ramp. */
export function styleMaterial(material: THREE.MeshStandardMaterial, look: WorldLook, time: number) {
  let uniforms = material.userData.fwUniforms as { fwToon: { value: number }; fwTime: { value: number }; fwSurface: { value: number } } | undefined;
  if (!uniforms) {
    uniforms = { fwToon: { value: 1 }, fwTime: { value: time }, fwSurface: { value: material.userData.fwSurface ?? 0 } };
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
          vec2 pattern = fwPattern(fwPosition, fwWorldNormal);
          diffuseColor.rgb *= mix(pattern.x, 0.6 + pattern.x*0.4, fwToon*0.55);
          vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
          vec3 r1 = cross(q1,normal), r2 = cross(normal,q0);
          float det = dot(q0,r1);
          vec3 grad = sign(det)*(dFdx(pattern.y)*r1 + dFdy(pattern.y)*r2);
          normal = normalize(abs(det)*normal - grad*mix(1.0,0.45,fwToon));
        }
      `);
      shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
        float fwRim = pow(1.0-saturate(dot(normal,normalize(vViewPosition))),3.0);
        outgoingLight += diffuseColor.rgb * vec3(0.28,0.36,0.42) * fwRim * fwToon * 0.28;
        #include <opaque_fragment>
      `);
    };
    material.customProgramCacheKey = () => `${previousKey}/feudalworld-surface-v1`;
    material.needsUpdate = true;
  }
  uniforms.fwToon.value = look === "toon" ? 1 : 0;
  uniforms.fwTime.value = time;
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
