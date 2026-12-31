/** The three.js side: canvas, light, camera and fingers. Draws only when something changed. */
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  RingGeometry,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Bounds, Point } from '../core/geometry';
import type { Layer, PlantLayer, Spot } from './garden';
import { Mesh as Model } from './mesh';
import { LEVELS, type Style } from './style';

export type Hit = { id: string; isPlant: boolean } | null;
export type Mark = { kind: 'plant'; spot: Spot } | { kind: 'bed'; ring: Point[]; z: number } | null;

const TAP_SLOP = 8; // px
const TAP_TIME = 500; // ms
/** A finger may miss a plant by this much; a mouse may not. */
const REACH = { touch: 22, mouse: 4 }; // px
const INK = 0x33403a;
/**
 * The view is too slow if half of so many frames in a row had to wait for this long. Where they
 * wait so long that `patience` is over before, a few are enough to tell.
 */
const SLOW = { frames: 12, few: 4, wait: 45, patience: 600 }; // ms
/** Where drawing takes longer than this, the picture is coarser while it moves. */
const GLIDE = { above: 11, pause: 170 }; // ms
/** How much of a turn that is left happens within a sixtieth of a second. */
const DAMPING = 0.12;
const TIMED = { frames: 3, most: 150 }; // ms
/** Where one looks from at first. */
const EYE = [-0.4, -0.95, 0.7] as const;
/** Sun and sky on the lowest level and on the others; `from` is where the sun stands. */
const LIGHT = {
  plain: { sun: 0xfff6e6, sunshine: 2.3, from: [-0.55, -0.5, 0.95], sky: 0xf6f9ff, earth: 0xcfcfb8, daylight: 2.1 },
  fine: { sun: 0xffe6c4, sunshine: 3.5, from: [-0.85, -0.35, 0.8], sky: 0xe2ecff, earth: 0xa8a67c, daylight: 2.6 },
} as const;

/** Yaw, pitch and distance of the eye as seen from what it looks at. */
function orbitOf(eye: Vector3, target: Vector3): [number, number, number] {
  const { x, y, z } = eye.clone().sub(target);
  return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y)), Math.hypot(x, y, z)];
}
function eyeAt(target: Vector3, yaw: number, pitch: number, distance: number): Vector3 {
  const flat = Math.cos(pitch) * distance;
  return new Vector3(Math.cos(yaw) * flat, Math.sin(yaw) * flat, Math.sin(pitch) * distance).add(target);
}

export class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(38, 1, 10, 50_000);
  private readonly controls: OrbitControls;
  private readonly sun = new DirectionalLight();
  private readonly sky = new HemisphereLight();
  private style: Style = LEVELS[0];
  private light: (typeof LIGHT)[keyof typeof LIGHT] = LIGHT.plain;
  private whole: Bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ground: Layer | null = null;
  private plants: PlantLayer | null = null;
  private spots = new Map<string, Spot>();
  private tops: Vector3[] = [];
  private readonly mark: Mesh[] = [];
  private frame = 0;
  private size = { width: 1, height: 1 };
  /** True until the user moves the view: only then a new size may fit it again. */
  private isHome = true;
  private home: Bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };

  /** Throws where the device has no WebGL. */
  constructor(private readonly canvas: HTMLCanvasElement, onTap: (hit: Hit) => void, private readonly onSlow: () => void) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // the sun stands still
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.screenSpacePanning = false; // two fingers push the ground, not the sky
    this.controls.maxPolarAngle = 1.5;
    this.controls.enableDamping = !this.calm;
    this.controls.dampingFactor = DAMPING;
    this.controls.addEventListener('change', () => this.redraw());
    this.controls.addEventListener('start', () => (this.isHome = false));
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sky, this.sun, this.sun.target);
    this.bindTaps(onTap);
    canvas.addEventListener('keydown', this.onKey);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
  }

  // --- what is shown ---

  setStyle(style: Style): void {
    this.style = style;
    this.waits = [];
    this.isHeavy = false;
    this.light = LIGHT[style.isFine ? 'fine' : 'plain'];
    this.renderer.toneMapping = style.isFine ? NeutralToneMapping : NoToneMapping;
    const { shadow } = this.sun;
    shadow.radius = style.isFine ? 2 : 1;
    if (shadow.mapSize.x !== style.shadows) {
      shadow.mapSize.set(style.shadows, style.shadows);
      shadow.map?.dispose(); // it is made anew in its new size
      shadow.map = null;
    }
    this.shine();
    this.resize(this.size.width, this.size.height);
  }
  private shine(): void {
    const { sun, sunshine, from, sky, earth, daylight } = this.light;
    this.sun.color.set(sun);
    this.sun.intensity = sunshine;
    this.sky.color.set(sky);
    this.sky.groundColor.set(earth);
    this.sky.intensity = daylight;
    const { minX, minY, maxX, maxY } = this.whole;
    const middle = new Vector3((minX + maxX) / 2, (minY + maxY) / 2, 0);
    const reach = Math.hypot(maxX - minX, maxY - minY) / 2 + 150;
    this.sun.target.position.copy(middle);
    this.sun.position.copy(middle).add(new Vector3(...from).normalize().multiplyScalar(reach * 2));
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: reach * 0.2, far: reach * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.controls.minDistance = 60;
    this.controls.maxDistance = reach * 7;
    this.camera.far = reach * 14;
    this.shadowsChanged();
  }

  setGround(ground: Layer, whole: Bounds): void {
    this.ground?.dispose();
    this.ground = ground;
    this.scene.add(ground.group);
    this.whole = whole;
    this.shine();
  }

  /** What is to fit into the view, also of plants that are not there this month, and the tops of the buildings. */
  setSpots(spots: Map<string, Spot>, tops: Vector3[]): void {
    this.spots = spots;
    this.tops = tops;
  }
  setPlants(plants: PlantLayer): void {
    this.plants?.dispose();
    this.plants = plants;
    this.scene.add(plants.group);
    this.shadowsChanged();
  }

  setMark(mark: Mark): void {
    for (const old of this.mark.splice(0)) {
      old.geometry.dispose();
      (old.material as MeshBasicMaterial).dispose();
      old.removeFromParent();
    }
    if (mark) {
      // Drawn twice: faintly through whatever stands in front, and clearly where it is seen.
      for (const isBehind of [true, false]) {
        const look = new MeshBasicMaterial({ color: INK, transparent: isBehind, opacity: isBehind ? 0.4 : 1, depthTest: !isBehind });
        const ring = mark.kind === 'plant' ? this.ringAt(mark.spot, look) : this.frameAt(mark.ring, mark.z, look);
        ring.renderOrder = isBehind ? 1 : 2;
        this.mark.push(ring);
        this.scene.add(ring);
      }
    }
    this.redraw();
  }
  private ringAt({ x, y, z, radius }: Spot, look: MeshBasicMaterial): Mesh {
    const r = Math.max(radius * 1.3, 7);
    const ring = new Mesh(new RingGeometry(r, r + Math.max(2.5, r * 0.12), 40), look);
    ring.position.set(x, y, z + 3);
    return ring;
  }
  private frameAt(outline: Point[], z: number, look: MeshBasicMaterial): Mesh {
    const band = new Model();
    band.band([...outline, ...outline.slice(0, 1)], 7, z + 3, z + 3, new Color(INK));
    return new Mesh(band.geometry(), look);
  }

  // --- where one looks from ---

  resize(width: number, height: number): void {
    if (!width || !height) return; // hidden behind another tab
    this.size = { width, height };
    this.renderer.setPixelRatio(this.sharpness(false));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.isHome) this.fit(this.home, false);
    else this.redraw();
  }

  /** The plan has changed under the view: fits it again unless the user has moved it. */
  refit(part: Bounds): void {
    if (this.isHome) this.fit(part, false);
    else this.home = part;
  }

  /** Shows this part of the plan whole with its plants, from the south and from above. */
  fit(part: Bounds, animated: boolean): void {
    this.home = part;
    this.isHome = true;
    const points: Vector3[] = [];
    for (const x of [part.minX, part.maxX]) {
      for (const y of [part.minY, part.maxY]) points.push(new Vector3(x, y, 0));
    }
    const plants = [...this.spots.values()].map(({ x, y, z, height }) => new Vector3(x, y, z + height));
    for (const top of [...plants, ...this.tops]) {
      if (top.x >= part.minX && top.x <= part.maxX && top.y >= part.minY && top.y <= part.maxY) points.push(top.clone());
    }
    const from = new Vector3(...EYE).normalize();
    const right = new Vector3().crossVectors(this.camera.up, from).normalize();
    const up = new Vector3().crossVectors(from, right);
    const middle = (axis: Vector3) => {
      const along = points.map((p) => p.dot(axis));
      return (Math.min(...along) + Math.max(...along)) / 2;
    };
    const target = new Vector3().addScaledVector(right, middle(right)).addScaledVector(up, middle(up));
    target.addScaledVector(from, -target.z / from.z); // down to the ground, which it turns about
    // Far enough that every point is inside: the larger of what width and height ask for.
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    let distance = 150;
    for (const point of points) {
      const p = point.sub(target);
      const [u, v] = [Math.abs(p.dot(right)) / this.camera.aspect, Math.abs(p.dot(up))];
      distance = Math.max(distance, p.dot(from) + (Math.max(u, v) * 1.12) / half);
    }
    this.moveTo(target.clone().addScaledVector(from, distance), target, animated);
  }

  zoomBy(factor: number): void {
    this.isHome = false;
    const { target, minDistance, maxDistance } = this.controls;
    const [yaw, pitch, away] = orbitOf(this.camera.position, target);
    const distance = Math.min(maxDistance, Math.max(minDistance, away / factor));
    this.moveTo(eyeAt(target, yaw, pitch, distance), target.clone(), true);
  }

  private turnBy(yaw: number, pitch: number): void {
    this.isHome = false;
    const { target } = this.controls;
    const [oldYaw, oldPitch, away] = orbitOf(this.camera.position, target);
    const newPitch = Math.min(1.5, Math.max(0.08, oldPitch + pitch));
    this.moveTo(eyeAt(target, oldYaw + yaw, newPitch, away), target.clone(), true);
  }

  private moving = 0;
  /** Goes around the garden, not straight through it, and takes the short way. */
  private moveTo(eye: Vector3, target: Vector3, animated: boolean): void {
    cancelAnimationFrame(this.moving);
    this.stopSwing();
    const fromTarget = this.controls.target.clone();
    const from = orbitOf(this.camera.position, fromTarget);
    const to = orbitOf(eye, target);
    const turn = Math.atan2(Math.sin(to[0] - from[0]), Math.cos(to[0] - from[0]));
    const set = (t: number) => {
      const at = this.controls.target.lerpVectors(fromTarget, target, t);
      const mixed = (i: 1 | 2) => from[i] + (to[i] - from[i]) * t;
      this.camera.position.copy(t < 1 ? eyeAt(at, from[0] + turn * t, mixed(1), mixed(2)) : eye);
      this.controls.update();
      this.redraw();
    };
    if (!animated || this.calm || document.hidden) return set(1);
    let begun = 0;
    const step = (now: number) => {
      begun ||= now;
      const t = Math.min(1, (now - begun) / 280);
      set(1 - (1 - t) ** 3);
      if (t < 1) this.moving = requestAnimationFrame(step);
    };
    this.moving = requestAnimationFrame(step);
  }

  /** OrbitControls drops what is left of a turn only while damping is off. */
  private stopSwing(): void {
    const { enableDamping } = this.controls;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = enableDamping;
  }

  // --- fingers and keys ---

  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => this.turnBy(-0.3, 0), ArrowRight: () => this.turnBy(0.3, 0),
      ArrowUp: () => this.turnBy(0, 0.2), ArrowDown: () => this.turnBy(0, -0.2),
      '+': () => this.zoomBy(1.4), '=': () => this.zoomBy(1.4), '-': () => this.zoomBy(1 / 1.4),
      '0': () => this.fit(this.home, true),
    };
    if (!act[event.key]) return;
    act[event.key]?.();
    event.preventDefault();
  };

  private bindTaps(onTap: (hit: Hit) => void): void {
    let press: { x: number; y: number; time: number } | null = null;
    let fingers = 0;
    this.canvas.addEventListener('pointerdown', (event) => {
      cancelAnimationFrame(this.moving);
      fingers += 1;
      press = fingers === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY, time: event.timeStamp } : null;
    });
    this.canvas.addEventListener('pointercancel', () => {
      fingers = Math.max(0, fingers - 1);
      press = null;
    });
    this.canvas.addEventListener('pointerup', (event) => {
      fingers = Math.max(0, fingers - 1);
      const start = press;
      press = null;
      if (!start || event.timeStamp - start.time > TAP_TIME) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP) return;
      const box = this.canvas.getBoundingClientRect();
      onTap(this.hitAt({ x: event.clientX - box.left, y: event.clientY - box.top }, event.pointerType === 'mouse'));
    });
    // See gestures.ts: without this Chromium swallows the next tap on a button.
    this.canvas.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
  }

  /** The plant under a point of the canvas, else the nearest within a finger's reach, else a bed. */
  private hitAt(at: Point, isMouse: boolean): Hit {
    const { width, height } = this.size;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((at.x / width) * 2 - 1, 1 - (at.y / height) * 2), this.camera);
    const first = (layer: Layer | null) => (layer ? ray.intersectObject(layer.group, true)[0] : undefined);
    const [plant, below] = [first(this.plants), first(this.ground)];
    const plantId = plant && plant.distance <= (below?.distance ?? Infinity) + 5 ? this.plants?.idAt(plant.object, plant.instanceId) : null;
    if (plantId) return { id: plantId, isPlant: true };
    let nearest = isMouse ? REACH.mouse : REACH.touch;
    let nearId: string | null = null;
    for (const [id, spot] of this.spots) {
      if (!this.plants?.shown.has(id)) continue;
      const p = this.toScreen(new Vector3(spot.x, spot.y, spot.z + spot.height / 2));
      const gap = Math.hypot(p.x - at.x, p.y - at.y);
      if (gap < nearest) [nearest, nearId] = [gap, id];
    }
    if (nearId) return { id: nearId, isPlant: true };
    const bedId = below && this.ground?.idAt(below.object, undefined);
    return bedId ? { id: bedId, isPlant: false } : null;
  }

  private toScreen(p: Vector3): Point {
    const { x, y } = p.project(this.camera);
    return { x: ((x + 1) / 2) * this.size.width, y: ((1 - y) / 2) * this.size.height };
  }

  // --- drawing ---

  private readonly onRestored = () => this.shadowsChanged();
  private shadowsChanged(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.redraw();
  }
  /** While plants are being built, frames wait for that and tell nothing about the device. */
  isBuilding = false;
  private waits: number[] = [];
  /** How long a frame had to wait tells whether the device is still busy with the one before. */
  private pace(wait: number): void {
    if (this.isBuilding) this.waits = [];
    if (this.isBuilding || !this.style.isFine) return;
    this.waits.push(wait);
    const { length } = this.waits;
    const isOver = length >= SLOW.few && this.waits.reduce((sum, ms) => sum + ms, 0) > SLOW.patience;
    if (length < SLOW.frames && !isOver) return;
    const usual = this.waits.sort((a, b) => a - b)[Math.floor(length / 2)] ?? 0;
    this.waits = [];
    if (usual > SLOW.wait) this.onSlow();
  }

  /** Drawing one picture takes a while here, so there are fewer pixels while the view moves. */
  private isHeavy = false;
  private sharpness(isMoving: boolean): number {
    return Math.min(window.devicePixelRatio, isMoving && this.isHeavy ? this.style.glide : this.style.sharpness);
  }
  private lastDrawn = 0;
  /** After so long without a new picture the view has come to rest: longer where a picture takes long. */
  private pause = GLIDE.pause;
  private rest = 0;
  private draw(isMoving: boolean): void {
    const sharpness = this.sharpness(isMoving);
    if (this.renderer.getPixelRatio() !== sharpness) this.renderer.setPixelRatio(sharpness);
    // Near and far follow the zoom, or thin surfaces would flicker through each other.
    this.camera.near = this.controls.getDistance() / 25;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }
  private redraw(): void {
    const asked = performance.now();
    this.frame ||= requestAnimationFrame((now) => {
      this.frame = 0;
      this.pace(performance.now() - asked);
      const since = now - this.lastDrawn;
      // The view swings out in the same time everywhere, however many frames that are.
      this.controls.dampingFactor = 1 - (1 - DAMPING) ** (since / 16.7);
      this.controls.update(); // calls for the next frame itself
      const isMoving = since < this.pause;
      this.lastDrawn = now;
      this.draw(isMoving);
      clearTimeout(this.rest);
      if (isMoving && this.isHeavy) this.rest = window.setTimeout(() => this.redraw(), this.pause * 1.2);
    });
  }

  /** How many milliseconds one picture takes while the view moves: draws a few and waits for each. */
  time(): number | null {
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) return null;
    const pixel = new Uint8Array(4);
    const finished = (isMoving: boolean) => {
      this.draw(isMoving);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // answers when all is drawn
    };
    const timed = (isMoving: boolean) => {
      finished(isMoving); // the first one also prepares what the others use again
      let [quickest, spent] = [Infinity, 0];
      for (let i = 0; i < TIMED.frames && spent < TIMED.most; i += 1) {
        const begun = performance.now();
        finished(isMoving);
        const ms = performance.now() - begun;
        quickest = Math.min(quickest, ms); // a slower one was held up by something else
        spent += ms;
      }
      return quickest;
    };
    this.isHeavy = false;
    const whole = timed(false);
    this.isHeavy = whole > GLIDE.above;
    const moving = this.isHeavy && this.sharpness(true) < this.sharpness(false) ? timed(true) : whole;
    this.pause = Math.max(GLIDE.pause, moving * 4);
    if (this.isHeavy) this.draw(false); // the last one was a coarse one
    return moving;
  }

  dispose(): void {
    clearTimeout(this.rest);
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.moving);
    this.setMark(null);
    cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener('keydown', this.onKey);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.controls.dispose();
    this.plants?.dispose();
    this.ground?.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // iOS allows only a few at a time
  }
}
