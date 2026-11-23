import * as THREE from "three";
import { createVillagePlayer, createVillageWorld, VILLAGE_HORSE, VILLAGE_LANDMARKS, VILLAGE_SPAWN, WORLD_SCALE } from "./villageWorld";
import { animateHorse, createHorse, dismount, followRider, mount, mountOf, nearHorse, standable } from "./horse";
import { carOf, enterCar, exitCar, nearCar, stepCar, syncCarCollider, type RaceCar } from "./car";
import { loadRaceCar } from "./carModel";
import { attachClassroomFurniture } from "./classroomFurniture";
import { groundHeight, moveInWorld } from "./worldPhysics";
import { updateRunToggle } from "./playerInput";
import { createWorldVisuals } from "./worldVisuals";
import { readWorldLook, saveWorldLook } from "./worldMaterials";
import "./standalone.css";

const host = document.querySelector<HTMLElement>("#game")!;

function startGame() {
  const tBoot = performance.now();
  const mark = (name: string) => console.log(`[fw-boot] ${name} ${Math.round(performance.now() - tBoot)}ms`);
  // The composer pipeline ends with FXAA, so MSAA on the canvas framebuffer is
  // never displayed — disabling it saves a large multi-sampled GPU buffer.
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  mark("renderer");
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.domElement.setAttribute("aria-label", "小镇 3D 场景，WASD 移动，E 交互");
  renderer.domElement.tabIndex = 0;
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const world = createVillageWorld();
  mark("createVillageWorld");
  scene.add(world.group);
  const player = createVillagePlayer();
  scene.add(player.root);
  const horse = createHorse();
  horse.root.position.set(VILLAGE_HORSE.x * WORLD_SCALE, 0, VILLAGE_HORSE.z * WORLD_SCALE);
  horse.root.rotation.y = VILLAGE_HORSE.yaw;
  scene.add(horse.root);
  const carSpot = world.group.userData.feudalworldCar as { x: number; z: number; yaw: number; collider?: Parameters<typeof syncCarCollider>[1] };
  let car: RaceCar | null = null;
  loadRaceCar().then((item) => {
    car = item;
    item.root.position.set(carSpot.x, groundHeight(carSpot.x, carSpot.z, world.collision), carSpot.z);
    item.root.rotation.y = carSpot.yaw; item.heading = carSpot.yaw;
    scene.add(item.root);
  }).catch(() => { /* The car is optional; the town still runs without it. */ });
  void attachClassroomFurniture(world.group).catch(() => { /* Optional Megascans props; keep block furniture when absent. */ });
  let footY = 0;
  function toggleRide() {
    const driving = carOf(player.root);
    if (driving) {
      const carY = driving.car.root.position.y;
      const others = { ...world.collision, colliders: world.collision.colliders.filter((c) => c !== carSpot.collider) };
      exitCar(player.root, (x, z) => standable(others, x, z, carY));
      player.root.visible = true;
      footY = player.root.position.y;
    } else if (car && nearCar(player.root, car)) {
      enterCar(player.root, car, carSpot.collider);
    } else if (mountOf(player.root)) { dismount(player.root, (x, z) => standable(world.collision, x, z, footY)); footY = player.root.position.y; }
    else if (nearHorse(player.root, horse)) { mount(player.root, horse); }
  }
  const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 7000);
  const visuals = createWorldVisuals(renderer, scene, camera, true);
  mark("createWorldVisuals");
  let look = readWorldLook(); visuals.setLook(look);
  const keys = new Set<string>();
  const orbit = { yaw: 0, pitch: 0.55, distance: 300, dragging: false, x: 0, y: 0 };
  let progress = 0;
  let elapsed = 0;
  let lastSave = 0;
  let nearIndex = -1;
  let dialogUntil = 0;
  let lastMap = 0;
  const storageKey = "feudalworld-riverbend-v1";
  const saveState = () => {
    try { localStorage.setItem(storageKey, JSON.stringify({ progress, x: player.root.position.x, z: player.root.position.z })); } catch { /* Private browsing can disable storage. */ }
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Number.isInteger(saved?.progress) && saved.progress >= 0 && saved.progress <= 4) progress = saved.progress;
    // Progress is durable; start at the entrance so an old save cannot place the player inside new walls.
  } catch { /* Start a new visit if an older save is invalid. */ }

  const hud = document.createElement("div");
  hud.className = "fw-hud";
  hud.innerHTML = `
    <div class="fw-top"><div><div class="fw-brand">FEUDALWORLD</div><h1 class="fw-place">河湾小镇</h1><p class="fw-subtitle">RIVERBEND · A QUIET PLACE TO BEGIN</p></div><div class="fw-actions"><button id="respawn" type="button">回到镇口</button><button id="fullscreen" type="button">全屏</button></div></div>
    <section class="fw-quest" aria-label="探索任务"><div class="fw-label">FIRST STEPS / 初到河湾</div><h2 id="quest-title"></h2><p id="quest-detail"></p><div class="fw-steps" aria-hidden="true"><i></i><i></i><i></i><i></i></div></section>
    <div class="fw-controls"><div><span>W A S D</span> 移动　<span>SHIFT</span> 快跑　<span>E</span> 交互　<span>R</span> 上/下马 · 开车</div><div>拖动画面转动视角 · 滚轮调整距离 · 手柄左摇杆移动 · 按下左摇杆切换走 / 跑</div></div>
    <section class="fw-minimap" aria-label="小镇地图"><header><span>河湾 · MAP</span><span>N ↑</span></header><canvas id="minimap" width="328" height="290"></canvas></section>
    <button class="fw-prompt" type="button" hidden><kbd>E</kbd><span></span></button>
    <div class="fw-dialog" role="status" hidden><strong></strong><p></p></div>
    <div class="fw-save">单人探索 · 进度自动保存在此浏览器</div>
    <nav class="fw-touch" aria-label="触屏方向键"><button data-key="KeyW" aria-label="向前">↑</button><button data-key="KeyA" aria-label="向左">←</button><button data-key="KeyS" aria-label="向后">↓</button><button data-key="KeyD" aria-label="向右">→</button></nav>`;
  host.append(hud);
  const lookButton = document.createElement("button");
  lookButton.type = "button"; lookButton.setAttribute("aria-label", "切换画面风格");
  const lookLabels: Record<typeof look, string> = { toon: "画风 · 卡通", cinematic: "画风 · 电影", megascan: "画风 · 写实" };
  const lookOrder: typeof look[] = ["toon", "cinematic", "megascan"];
  const updateLookButton = () => { lookButton.textContent = lookLabels[look]; };
  updateLookButton(); hud.querySelector(".fw-actions")!.prepend(lookButton);
  lookButton.addEventListener("click", () => {
    look = lookOrder[(lookOrder.indexOf(look) + 1) % lookOrder.length];
    saveWorldLook(look); visuals.setLook(look); updateLookButton();
  });
  const ui = <T extends HTMLElement>(selector: string) => hud.querySelector<T>(selector)!;
  const prompt = ui<HTMLButtonElement>(".fw-prompt");
  const dialog = ui<HTMLDivElement>(".fw-dialog");
  const map = ui<HTMLCanvasElement>("#minimap").getContext("2d")!;
  const questDetails = ["在镇口右侧找到告示牌，按 E 查看。", "沿主路向前，去喷泉边听听水声。", "去广场西侧的红顶旅舍，门是敞开的。", "沿东侧小路，去河畔木栈台。", "小镇初探完成。进屋看看，或到桥上散散步。"];
  function updateQuest() {
    ui("#quest-title").textContent = progress < 4 ? `${progress + 1}. ${VILLAGE_LANDMARKS[progress].name}` : "欢迎留在河湾";
    ui("#quest-detail").textContent = questDetails[progress];
    hud.querySelectorAll(".fw-steps i").forEach((item, i) => item.classList.toggle("done", i < progress));
  }
  updateQuest();

  function interact() {
    if (nearIndex < 0) return;
    const landmark = VILLAGE_LANDMARKS[nearIndex];
    dialog.querySelector("strong")!.textContent = landmark.name;
    dialog.querySelector("p")!.textContent = landmark.text;
    dialog.hidden = false;
    dialogUntil = elapsed + 6;
    if (nearIndex === progress) { progress += 1; updateQuest(); saveState(); }
  }
  prompt.addEventListener("click", interact);
  ui("#respawn").addEventListener("click", () => {
    if (mountOf(player.root) || carOf(player.root)) toggleRide();
    player.root.visible = true;
    player.root.position.set(VILLAGE_SPAWN.x, 0, VILLAGE_SPAWN.z);
    orbit.yaw = 0; orbit.pitch = 0.55; orbit.distance = 300; keys.clear(); saveState();
  });
  ui("#fullscreen").addEventListener("click", () => {
    const request = document.fullscreenElement ? document.exitFullscreen() : host.requestFullscreen();
    request.catch(() => { ui("#fullscreen").textContent = "浏览器不支持"; });
  });
  window.addEventListener("keydown", (event) => {
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
    keys.add(event.code);
    if (event.code === "KeyE" && !event.repeat) interact();
    if (event.code === "KeyR" && !event.repeat) toggleRide();
    if (event.code === "Escape") { keys.clear(); dialog.hidden = true; }
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  window.addEventListener("blur", () => { keys.clear(); orbit.dragging = false; });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { keys.clear(); saveState(); } });
  const canvas = renderer.domElement;
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    orbit.dragging = true; orbit.x = event.clientX; orbit.y = event.clientY;
    canvas.setPointerCapture(event.pointerId); canvas.focus();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!orbit.dragging) return;
    orbit.yaw -= (event.clientX - orbit.x) * 0.005;
    orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + (event.clientY - orbit.y) * 0.004, 0.13, 1.1);
    orbit.x = event.clientX; orbit.y = event.clientY;
  });
  canvas.addEventListener("pointerup", () => { orbit.dragging = false; });
  canvas.addEventListener("pointercancel", () => { orbit.dragging = false; });
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault(); orbit.distance = THREE.MathUtils.clamp(orbit.distance + event.deltaY * 0.1, 55, 420);
  }, { passive: false });
  hud.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((button) => {
    button.addEventListener("pointerdown", (event) => { event.preventDefault(); keys.add(button.dataset.key!); button.setPointerCapture(event.pointerId); });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, () => keys.delete(button.dataset.key!));
  });
  function resize() { camera.aspect = host.clientWidth / host.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(host.clientWidth, host.clientHeight); visuals.resize(host.clientWidth, host.clientHeight); }
  window.addEventListener("resize", resize); resize();
  const target = new THREE.Vector3();
  const cameraPosition = new THREE.Vector3();
  const cameraRay = new THREE.Raycaster();
  const cameraDirection = new THREE.Vector3();
  const waypoint = new THREE.Mesh(new THREE.TorusGeometry(0.7 * WORLD_SCALE, 0.045 * WORLD_SCALE, 4, 20), new THREE.MeshBasicMaterial({ color: "#f4d684", depthTest: false, transparent: true, opacity: 0.85 }));
  waypoint.rotation.x = -Math.PI / 2; waypoint.renderOrder = 10; scene.add(waypoint);
  function drawMap() {
    const bounds = world.collision.bounds;
    const mapScale = Math.min(316 / (bounds.maxX - bounds.minX), 276 / (bounds.maxZ - bounds.minZ));
    const px = (value: number) => 164 + (value - (bounds.minX + bounds.maxX) / 2) * mapScale;
    const pz = (value: number) => 145 + (value - (bounds.minZ + bounds.maxZ) / 2) * mapScale;
    map.clearRect(0, 0, 328, 290);
    map.fillStyle = "#789367"; map.fillRect(0, 0, 328, 290);
    const mapData = world.group.userData.feudalworldMap;
    map.fillStyle = "#75a6a8";
    map.fillRect(px(mapData.river.minX * WORLD_SCALE), pz(mapData.river.minZ * WORLD_SCALE),
      (mapData.river.maxX - mapData.river.minX) * mapScale, (mapData.river.maxZ - mapData.river.minZ) * mapScale);
    for (const surface of [...(world.collision.surfaces ?? [])].sort((a, b) => a.height - b.height)) {
      if (surface.elevated && surface.height > player.root.position.y + 3 * WORLD_SCALE) continue;
      const tier = Math.min(4, Math.max(0, Math.floor(surface.height / WORLD_SCALE / 6.4 + 0.01)));
      map.fillStyle = ["#afba86", "#b8b894", "#c2b99c", "#c9b79a", "#d3c5a5"][tier];
      map.fillRect(px(surface.minX), pz(surface.minZ),
        Math.max(1, (surface.maxX - surface.minX) * mapScale),
        Math.max(1, (surface.maxZ - surface.minZ) * mapScale));
    }
    for (const lane of mapData.lanes) {
      map.beginPath();map.lineWidth = Math.max(1, lane.width * mapScale);map.lineJoin = "round";
      map.strokeStyle = lane.height ? "#8c795f" : "#d4c5a2";
      lane.points.forEach(([x, z]: number[], i: number) => {
        if (i) map.lineTo(px(x * WORLD_SCALE), pz(z * WORLD_SCALE));
        else map.moveTo(px(x * WORLD_SCALE), pz(z * WORLD_SCALE));
      });
      map.stroke();
    }
    map.fillStyle = "#4f5c45";map.font = "bold 9px sans-serif";map.textAlign = "center";
    for (const [x, z, label] of [[-23, 5, "折返楼梯"], [0, 1, "广场"], [-23, -21, "西侧街区"], [18, -10, "东侧街区"], [27, 0, "河畔桥"]] as const)
      map.fillText(label, px(x * WORLD_SCALE), pz(z * WORLD_SCALE) + 3);
    map.fillStyle = "#c7d0b4";
    for (const wall of world.collision.colliders) {
      if ((wall.minY ?? 0) > player.root.position.y + 2 * WORLD_SCALE) continue;
      map.fillRect(px(wall.minX), pz(wall.minZ), Math.max(1, (wall.maxX - wall.minX) * mapScale),
        Math.max(1, (wall.maxZ - wall.minZ) * mapScale));
    }
    if (progress < 4) {
      const point = VILLAGE_LANDMARKS[progress];map.fillStyle = "#f3d17b";
      map.beginPath();map.arc(px(point.x * WORLD_SCALE), pz(point.z * WORLD_SCALE), 6, 0, Math.PI * 2);map.fill();
    }
    map.save();map.translate(px(player.root.position.x), pz(player.root.position.z));map.rotate(-player.root.rotation.y);
    map.fillStyle = "#fff8e2";map.beginPath();map.moveTo(0, 7);map.lineTo(-5, -5);map.lineTo(5, -5);map.closePath();map.fill();map.restore();
  }
  drawMap();
  let previousTime = performance.now();
  let padInteract = false;
  let padRide = false;
  const runToggle = { running: false, pressed: false };
  function frame(now: number) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - previousTime) / 1000, 0.05); previousTime = now; elapsed += dt;
    let ax = Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft"));
    let az = Number(keys.has("KeyS") || keys.has("ArrowDown")) - Number(keys.has("KeyW") || keys.has("ArrowUp"));
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    if (pad) {
      const deadzone = (v: number) => Math.abs(v) > 0.18 ? v : 0;
      ax += deadzone(pad.axes[0] ?? 0); az += deadzone(pad.axes[1] ?? 0);
      orbit.yaw -= deadzone(pad.axes[2] ?? 0) * dt * 1.8;
      orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + deadzone(pad.axes[3] ?? 0) * dt, 0.13, 1.1);
      const pressed = Boolean(pad.buttons[0]?.pressed);if (pressed && !padInteract) interact();padInteract = pressed;
      const ride = Boolean(pad.buttons[2]?.pressed);if (ride && !padRide) toggleRide();padRide = ride;
    }
    if (!pad) runToggle.running = false;
    const padRunning = updateRunToggle(runToggle, Boolean(pad?.buttons[10]?.pressed));
    const magnitude = Math.min(1, Math.hypot(ax, az));
    const riding = mountOf(player.root);
    const driving = carOf(player.root);
    // Physics runs at hoof / foot level; the rider is lifted onto the saddle after the move.
    player.root.position.y = footY;
    let groundSpeed = 0;
    if (driving?.car) {
      const throttle = THREE.MathUtils.clamp(-az, -1, 1);
      const steer = THREE.MathUtils.clamp(ax, -1, 1);
      const boost = keys.has("ShiftLeft") || keys.has("ShiftRight") || padRunning;
      stepCar(driving.car, throttle, steer, boost, dt, world.collision);
      footY = driving.car.root.position.y;
      player.root.position.set(driving.car.root.position.x, footY, driving.car.root.position.z);
      player.root.rotation.y = driving.car.heading;
      player.root.visible = false;
      [...player.arms, ...player.legs].forEach((limb) => { limb.rotation.x *= Math.exp(-dt * 15); });
    } else if (magnitude > 0.01) {
      const length = Math.hypot(ax, az);ax /= length; az /= length;
      const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight") || padRunning ? 5.8 : 3.1) * WORLD_SCALE * magnitude * (riding?.speed ?? 1);
      const dx = (ax * Math.cos(orbit.yaw) + az * Math.sin(orbit.yaw)) * speed * dt;
      const dz = (-ax * Math.sin(orbit.yaw) + az * Math.cos(orbit.yaw)) * speed * dt;
      const moved = moveInWorld(player.root.position.x, player.root.position.z, dx, dz, (riding ? 0.48 : 0.28) * WORLD_SCALE, world.collision, player.root.position.y);
      const actualMove = Math.hypot(moved.x - player.root.position.x, moved.z - player.root.position.z);
      player.root.position.set(moved.x, groundHeight(moved.x, moved.z, world.collision, player.root.position.y), moved.z);
      groundSpeed = dt > 0 ? actualMove / dt : 0;
      const yawDelta = Math.atan2(Math.sin(Math.atan2(dx, dz) - player.root.rotation.y), Math.cos(Math.atan2(dx, dz) - player.root.rotation.y));
      player.root.rotation.y += yawDelta * Math.min(1, dt * 13);
      const swing = actualMove > 0.01 ? Math.sin(elapsed * (speed > 50 ? 13 : 9)) * 0.55 : 0;
      player.arms.forEach((arm, index) => { arm.rotation.x = index ? swing : -swing; });
      player.legs.forEach((leg, index) => { leg.rotation.x = index ? -swing : swing; });
    } else {
      [...player.arms, ...player.legs].forEach((limb) => { limb.rotation.x *= Math.exp(-dt * 15); });
    }
    footY = player.root.position.y;
    if (riding) {
      followRider(player.root, footY, groundSpeed, dt, elapsed);
      player.root.position.y = footY + riding.lift;
    } else {
      animateHorse(horse, 0, dt, elapsed);
      if (driving) player.root.position.y = footY + driving.lift;
    }
    target.copy(player.root.position).y += 13;
    cameraPosition.set(target.x + Math.sin(orbit.yaw) * orbit.distance * Math.cos(orbit.pitch), target.y + Math.sin(orbit.pitch) * orbit.distance, target.z + Math.cos(orbit.yaw) * orbit.distance * Math.cos(orbit.pitch));
    cameraDirection.copy(cameraPosition).sub(target);
    cameraRay.set(target, cameraDirection.clone().normalize());
    cameraRay.far = cameraDirection.length();
    const obstacle = cameraRay.intersectObjects(world.group.children, true)[0];
    if (obstacle && obstacle.distance < cameraRay.far) {
      cameraPosition.copy(target).addScaledVector(cameraDirection.normalize(), Math.max(8, obstacle.distance - 1.5));
    }
    cameraPosition.y = Math.max(cameraPosition.y, (world.collision.sceneryHeight?.(cameraPosition.x, cameraPosition.z) ?? 0) + 6);
    camera.position.lerp(cameraPosition, elapsed < 0.1 || obstacle ? 1 : 1 - Math.exp(-dt * 10));camera.lookAt(target);
    nearIndex = -1;
    let closest = 3.3 * WORLD_SCALE;
    VILLAGE_LANDMARKS.forEach((landmark, index) => {
      const distance = Math.hypot(player.root.position.x - landmark.x * WORLD_SCALE, player.root.position.z - landmark.z * WORLD_SCALE);
      if (distance < closest) { nearIndex = index; closest = distance; }
    });
    prompt.hidden = nearIndex < 0;
    if (nearIndex >= 0) prompt.querySelector("span")!.textContent = VILLAGE_LANDMARKS[nearIndex].name;
    if (elapsed > dialogUntil) dialog.hidden = true;
    waypoint.visible = progress < 4;
    if (progress < 4) waypoint.position.set(VILLAGE_LANDMARKS[progress].x * WORLD_SCALE, 0.9 + Math.sin(elapsed * 2) * 0.3, VILLAGE_LANDMARKS[progress].z * WORLD_SCALE);
    world.clouds.position.x = Math.sin(elapsed * 0.025) * 4;
    if (car) syncCarCollider(car, carSpot.collider, Boolean(driving));
    if (elapsed - lastMap > 0.12) { drawMap(); lastMap = elapsed; }
    if (elapsed - lastSave > 5) { saveState(); lastSave = elapsed; }
    visuals.render(elapsed, dt);
  }
  requestAnimationFrame(frame);
  // Read-only development handle used by the browser smoke test.
  Object.assign(window, { __feudalWorld: { player: player.root, horse: horse.root, get car() { return (car as RaceCar | null)?.root ?? null; }, get riding() { return Boolean(mountOf(player.root)); }, get driving() { return Boolean(carOf(player.root)); }, world, scene, renderer, camera, orbit, get progress() { return progress; } } });
}

try { startGame(); } catch (error) {
  host.innerHTML = '<div class="fw-fatal"><h1>FeudalWorld 暂时无法启动</h1><p>请使用支持 WebGL 的浏览器，并开启硬件加速后重试。</p><p id="error-detail"></p></div>';
  host.querySelector("#error-detail")!.textContent = error instanceof Error ? error.message : String(error);
}
