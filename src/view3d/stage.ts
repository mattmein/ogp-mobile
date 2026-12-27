/** The three.js side: canvas, light, camera and fingers. Draws only when something changed. */
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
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

export type Hit = { id: string; isPlant: boolean } | null;
export type Mark = { kind: 'plant'; spot: Spot } | { kind: 'bed'; ring: Point[]; z: number } | null;

const TAP_SLOP = 8; // px
const TAP_TIME = 500; // ms
/** A finger may miss a plant by this much; a mouse may not. */
const REACH = { touch: 22, mouse: 4 }; // px
const INK = 0x33403a;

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
  private readonly sun = new DirectionalLight(0xfff6e6, 2.3);
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ground: Layer | null = null;
  private plants: PlantLayer | null = null;
  private spots = new Map<string, Spot>();
  private readonly mark: Mesh[] = [];
  private frame = 0;
  private size = { width: 1, height: 1 };
  /** True until the user moves the view: only then a new size may fit it again. */
  private isHome = true;
  private home: Bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };

  /** Throws where the device has no WebGL. */
  constructor(private readonly canvas: HTMLCanvasElement, onTap: (hit: Hit) => void) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // the sun stands still
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.screenSpacePanning = false; // two fingers push the ground, not the sky
    this.controls.maxPolarAngle = 1.5;
    this.controls.enableDamping = !this.calm;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => this.redraw());
    this.controls.addEventListener('start', () => (this.isHome = false));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.scene.add(new HemisphereLight(0xf6f9ff, 0xcfcfb8, 2.1), this.sun, this.sun.target);
    this.bindTaps(onTap);
    canvas.addEventListener('keydown', this.onKey);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
  }

  // --- what is shown ---

  setGround(ground: Layer, whole: Bounds): void {
    this.ground?.dispose();
    this.ground = ground;
    this.scene.add(ground.group);
    const middle = new Vector3((whole.minX + whole.maxX) / 2, (whole.minY + whole.maxY) / 2, 0);
    const reach = Math.hypot(whole.maxX - whole.minX, whole.maxY - whole.minY) / 2 + 150;
    this.sun.target.position.copy(middle);
    this.sun.position.copy(middle).add(new Vector3(-0.55, -0.5, 0.95).normalize().multiplyScalar(reach * 2));
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: reach * 0.2, far: reach * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.controls.minDistance = 60;
    this.controls.maxDistance = reach * 7;
    this.camera.far = reach * 14;
    this.shadowsChanged();
  }

  /** The spots are those to fit into the view, also of plants that are not there this month. */
  setPlants(plants: PlantLayer, spots: Map<string, Spot>): void {
    this.plants?.dispose();
    this.plants = plants;
    this.spots = spots;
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
    for (const { x, y, z, height } of this.spots.values()) {
      if (x >= part.minX && x <= part.maxX && y >= part.minY && y <= part.maxY) points.push(new Vector3(x, y, z + height));
    }
    const from = new Vector3(-0.4, -0.95, 0.95).normalize();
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
  private redraw(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.controls.update(); // lets the view swing out; it calls for the next frame itself
      // Near and far follow the zoom, or thin surfaces would flicker through each other.
      this.camera.near = this.controls.getDistance() / 25;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
    });
  }

  dispose(): void {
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
