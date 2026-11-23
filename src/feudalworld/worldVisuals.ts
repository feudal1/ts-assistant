import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { styleMaterial, type WorldLook } from "./worldMaterials";

/** Shared by the full viewer and offline game. No remote HDRs or texture downloads. */
export function createWorldVisuals(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, village: boolean) {
  const original = { environment: scene.environment, fog: scene.fog, background: scene.background,
    intensity: scene.environmentIntensity, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure,
    shadowType: renderer.shadowMap.type };
  const sky = new Sky(); sky.name = "Riverbend atmosphere"; sky.scale.setScalar(18000); sky.frustumCulled = false;
  const sunDirection = new THREE.Vector3(-0.52, 0.68, 0.5).normalize();
  sky.material.uniforms.turbidity.value = 3.2;
  sky.material.uniforms.rayleigh.value = 1.6;
  sky.material.uniforms.mieCoefficient.value = 0.004;
  sky.material.uniforms.mieDirectionalG.value = 0.82;
  sky.material.uniforms.sunPosition.value.copy(sunDirection);
  sky.material.uniforms.showSunDisc.value = false;
  const envScene = new THREE.Scene(); envScene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(envScene, 0.04, 0.1, 40000);
  pmrem.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.075;
  // The physical sky contains HDR radiance. Keep its visible backdrop below the
  // bloom threshold so the entire horizon does not bleed white into the town.
  sky.material.fragmentShader = sky.material.fragmentShader.replace(
    "gl_FragColor = vec4( texColor, 1.0 );",
    "gl_FragColor = vec4( min(texColor * 0.18, vec3(0.85)), 1.0 );",
  );
  sky.material.needsUpdate = true;
  const lights = new THREE.Group(); lights.name = "Riverbend lighting";
  if (village) {
    sky.scale.setScalar(camera instanceof THREE.PerspectiveCamera ? camera.far : 2000);
    scene.background = null; scene.add(sky);
    scene.fog = new THREE.Fog("#bad3cf", 900, 5600);
    lights.add(new THREE.HemisphereLight("#c4e6ff", "#827257", 0.75));
    const sun = new THREE.DirectionalLight("#ffe1ac", 2.4);
    sun.position.copy(sunDirection).multiplyScalar(800);
    sun.target.position.set(0, 130, 0);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -510, right: 510, top: 510, bottom: -510, near: 10, far: 1600 });
    sun.shadow.bias = -0.00012; sun.shadow.normalBias = 0.35;
    lights.add(sun, sun.target);
    const fill = new THREE.DirectionalLight("#9fc9f5", 0.45); fill.position.set(200,160,-300); lights.add(fill);
    scene.add(lights);
  }
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new SSAOPass(scene, camera, 512, 512, 12);
  ao.kernelRadius = 9;
  // AO alone is multiplied over the existing render, including transparent materials.
  ao.output = SSAOPass.OUTPUT.Default;
  composer.addPass(ao);
  const bloom = new UnrealBloomPass(new THREE.Vector2(512,512), 0.16, 0.5, 1.5); composer.addPass(bloom);
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, toon: { value: 1 } },
    vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
    fragmentShader: `uniform sampler2D tDiffuse; uniform float toon; varying vec2 vUv;
      void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb;
        float l=dot(c,vec3(0.2126,0.7152,0.0722)); c=mix(vec3(l),c,mix(1.04,1.13,toon));
        c *= mix(vec3(1.025,1.0,0.97),vec3(1.0,1.015,1.015),toon);
        float vignette=smoothstep(0.15,0.8,length((vUv-0.5)*vec2(1.0,0.85)));
        gl_FragColor=vec4(c*(1.0-vignette*0.13),1.0); }`,
  });
  composer.addPass(grade); composer.addPass(new OutputPass());
  const fxaa = new ShaderPass(FXAAShader); composer.addPass(fxaa);
  let look: WorldLook = "toon", lastScan = -1;
  const materials = new Set<THREE.MeshStandardMaterial>();
  function setLook(value: WorldLook) {
    look = value; grade.uniforms.toon.value = value === "toon" ? 1 : 0;
    renderer.toneMappingExposure = value === "toon" ? 0.92 : 0.85;
    bloom.strength = value === "toon" ? 0.12 : 0.2;
    materials.forEach(material => styleMaterial(material, look, 0));
    scene.userData.feudalworldLook = value;
  }
  function resize(width: number, height: number) {
    // Bound post-processing buffers: SSAO and bloom allocate several full-res
    // HDR targets, so an uncapped DPR can turn a 4K window into ~1GB of GPU
    // memory. 4.5Mpx keeps a native 1440p screen unaffected.
    const maxPixels = 4.5e6;
    const ratio = Math.min(renderer.getPixelRatio(), 1.5, Math.sqrt(maxPixels / (width * height)));
    composer.setPixelRatio(ratio); composer.setSize(width,height);
    fxaa.uniforms.resolution.value.set(1/(width*ratio),1/(height*ratio));
    ao.enabled = width >= 700; // Keep phones on a single scene render.
    // AO radius is in scene units; imported stages can be kilometers wide.
    ao.enabled &&= village;
  }
  return {
    setLook, resize,
    render(time: number, delta: number) {
      // First-person and third-person cameras change FOV without a viewport resize.
      ao.ssaoMaterial.uniforms.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
      ao.ssaoMaterial.uniforms.cameraInverseProjectionMatrix.value.copy(camera.projectionMatrixInverse);
      if (camera instanceof THREE.PerspectiveCamera) {
        ao.ssaoMaterial.uniforms.cameraNear.value = camera.near;
        ao.ssaoMaterial.uniforms.cameraFar.value = camera.far;
        ao.minDistance = 0.03 / camera.far;
        ao.maxDistance = 25 / camera.far;
      }
      if (time-lastScan > 0.5 || lastScan < 0) {
        materials.clear();
        scene.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (material instanceof THREE.MeshStandardMaterial) materials.add(material);
          }
        });
        lastScan = time;
      }
      materials.forEach(material => styleMaterial(material,look,time));
      if (village) sky.position.copy(camera.position);
      composer.render(delta);
    },
    dispose() {
      materials.forEach(material => styleMaterial(material, "cinematic", 0));
      lights.removeFromParent(); sky.removeFromParent(); sky.geometry.dispose(); sky.material.dispose();
      scene.environment = original.environment; scene.environmentIntensity = original.intensity;
      scene.fog = original.fog; scene.background = original.background;
      renderer.toneMapping = original.toneMapping; renderer.toneMappingExposure = original.exposure;
      renderer.shadowMap.type = original.shadowType;
      delete scene.userData.feudalworldLook;
      environment.dispose();
      composer.passes.forEach(pass => pass.dispose()); composer.dispose(); materials.clear();
    },
  };
}
