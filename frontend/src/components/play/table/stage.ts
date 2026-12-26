/*
 * The table as a three.js scene, driven by hand: one physical table in one world, with every seat's mat lying around
 * it (lib/play/tableWorld.ts says where). React hands it a snapshot, which view to show and what is highlighted
 * (setScene); it works out where every card should be, and each frame (update) eases the cards and the camera toward
 * those places. No React state changes per frame, and the frame loop stops when nothing moves.
 *
 * There are three kinds of view of the same world, and the camera flies between them: one seat's table seen from
 * behind that seat (the local seat's is "my table"), and the overview from straight above. The local hand and the
 * stack are held up to the camera instead of lying on the table, so they stay readable in every view.
 */

import type { CastHold } from "@/lib/play/castHold";
import * as THREE from "three";
import { indexState, matchMoves, originOf, type Placed } from "@/lib/play/diff";
import { emptyReflow, holdsDone, planReflow, remember, type ReflowState } from "@/lib/play/reflow";
import { planHand } from "@/lib/play/layout";
import type { GameObject, ObjectId, SeatId, TableState } from "@/lib/play/protocol";
import { showsOwnHand, type TableView } from "@/lib/play/views";
import { PILE_KINDS, pileCount, pileNamed, pileUnder, type PileAt, type PileBox } from "@/lib/play/zonePiles";
import { attackRow, CARD_RATIO, FIELD_W, MAT_D, MAT_W, matToTable, PILE_S, planMat, seatSpots, seatTurn, seatViewBox, tableRadius, tableToMat, type MatPlan, type SeatSpot, type ZoneKey } from "@/lib/play/tableWorld";
import { ACCENT_TINT, dressFace, INK, TextureBank } from "./textures";

export interface StageArrow {
  /** An object id or a seat id. */
  from: string;
  to: string;
  strong: boolean;
}

export interface StageUi {
  /** Objects that answer the open prompt when tapped. */
  selectable: ReadonlySet<string>;
  /** Objects already chosen. */
  selected: ReadonlySet<string>;
  /** Fade what cannot be chosen, while a choice among cards is open. */
  dimOthers: boolean;
  /** Attackers being declared: they step out of their row. */
  attacking: ReadonlySet<ObjectId>;
  arrows: StageArrow[];
  /** The card under the pointer. */
  raised: ObjectId | null;
  // What the painted battlefield adds for the way the table asks (lib/play/actions.ts). Optional: the overview ignores them.
  /** A card lifted out of the hand to the casting spot, waiting for Cast or Cancel, and where that spot is. */
  lifted?: { id: ObjectId; x: number; y: number; w: number } | null;
  /** Cards held a little above the rest of the hand (chosen to discard). */
  handUp?: ReadonlySet<ObjectId>;
  /** The hand is shown elsewhere (the mulligan screen): not drawn. */
  hideHand?: boolean;
  /** The top of the stack in the spotlight between the rows: its centre and width; the rest of the stack lies behind it. */
  spot?: { x: number; y: number; w: number } | null;
  /** How much the board darkens, 0 to 1, besides what it does by itself. */
  boardDim?: number;
  /** Tokens lying under the top token of a pile: the top token's id to the others'. */
  piles?: ReadonlyMap<ObjectId, readonly ObjectId[]>;
  /**
   * While the player casts or pays: how a card dropped on the field is held (lib/play/castHold.ts), the player's
   * permanents it must keep off and those that can pay now, and the screen place for the modes that have one.
   */
  held?: { mode: CastHold; size: number; ids: ReadonlySet<ObjectId>; lit: ReadonlySet<ObjectId>; fixed: { x: number; y: number; w: number } | null; floor?: number | null } | null;
}

export type { TableView };

export interface StageScene {
  width: number;
  height: number;
  dpr: number;
  state: TableState;
  you: SeatId | null;
  ui: StageUi;
  reducedMotion: boolean;
  view: TableView;
  /** The part of the surface the table may use, in pixels from each edge: the rest is under the interface. */
  inset: { top: number; right: number; bottom: number; left: number };
  narrow: boolean;
  /** Whether the other players' playmats are drawn. */
  mats: boolean;
  /** The printed names of the zones. */
  zoneNames: Record<ZoneKey, string>;
  /**
   * The printed outline and name of the four piles (command zone, library, graveyard, exile). Off (the player's
   * default, worlds.ts) only the cards lie on the mat. Absent means shown.
   */
  zoneFrames?: boolean;
}

export type StageHit = { kind: "object"; id: ObjectId } | { kind: "seat"; index: number } | { kind: "none" };

/** Something another module adds to the table's world, such as avatars. It is ticked every frame the table draws. */
export interface StageLayer {
  attach(root: THREE.Group, table: StageGeometry): void;
  /** Returns true while it is still moving, to keep the frames coming. */
  tick(seconds: number): boolean | void;
  dispose?(): void;
}

/** The table's shape for other modules. Table space is the ground plane: x to the right, y away from the local viewer. */
export interface StageGeometry {
  centre: { x: number; y: number };
  /** The height of the table top in the world; mats and cards lie just above it. */
  groundY: number;
  radius: number;
  seats: {
    seat: SeatId;
    /** The mat's box in its own frame (x to the owner's right, y toward the table centre), in table units. */
    box: { x: number; y: number; w: number; h: number };
    /** The middle of the mat in table space, and the turn (radians about the vertical) from the mat's frame to it. */
    middle: { x: number; y: number };
    turn: number;
  }[];
  /** A point of a seat's mat (u, v in 0..1, v growing toward the table centre) as a world position on the table. */
  matPoint(seat: SeatId, u: number, v: number): THREE.Vector3 | null;
}

interface Desired {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: number;
  /** The object whose face shows, or null for a card back. */
  face: GameObject | null;
  /** The owner's own card back, when the back shows. */
  sleeve?: string | null;
  /** Width on screen, to choose the picture size. */
  px: number;
  glow: number;
  dim: number;
  chip: string | null;
  chipStrong: boolean;
  /** Where the chip lies on the ground. */
  chipPos: THREE.Vector3 | null;
  chipQuat?: THREE.Quaternion;
  chipScale: number;
  shadow: boolean;
  visible: boolean;
  tapped: boolean;
  pickable: boolean;
  /** Held up to the camera: it follows the camera at once instead of easing. */
  held?: boolean;
}

const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
const UP = new THREE.Vector3(0, 1, 0);
const HAND_DISTANCE = 15;
const CORNER = 0.05;
const GROUND = 0;
const SHADOW_MAX = 900;

function roundedShape(width: number, height: number, radius: number): THREE.Shape {
  const x = -width / 2;
  const y = -height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

function cardGeometry(): THREE.ShapeGeometry {
  const geometry = new THREE.ShapeGeometry(roundedShape(1, CARD_RATIO, CORNER), 5);
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  for (let index = 0; index < position.count; index += 1) uv.setXY(index, position.getX(index) + 0.5, position.getY(index) / CARD_RATIO + 0.5);
  uv.needsUpdate = true;
  return geometry;
}

/** A lying card's turn for a seat: flat on the table, its top toward the table centre as its owner sees it. */
function lying(turn: number, tapped: boolean): THREE.Quaternion {
  const quat = new THREE.Quaternion().setFromAxisAngle(UP, turn).multiply(FLAT);
  return tapped ? quat.multiply(TURN) : quat;
}

class CardView {
  readonly group = new THREE.Group();
  readonly front: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly glow: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  readonly halo: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  chip: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  chipKey = "";
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  scale = 1;
  opacity = 0;
  lift = 0;
  glowNow = 0;
  dimNow = 1;
  readonly tPos = new THREE.Vector3();
  readonly tQuat = new THREE.Quaternion();
  tScale = 1;
  tOpacity = 1;
  tGlow = 0;
  tDim = 1;
  tapped = false;
  shadowOn = true;
  pickable = false;
  dying = false;
  /** When it left the table (seconds, performance clock): its slot is held until it has faded. */
  leftAt: number | null = null;
  held = false;
  textureKey = "";
  imageOf = "";
  readonly chipPos = new THREE.Vector3();
  readonly chipQuat = FLAT.clone();
  chipScale = 1;
  hasChipPos = false;

  constructor(
    public id: string,
    geometry: THREE.BufferGeometry,
    outline: THREE.BufferGeometry,
  ) {
    this.front = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    this.front.userData.view = this;
    // What can be played or chosen is lit at its rim, never washed over: a soft halo behind the card and a hard line on its edge.
    this.halo = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: ACCENT_TINT, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    this.halo.position.z = -0.004;
    this.halo.scale.set(1.07, 1.05, 1);
    this.halo.visible = false;
    this.glow = new THREE.LineLoop(outline, new THREE.LineBasicMaterial({ color: ACCENT_TINT, transparent: true, opacity: 0, toneMapped: false }));
    this.glow.position.z = 0.002;
    this.glow.visible = false;
    this.group.add(this.halo, this.front, this.glow);
  }

  dispose(): void {
    this.front.material.dispose();
    this.glow.material.dispose();
    this.halo.material.dispose();
    this.chip?.material.dispose();
  }
}

interface Camera {
  /** Turn about the vertical: 0 looks from behind the local seat. */
  a: number;
  /** Tilt from straight down. */
  p: number;
  d: number;
  tx: number;
  tz: number;
  /** Where the picture is shifted to, in pixels, so the table sits in the part of the surface that is free. */
  ox: number;
  oy: number;
}

interface ZoneMark {
  line: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  label: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  target: number;
  /** One of the four piles' marks, and whether the player has the piles' frames off. */
  pile: boolean;
  hidden: boolean;
}

export class TableStage {
  readonly root = new THREE.Group();
  readonly bank = new TextureBank();
  private readonly world = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly mats = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly piles = new THREE.Group();
  private readonly cards = new THREE.Group();
  private readonly chips = new THREE.Group();
  private readonly arrows = new THREE.Group();
  private readonly extra = new THREE.Group();
  private readonly geometry = cardGeometry();
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly outlineGeometry: THREE.BufferGeometry;
  private readonly squareGeometry: THREE.BufferGeometry;
  private readonly shadows: THREE.InstancedMesh;
  private readonly edges: THREE.InstancedMesh;
  private readonly turnLight: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly matMeshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly matKeys: string[] = [];
  private readonly zoneMarks = new Map<string, ZoneMark>();
  private readonly pileBoxes = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>();
  private readonly views = new Map<string, CardView>();
  private readonly leaving: CardView[] = [];
  private readonly layers: StageLayer[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private scene: StageScene | null = null;
  private spots: SeatSpot[] = [];
  private plans = new Map<number, MatPlan>();
  private index = new Map<ObjectId, Placed>();
  private width = 0;
  private height = 0;
  private tableKey = "";
  private frameKey = "";
  private readonly now: Camera = { a: 0, p: 0.6, d: 30, tx: 0, tz: 0, ox: 0, oy: 0 };
  private readonly goal: Camera = { a: 0, p: 0.6, d: 30, tx: 0, tz: 0, ox: 0, oy: 0 };
  /** What the player added by dragging and zooming, on top of the view's own framing. */
  private readonly nudge = { a: 0, p: 0, zoom: 1, x: 0, z: 0, pan: 0 };
  /** How far the view of a seat's table can slide sideways: on a narrow screen it shows the middle of the mat. */
  private panReach = 0;
  private panKey = "";
  private turnSeat = -1;
  private turnGlow = 0;
  private reduced = false;
  private disposed = false;
  private readonly scratch = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly one = new THREE.Vector3(1, 1, 1);
  /** True while something on the table is still moving. */
  busy = false;
  private timed = false;
  /** Frame times of the last second or so, for measuring. */
  readonly frames: number[] = [];

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly requestFrame: () => void,
  ) {
    const points = roundedShape(1, CARD_RATIO, CORNER).getPoints(4);
    this.outlineGeometry = new THREE.BufferGeometry().setFromPoints(points);
    this.squareGeometry = new THREE.BufferGeometry().setFromPoints(roundedShape(1, 1, 0.04).getPoints(3));
    this.shadows = new THREE.InstancedMesh(this.plane, new THREE.MeshBasicMaterial({ map: this.bank.shadow(), transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }), SHADOW_MAX);
    this.shadows.count = 0;
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = -1;
    // Each lying card's own thickness: a dark copy just under it, seen as a thin edge from the side.
    this.edges = new THREE.InstancedMesh(this.geometry, new THREE.MeshBasicMaterial({ color: 0x23282c, toneMapped: false }), SHADOW_MAX);
    this.edges.count = 0;
    this.edges.frustumCulled = false;
    this.turnLight = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.bank.matEdge(), transparent: true, opacity: 0, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
    this.turnLight.visible = false;
    this.turnLight.renderOrder = 1;
    this.world.add(this.table, this.mats, this.turnLight, this.marks, this.piles, this.shadows, this.edges, this.cards, this.chips, this.arrows, this.extra);
    this.root.add(this.world);
    this.bank.onLoad = () => this.requestFrame();
  }

  // ---- For other modules ----

  /** The table's shape in the world: for the avatar layer, and for anything else that has to stand on it. */
  geometryOf(): StageGeometry {
    const state = this.scene?.state;
    const spots = this.spots;
    return {
      centre: { x: 0, y: 0 },
      groundY: GROUND,
      radius: tableRadius(Math.max(2, spots.length)),
      seats: spots.map((spot) => ({ seat: state?.seats[spot.index]?.id ?? String(spot.index), box: { x: -MAT_W / 2, y: -MAT_D / 2, w: MAT_W, h: MAT_D }, middle: { x: spot.x, y: -spot.z }, turn: seatTurn(spot) })),
      matPoint: (seat, u, v) => {
        const spot = spots.find((candidate) => state?.seats[candidate.index]?.id === seat);
        if (!spot) return null;
        const at = matToTable(spot, (u - 0.5) * MAT_W, (v - 0.5) * MAT_D);
        return new THREE.Vector3(at.x, GROUND, at.z);
      },
    };
  }

  /** Adds a layer to the table's world. Returns the function that takes it away again. */
  addLayer(layer: StageLayer): () => void {
    this.layers.push(layer);
    layer.attach(this.extra, this.geometryOf());
    this.requestFrame();
    return () => {
      const at = this.layers.indexOf(layer);
      if (at >= 0) this.layers.splice(at, 1);
      layer.dispose?.();
      this.requestFrame();
    };
  }

  // ---- Camera ----

  private place(camera: THREE.PerspectiveCamera, at: Camera, offset: boolean): void {
    const flat = Math.sin(at.p) * at.d;
    camera.position.set(at.tx + Math.sin(at.a) * flat, Math.cos(at.p) * at.d, at.tz + Math.cos(at.a) * flat);
    // Looking straight down has no "up" of its own: the far side of the view is where the camera turns to.
    camera.up.set(-Math.sin(at.a) * Math.cos(at.p), Math.sin(at.p), -Math.cos(at.a) * Math.cos(at.p)).normalize();
    camera.lookAt(at.tx, 0, at.tz);
    if (offset) camera.setViewOffset(this.width, this.height, -at.ox, -at.oy, this.width, this.height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  /** Finds the camera that shows these points of the table as large as the free part of the surface allows. */
  private fit(points: THREE.Vector3[], a: number, p: number, scene: StageScene): Camera {
    const probe = this.camera.clone();
    const tx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const tz = points.reduce((sum, point) => sum + point.z, 0) / points.length;
    const roomW = scene.width - scene.inset.left - scene.inset.right;
    const roomH = scene.height - scene.inset.top - scene.inset.bottom;
    const measure = (d: number) => {
      this.place(probe, { a, p, d, tx, tz, ox: 0, oy: 0 }, false);
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const point of points) {
        const at = this.scratch.copy(point).project(probe);
        const x = ((at.x + 1) / 2) * scene.width;
        const y = ((1 - at.y) / 2) * scene.height;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      return { x0, x1, y0, y1 };
    };
    let near = 3;
    let far = 600;
    for (let step = 0; step < 26; step += 1) {
      const d = (near + far) / 2;
      const box = measure(d);
      if (box.x1 - box.x0 <= roomW && box.y1 - box.y0 <= roomH && Number.isFinite(box.x0)) far = d;
      else near = d;
    }
    const box = measure(far);
    return { a, p, d: far, tx, tz, ox: scene.inset.left + roomW / 2 - (box.x0 + box.x1) / 2, oy: scene.inset.top + roomH / 2 - (box.y0 + box.y1) / 2 };
  }

  private frame(scene: StageScene): void {
    const spots = this.spots;
    const points: THREE.Vector3[] = [];
    const view = scene.view;
    const spot = view.kind === "seat" ? spots.find((candidate) => candidate.index === view.index) : undefined;
    let found: Camera;
    if (spot) {
      const box = seatViewBox();
      // A phone held upright is too narrow for a whole mat at a readable size: it shows the two rows of cards, and the
      // piles and the command zone are a slide to the side away.
      if (scene.narrow) {
        box.u0 = -FIELD_W / 2 - 0.35;
        box.u1 = FIELD_W / 2 + 0.35;
      }
      this.panReach = scene.narrow ? MAT_W / 2 + 0.25 - box.u1 : 0;
      for (const [u, v] of [[box.u0, box.v0], [box.u1, box.v0], [box.u0, box.v1], [box.u1, box.v1]] as const) {
        const at = matToTable(spot, u, v);
        points.push(new THREE.Vector3(at.x, 0, at.z));
      }
      // The steeper the camera, the less the far row shrinks: a phone held upright looks from higher up.
      found = this.fit(points, seatTurn(spot), scene.narrow ? 0.34 : 0.66, scene);
    } else {
      for (const each of spots) {
        for (const [u, v] of [[-MAT_W / 2, -MAT_D / 2 - 1.3], [MAT_W / 2, -MAT_D / 2 - 1.3], [-MAT_W / 2, MAT_D / 2], [MAT_W / 2, MAT_D / 2]] as const) {
          const at = matToTable(each, u, v);
          points.push(new THREE.Vector3(at.x, 0, at.z));
        }
      }
      this.panReach = 0;
      found = this.fit(points, 0, 0.02, scene);
    }
    // The shorter way round.
    let turn = found.a - this.goal.a;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    Object.assign(this.goal, found, { a: this.goal.a + turn });
  }

  /** The camera the player sees: the view's framing plus what they dragged and zoomed. */
  private wanted(): Camera {
    const goal = this.goal;
    return { a: goal.a + this.nudge.a, p: Math.max(0.02, Math.min(1.15, goal.p + this.nudge.p)), d: goal.d * this.nudge.zoom, tx: goal.tx + this.nudge.x + this.nudge.pan * Math.cos(goal.a), tz: goal.tz + this.nudge.z - this.nudge.pan * Math.sin(goal.a), ox: goal.ox, oy: goal.oy };
  }

  /** A drag: looks around a seat's table, or slides over the overview. Pixels. */
  drag(dx: number, dy: number): void {
    if (!this.scene) return;
    if (this.scene.view.kind === "overview") {
      const perPx = (2 * this.now.d * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
      const reach = tableRadius(this.spots.length);
      this.nudge.x = Math.max(-reach, Math.min(reach, this.nudge.x - dx * perPx));
      this.nudge.z = Math.max(-reach, Math.min(reach, this.nudge.z - dy * perPx));
    } else if (this.panReach > 0) {
      const perPx = 1 / Math.max(1, this.unitPx());
      this.nudge.pan = Math.max(-this.panReach, Math.min(this.panReach, this.nudge.pan - dx * perPx));
    } else {
      this.nudge.a = Math.max(-0.7, Math.min(0.7, this.nudge.a - dx * 0.004));
      this.nudge.p = Math.max(-0.5, Math.min(0.4, this.nudge.p - dy * 0.003));
    }
    this.requestFrame();
  }

  /** Wheel or pinch: above 1 moves away. */
  zoom(factor: number): void {
    this.nudge.zoom = Math.max(0.4, Math.min(1.8, this.nudge.zoom * factor));
    this.requestFrame();
  }

  /** Back to the view's own framing. */
  resetView(): void {
    Object.assign(this.nudge, { a: 0, p: 0, zoom: 1, x: 0, z: 0, pan: 0 });
    this.requestFrame();
  }

  /** The direction from the camera through a pixel. */
  private ray(px: number, py: number, target: THREE.Vector3): THREE.Vector3 {
    return target
      .set((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1, 0.5)
      .unproject(this.camera)
      .sub(this.camera.position)
      .normalize();
  }

  /** A point held up to the camera, for the hand and the stack. */
  private held(px: number, py: number, nearer: number): THREE.Vector3 {
    const direction = this.ray(px, py, new THREE.Vector3());
    const forward = this.camera.getWorldDirection(this.scratch);
    const depth = HAND_DISTANCE - nearer;
    return direction.multiplyScalar(depth / direction.dot(forward)).add(this.camera.position);
  }

  private heldPerPx(): number {
    return (2 * HAND_DISTANCE * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
  }

  private screen(world: THREE.Vector3): { x: number; y: number } {
    const point = world.project(this.camera);
    return { x: ((point.x + 1) / 2) * this.width, y: ((1 - point.y) / 2) * this.height };
  }

  // ---- The scene ----

  /** The card under the pointer as the pointer itself told it (setRaised); undefined until it ever did. */
  private ownRaised: ObjectId | null | undefined = undefined;

  /**
   * The card under the pointer, or none: told by the pointer, outside React. This older drawing lays its scene out
   * again for it, as it always did for a hover; the table above it no longer renders.
   */
  setRaised(id: ObjectId | null): void {
    if (this.disposed || id === this.ownRaised) return;
    this.ownRaised = id;
    if (this.scene && this.scene.ui.raised !== id) this.setScene(this.scene);
  }

  setScene(scene: StageScene): void {
    if (this.disposed) return;
    if (this.ownRaised !== undefined && scene.ui.raised !== this.ownRaised) scene = { ...scene, ui: { ...scene.ui, raised: this.ownRaised } };
    const first = this.scene === null;
    const before = this.scene?.state ?? null;
    const stateChanged = before !== scene.state;
    const viewChanged = !this.scene || JSON.stringify(this.scene.view) !== JSON.stringify(scene.view);
    this.reduced = scene.reducedMotion;
    this.scene = scene;
    this.width = scene.width;
    this.height = scene.height;
    const { state, ui } = scene;

    const youIndex = state.seats.findIndex((seat) => seat.id === scene.you);
    const tableKey = `${state.seats.length}|${youIndex}`;
    if (tableKey !== this.tableKey) {
      this.tableKey = tableKey;
      this.spots = seatSpots(state.seats.length, youIndex);
      this.buildTable();
    }
    const spots = this.spots;
    const spotOf = (index: number) => spots.find((spot) => spot.index === index)!;

    const frameKey = `${tableKey}|${JSON.stringify(scene.view)}|${scene.width}x${scene.height}|${JSON.stringify(scene.inset)}|${scene.narrow}`;
    if (frameKey !== this.frameKey) {
      this.frameKey = frameKey;
      this.camera.fov = 30;
      this.camera.aspect = scene.width / scene.height;
      this.camera.near = 1;
      this.camera.far = 900;
      if (viewChanged) Object.assign(this.nudge, { a: 0, p: 0, zoom: 1, x: 0, z: 0, pan: 0 });
      this.frame(scene);
      if (first || this.reduced) Object.assign(this.now, this.wanted());
      this.place(this.camera, this.now, true);
    }

    // Declared attackers have left their mat: they stand in a row at the front edge of whoever they attack.
    const seatIndexOf = (id: string): number => {
      const direct = state.seats.findIndex((seat) => seat.id === id);
      if (direct >= 0) return direct;
      return state.seats.findIndex((seat) => seat.battlefield.some((object) => object.id === id));
    };
    const away = new Set<ObjectId>();
    const rows = new Map<number, ObjectId[]>();
    for (const group of state.combat) {
      const defender = seatIndexOf(group.defending);
      if (defender < 0) continue;
      away.add(group.attacker);
      rows.set(defender, [...(rows.get(defender) ?? []), group.attacker]);
    }

    const viewTurn = scene.view.kind === "seat" && spots.some((spot) => spot.index === (scene.view as { index: number }).index) ? seatTurn(spotOf((scene.view as { index: number }).index)) : 0;
    // Chips are read by the viewer, not by the card's owner: they lie turned to the view, on the viewer's side of the card.
    const chipQuat = lying(viewTurn, false);
    const toViewer = new THREE.Vector3(Math.sin(viewTurn), 0, Math.cos(viewTurn));
    const perUnit = this.unitPx();
    // A chip is never smaller than can be read: from far away it grows against its card.
    const chipSize = (s: number) => Math.max(s * 0.28, (scene.view.kind === "overview" ? 12.5 : 11) / perUnit);
    const pileChip = chipSize(1);

    const desired = new Map<string, Desired>();
    const none = { chip: null, chipStrong: false, chipPos: null, chipScale: 1 };
    const sleeves = new Map(state.seats.map((seat) => [seat.id, seat.sleeve]));
    const glowOf = (id: string) => (ui.selected.has(id) ? 1 : ui.selectable.has(id) ? 0.5 : 0);
    const dimOf = (id: string) => (ui.dimOthers && !ui.selected.has(id) && !ui.selectable.has(id) ? 0.42 : 1);
    const on = (spot: SeatSpot, u: number, v: number, y: number) => {
      const at = matToTable(spot, u, v);
      return new THREE.Vector3(at.x, GROUND + y, at.z);
    };
    const chipFor = (object: GameObject, count: number) => {
      const own = chipText(object);
      if (count > 1) return { text: own ? `x${count}  ${own.text}` : `x${count}`, strong: own?.strong ?? false };
      return own;
    };
    const lyingCard = (object: GameObject, spot: SeatSpot, u: number, v: number, s: number, layer: number, tapped: boolean, turn: number, count: number, top: boolean): Desired => {
      const pos = on(spot, u, v, 0.03 + layer * 0.0005);
      const raised = ui.raised === object.id;
      if (raised) pos.y += 0.35;
      const chip = top ? chipFor(object, count) : null;
      const depth = ((tapped ? 1 : CARD_RATIO) * s) / 2;
      return {
        pos,
        quat: lying(turn, tapped),
        scale: raised ? s * 1.05 : s,
        px: s * perUnit,
        tapped,
        face: object.faceDown && !object.name ? null : object,
        sleeve: sleeves.get(object.owner) ?? null,
        glow: glowOf(object.id),
        dim: dimOf(object.id) * (state.seats[spot.index]?.lost ? 0.5 : 1),
        chip: chip?.text ?? null,
        chipStrong: chip?.strong ?? false,
        chipPos: chip ? pos.clone().setY(GROUND + 0.24).addScaledVector(toViewer, depth + s * 0.2) : null,
        chipQuat,
        chipScale: chipSize(s),
        shadow: true,
        visible: true,
        pickable: true,
      };
    };

    // The viewer's own hand is held up face up only at their own table. Everywhere else (another player's table, all
    // the tables at once) every hand, their own included, is sleeve backs at its seat: no face of a hand is drawn.
    const ownHandUp = showsOwnHand(scene.view, state, scene.you);
    this.plans = new Map();
    let moved: Map<ObjectId, ObjectId> | undefined;
    const inUse = new Set<string>();
    for (const spot of spots) {
      const data = state.seats[spot.index];
      if (!data) continue;
      const mine = data.id === scene.you;
      // A card leaving the battlefield keeps its slot while it fades or flies to its pile (lib/play/reflow.ts); the mat
      // closes up once after.
      const held = this.holdSlots(data.id, data.battlefield, stateChanged ? (moved ??= matchMoves(this.index, indexState(state))) : null);
      const plan = planMat({ battlefield: held.arrange, command: data.command, graveyardCount: data.graveyard.length, exileCount: data.exile.length, libraryCount: data.libraryCount, handBacks: mine && data.hand && ownHandUp ? 0 : data.handCount, stepping: ui.attacking, away, keepOrder: held.keepOrder });
      this.plans.set(spot.index, plan);
      const turn = seatTurn(spot);
      const objects = new Map(data.battlefield.map((object) => [object.id, object]));
      for (const card of plan.cards) {
        const object = objects.get(card.id);
        if (object) desired.set(card.id, lyingCard(object, spot, card.u, card.v, card.s, card.layer, card.tapped, turn, card.count, card.top));
      }
      for (const object of data.battlefield) if (object.image) inUse.add(object.image.normal);

      // The piles: real heights from their counts, the owner's sleeve on top of the library.
      const libraryHeight = Math.min(0.9, data.libraryCount * 0.008);
      this.pile(`${data.id}:library`, spot, plan.piles.library, libraryHeight, turn);
      if (data.libraryCount > 0) {
        desired.set(`lib:${data.id}`, { pos: on(spot, plan.piles.library.u, plan.piles.library.v, libraryHeight + 0.012), quat: lying(turn, false), scale: PILE_S, px: PILE_S * perUnit, tapped: false, face: null, sleeve: data.sleeve, glow: 0, dim: 1, ...none, chip: String(data.libraryCount), chipPos: on(spot, plan.piles.library.u, plan.piles.library.v, 0.24).addScaledVector(toViewer, (PILE_S * CARD_RATIO) / 2 + 0.25), chipQuat, chipScale: pileChip, shadow: true, visible: true, pickable: false });
      }
      for (const zone of ["graveyard", "exile", "command"] as const) {
        const list = data[zone];
        const place = plan.piles[zone];
        const height = zone === "command" ? 0 : Math.min(0.9, Math.max(0, list.length - 1) * 0.008);
        if (zone !== "command") this.pile(`${data.id}:${zone}`, spot, place, height, turn);
        list.forEach((object, order) => {
          const fromTop = list.length - 1 - order;
          // The command zone shows each commander side by side; the other piles show their top card.
          const spread = zone === "command" ? (order - (list.length - 1) / 2) * 0.42 : 0;
          const top = fromTop === 0;
          const want = lyingCard(object, spot, place.u + spread, place.v, PILE_S, order, false, turn, 1, false);
          want.pos.y = GROUND + height + 0.012 + order * 0.002;
          want.shadow = top;
          want.visible = zone === "command" || fromTop < 2;
          want.pickable = zone === "command" || top;
          if (top && zone !== "command" && list.length > 1) {
            want.chip = String(list.length);
            want.chipPos = on(spot, place.u, place.v, 0.24).addScaledVector(toViewer, (PILE_S * CARD_RATIO) / 2 + 0.25);
            want.chipScale = pileChip;
          }
          desired.set(object.id, want);
          if (object.image) inUse.add(object.image.normal);
        });
      }

      // The other players' hands: sleeved backs standing along their edge, leaning back so they show from above too.
      const lean = scene.view.kind === "overview" ? -1.25 : -0.5;
      plan.hand.forEach((back, order) => {
        const quat = new THREE.Quaternion().setFromAxisAngle(UP, turn + Math.PI).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(lean, 0, -back.lean)));
        const pos = on(spot, back.u, back.v - order * 0.012, (back.s * CARD_RATIO * Math.cos(lean)) / 2 + 0.03);
        desired.set(`hand:${data.id}:${order}`, { pos, quat, scale: back.s, px: back.s * perUnit, tapped: false, face: null, sleeve: data.sleeve, glow: 0, dim: 1, ...none, shadow: false, visible: true, pickable: false });
      });

      // Attackers stand in a row just beyond this seat's front edge, read the same way up as the seat's own cards.
      const row = rows.get(spot.index) ?? [];
      attackRow(row.length).forEach((place, order) => {
        const placed = this.find(state, row[order]);
        if (!placed) return;
        const want = lyingCard(placed, spot, place.u, place.v, place.s, 160 + order, false, turn, 1, true);
        desired.set(placed.id, want);
      });
    }

    this.placeHeld(desired, glowOf, dimOf);
    for (const seat of state.seats) for (const object of [...(seat.id === scene.you ? (seat.hand ?? []) : []), ...state.stack]) if (object.image) inUse.add(object.image.normal);

    // Reconcile: keep the same card through an id change, fly new cards in from where they came, let the rest go.
    const index = stateChanged ? indexState(state) : this.index;
    if (stateChanged) {
      for (const [to, from] of matchMoves(this.index, index)) {
        const view = this.views.get(from);
        if (view && !this.views.has(to)) {
          // A card flying off the battlefield to a pile: its slot is held until it gets there.
          if (this.index.get(from)?.zone === "battlefield" && index.get(to)?.zone !== "battlefield") {
            view.leftAt = performance.now() / 1000;
            this.departed.set(from, view);
          }
          this.views.delete(from);
          view.id = to;
          this.views.set(to, view);
        }
      }
    }
    for (const [id, want] of desired) {
      let view = this.views.get(id);
      if (!view) {
        view = new CardView(id, this.geometry, this.outlineGeometry);
        this.views.set(id, view);
        this.cards.add(view.group);
        const placed = index.get(id);
        const origin = placed && !first && stateChanged ? this.origin(placed, before, state, scene) : null;
        view.pos.copy(origin?.pos ?? want.pos);
        view.quat.copy(want.quat);
        view.scale = origin ? origin.scale : want.scale * 0.94;
        view.opacity = 0;
      }
      this.aim(view, want, scene.dpr);
    }
    for (const [id, view] of this.views) {
      if (desired.has(id)) continue;
      this.views.delete(id);
      view.dying = true;
      view.leftAt = performance.now() / 1000;
      view.pickable = false;
      view.tOpacity = 0;
      view.tGlow = 0;
      this.leaving.push(view);
    }
    this.index = index;
    this.bank.trim(inUse);

    // On a narrow screen, what a choice is about is slid into view.
    const panKey = `${this.frameKey}|${ui.dimOthers ? [...ui.selectable].join(",") : ""}`;
    if (panKey !== this.panKey) {
      this.panKey = panKey;
      if (this.panReach > 0 && ui.dimOthers && scene.view.kind === "seat") {
        const spot = spots.find((candidate) => candidate.index === (scene.view as { index: number }).index);
        const half = MAT_W / 2 + 0.25 - this.panReach - 0.6;
        let low = Infinity;
        let high = -Infinity;
        if (spot) {
          for (const id of ui.selectable) {
            const want = desired.get(id);
            if (!want || want.held) continue;
            const at = tableToMat([spot], want.pos.x, want.pos.z);
            if (!at) continue;
            low = Math.min(low, at.u);
            high = Math.max(high, at.u);
          }
        }
        let pan = this.nudge.pan;
        if (high > pan + half) pan = high - half;
        if (low < pan - half) pan = low + half;
        if (Number.isFinite(low)) this.nudge.pan = Math.max(-this.panReach, Math.min(this.panReach, pan));
      }
    }

    this.dressMats(scene);
    this.markZones(scene);
    this.turnSeat = state.seats.findIndex((seat) => seat.id === state.activeSeat && !seat.lost);
    this.drawArrows(ui.arrows, state);
    if (first || this.reduced) this.settle(first);
    this.busy = true;
    this.requestFrame();
  }

  /** Each seat's held slots and what its battlefield was last laid out as (lib/play/reflow.ts). */
  private readonly reflows = new Map<SeatId, { state: ReflowState; before: readonly GameObject[] }>();
  /** Cards that flew off a battlefield to a pile, by the id they had there, until their slot is let go. */
  private readonly departed = new Map<ObjectId, CardView>();
  private readonly exitOf = (id: ObjectId): { started: number | null; done: boolean } => {
    const flying = this.departed.get(id);
    if (flying) {
      const gone = this.views.get(flying.id) !== flying && !this.leaving.includes(flying);
      const done = gone || flying.pos.distanceTo(flying.tPos) < 0.05;
      if (done) this.departed.delete(id);
      return { started: flying.leftAt, done };
    }
    const view = this.leaving.find((each) => each.id === id);
    if (view) return { started: view.leftAt, done: view.opacity <= 0.05 };
    return this.views.has(id) ? { started: null, done: false } : { started: null, done: true };
  };
  private holdSlots(seat: SeatId, battlefield: GameObject[], moves: Map<ObjectId, ObjectId> | null): { arrange: GameObject[]; keepOrder: boolean } {
    const last = this.reflows.get(seat) ?? { state: emptyReflow(), before: [] };
    const movedTo = new Map<ObjectId, ObjectId>();
    if (moves) for (const [to, from] of moves) movedTo.set(from, to);
    const plan = planReflow(last.state, { before: last.before, after: battlefield, now: performance.now() / 1000, movedTo, exit: this.exitOf, calm: this.reduced });
    // The mat has no room past its rows: what arrives while holding comes last in its lane, and joins the reflow.
    const arrange = [...plan.arrange, ...plan.late];
    this.reflows.set(seat, { state: remember(plan.state, arrange.map((object) => object.id)), before: battlefield });
    return { arrange, keepOrder: plan.keepOrder };
  }

  private find(state: TableState, id: ObjectId): GameObject | null {
    for (const seat of state.seats) {
      const found = seat.battlefield.find((object) => object.id === id);
      if (found) return found;
    }
    return null;
  }

  private aim(view: CardView, want: Desired, dpr: number): void {
    view.dying = false;
    view.tPos.copy(want.pos);
    view.tQuat.copy(want.quat);
    view.tScale = want.scale;
    view.tOpacity = want.visible ? 1 : 0;
    view.tGlow = want.glow;
    view.tDim = want.dim;
    view.tapped = want.tapped;
    view.shadowOn = want.shadow;
    view.pickable = want.pickable && want.visible;
    view.held = !!want.held;
    this.face(view, want, dpr);
    this.setChip(view, want);
  }

  /** How many pixels a table unit takes in the middle of the view the camera is flying to. */
  private unitPx(): number {
    const goal = this.wanted();
    return this.height / (2 * goal.d * Math.tan((this.camera.fov * Math.PI) / 360));
  }

  /** The hand and the stack: held up to the camera, so they are the same size and in the same place in every view. */
  private placeHeld(desired: Map<string, Desired>, glowOf: (id: string) => number, dimOf: (id: string) => number): void {
    const scene = this.scene;
    if (!scene) return;
    const { state, ui } = scene;
    const none = { chip: null, chipStrong: false, chipPos: null, chipScale: 1 };
    const perPx = this.heldPerPx();
    const mine = state.seats.find((seat) => seat.id === scene.you);
    // Only at the viewer's own table: over all the tables, or at another player's, their cards are not shown.
    if (mine?.hand && showsOwnHand(scene.view, state, scene.you)) {
      for (const [order, slot] of planHand(mine.hand.map((card) => card.id), scene.width, scene.height, ui.raised).entries()) {
        desired.set(slot.id, {
          // A raised card keeps its place in the fan's order, so it never covers the middle of its neighbour.
          pos: this.held(slot.x, slot.y, order * 0.02),
          quat: this.camera.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -slot.lean)),
          scale: slot.w * perPx * ((HAND_DISTANCE - order * 0.02) / HAND_DISTANCE),
          px: slot.w,
          tapped: false,
          face: mine.hand[order],
          glow: glowOf(slot.id),
          dim: dimOf(slot.id),
          ...none,
          shadow: false,
          visible: true,
          pickable: true,
          held: true,
        });
      }
    }
    // The stack: a column down the right edge, its top card first and nearest. Its place is kept free of the table.
    const count = state.stack.length;
    const w = scene.narrow ? 58 : 104;
    const h = w * CARD_RATIO;
    const first = scene.inset.top + (scene.narrow ? 84 : 46) + h / 2;
    const room = scene.height - scene.inset.bottom - h / 2 - first;
    const step = count > 1 ? Math.min(h * 0.36, room / (count - 1)) : 0;
    const x = scene.width - (scene.narrow ? 10 : 24) - w / 2;
    state.stack.forEach((object, order) => {
      const top = order === 0;
      const raised = ui.raised === object.id;
      const nearer = 1 + (count - order) * 0.02;
      desired.set(object.id, {
        pos: this.held(x - (raised ? 8 : 0), first + order * step, nearer),
        quat: this.camera.quaternion.clone(),
        scale: (top || raised ? w : w * 0.92) * perPx * ((HAND_DISTANCE - nearer) / HAND_DISTANCE),
        px: w,
        tapped: false,
        face: object,
        glow: glowOf(object.id),
        dim: 1,
        ...none,
        shadow: false,
        visible: true,
        pickable: true,
        held: true,
      });
    });
  }

  /** Where a card that just appeared should fly in from. */
  private origin(placed: Placed, before: TableState | null, state: TableState, scene: StageScene): { pos: THREE.Vector3; scale: number } | null {
    const source = originOf(placed, before, state);
    const seatIndex = state.seats.findIndex((seat) => seat.id === source.seat);
    const spot = this.spots.find((candidate) => candidate.index === seatIndex);
    const plan = this.plans.get(seatIndex);
    if (!spot || !plan) return null;
    if (source.from === "hand" && source.seat === scene.you) return { pos: this.held(scene.width / 2, scene.height - 30, 0), scale: 60 * this.heldPerPx() };
    const from = source.from === "hand" ? (plan.hand[Math.floor(plan.hand.length / 2)] ?? { u: 0, v: -MAT_D / 2 }) : plan.piles.library;
    const at = matToTable(spot, from.u, from.v);
    return { pos: new THREE.Vector3(at.x, GROUND + 0.6, at.z), scale: PILE_S };
  }

  private face(view: CardView, want: Desired, dpr: number): void {
    if (want.visible) dressFace(this.bank, view, view.front.material, want, dpr, () => this.requestFrame());
  }

  private setChip(view: CardView, want: Desired): void {
    const key = want.chip ? `${want.chipStrong}|${want.chip}` : "";
    if (key !== view.chipKey) {
      view.chipKey = key;
      if (!want.chip) {
        if (view.chip) {
          this.chips.remove(view.chip);
          view.chip.material.dispose();
          view.chip = null;
        }
      } else {
        const { texture, aspect } = this.bank.chip(want.chip, want.chipStrong);
        if (!view.chip) {
          view.chip = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
          view.chip.renderOrder = 3;
          this.chips.add(view.chip);
        }
        view.chip.material.map = texture;
        view.chip.material.needsUpdate = true;
        view.chip.userData.aspect = aspect;
      }
    }
    view.hasChipPos = !!want.chipPos;
    if (want.chipPos) {
      view.chipPos.copy(want.chipPos);
      view.chipScale = want.chipScale;
      if (want.chipQuat) view.chipQuat.copy(want.chipQuat);
    }
  }


  // ---- The table itself ----

  /** The table top, its edge and the light under it, sized to the seats. Rebuilt only when the seats change. */
  private buildTable(): void {
    for (const child of [...this.table.children]) {
      this.table.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    const radius = tableRadius(this.spots.length);
    const top = new THREE.Mesh(new THREE.CircleGeometry(radius, 128), new THREE.MeshBasicMaterial({ map: this.bank.tableTop(), toneMapped: false }));
    top.quaternion.copy(FLAT);
    top.position.y = GROUND - 0.02;
    // The edge: a dark band with one line of the accent where top and side meet, the only ornament the table has.
    const side = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.985, 0.9, 128, 1, true), new THREE.MeshBasicMaterial({ color: 0x06080a, toneMapped: false }));
    side.position.y = GROUND - 0.47;
    const inlay = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.035, 6, 160), new THREE.MeshBasicMaterial({ color: ACCENT_TINT, toneMapped: false }));
    inlay.quaternion.copy(FLAT);
    inlay.position.y = GROUND - 0.02;
    const light = new THREE.Mesh(this.plane.clone(), new THREE.MeshBasicMaterial({ map: this.bank.pool(), transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }));
    light.quaternion.copy(FLAT);
    light.position.y = GROUND - 1;
    light.scale.setScalar(radius * 3.4);
    light.renderOrder = -3;
    this.table.add(light, side, top, inlay);

    while (this.matMeshes.length > this.spots.length) {
      const mesh = this.matMeshes.pop()!;
      this.mats.remove(mesh);
      mesh.material.dispose();
      this.matKeys.pop();
    }
    while (this.matMeshes.length < this.spots.length) {
      const mesh = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false, depthWrite: false }));
      mesh.renderOrder = 0;
      this.matMeshes.push(mesh);
      this.matKeys.push("");
      this.mats.add(mesh);
    }
    this.spots.forEach((spot, order) => {
      const mesh = this.matMeshes[order];
      mesh.position.set(spot.x, GROUND + 0.004, spot.z);
      mesh.quaternion.copy(lying(seatTurn(spot), false));
      mesh.scale.set(MAT_W, MAT_D, 1);
      this.matKeys[order] = "";
    });
    for (const mark of this.zoneMarks.values()) {
      this.marks.remove(mark.line, mark.label);
      mark.line.material.dispose();
      mark.label.material.dispose();
    }
    this.zoneMarks.clear();
    for (const box of this.pileBoxes.values()) {
      this.piles.remove(box);
      box.material.dispose();
    }
    this.pileBoxes.clear();
    for (const layer of this.layers) layer.attach(this.extra, this.geometryOf());
  }

  /** Each seat's mat: the player's own picture, or the plain surface when they have none or theirs is turned off. */
  private dressMats(scene: StageScene): void {
    this.spots.forEach((spot, order) => {
      const seat = scene.state.seats[spot.index];
      const url = seat && (scene.mats || seat.id === scene.you) ? seat.playmat : null;
      const key = url ?? "plain";
      if (this.matKeys[order] === key) return;
      this.matKeys[order] = key;
      const material = this.matMeshes[order].material;
      this.bank.mat(url, (texture) => {
        if (this.matKeys[order] !== key) return;
        material.map = texture;
        material.needsUpdate = true;
        this.requestFrame();
      });
    });
  }

  /** The printed zones of every mat: a faint outline and a name that fades once the zone holds something. */
  private markZones(scene: StageScene): void {
    for (const spot of this.spots) {
      const plan = this.plans.get(spot.index);
      if (!plan) continue;
      const turn = seatTurn(spot);
      for (const zone of plan.zones) {
        const key = `${spot.index}:${zone.key}`;
        let mark = this.zoneMarks.get(key);
        if (!mark) {
          const pile = zone.key === "command" || zone.key === "library" || zone.key === "graveyard" || zone.key === "exile";
          const line = new THREE.LineLoop(pile ? this.outlineGeometry : this.squareGeometry, new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.2, toneMapped: false }));
          const { texture, aspect } = this.bank.label(scene.zoneNames[zone.key]);
          const label = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }));
          const at = matToTable(spot, zone.u, zone.v);
          const quat = lying(turn, false);
          line.position.set(at.x, GROUND + 0.008, at.z);
          line.quaternion.copy(quat);
          if (pile) line.scale.setScalar(zone.w);
          else line.scale.set(zone.w, zone.d, 1);
          const height = pile ? 0.2 : 0.3;
          const width = Math.min(height * aspect, zone.w * 0.92);
          label.position.set(at.x, GROUND + 0.009, at.z);
          label.quaternion.copy(quat);
          label.scale.set(width, width / aspect, 1);
          label.renderOrder = 1;
          mark = { line, label, target: 1, pile, hidden: false };
          this.zoneMarks.set(key, mark);
          this.marks.add(line, label);
        }
        mark.target = zone.filled ? 0 : 1;
        mark.hidden = mark.pile && scene.zoneFrames === false;
      }
    }
  }

  /** The body of a pile under its top card. */
  private pile(key: string, spot: SeatSpot, place: { u: number; v: number; s: number }, height: number, turn: number): void {
    let mesh = this.pileBoxes.get(key);
    if (height < 0.012) {
      if (mesh) mesh.visible = false;
      return;
    }
    if (!mesh) {
      mesh = new THREE.Mesh(this.box, new THREE.MeshBasicMaterial({ color: 0x2b3136, toneMapped: false }));
      this.pileBoxes.set(key, mesh);
      this.piles.add(mesh);
    }
    const at = matToTable(spot, place.u, place.v);
    mesh.visible = true;
    mesh.position.set(at.x, GROUND + height / 2, at.z);
    mesh.quaternion.setFromAxisAngle(UP, turn);
    mesh.scale.set(place.s * 0.985, height, place.s * CARD_RATIO * 0.985);
  }

  private anchor(id: string, state: TableState): THREE.Vector3 | null {
    const view = this.views.get(id);
    if (view?.held) {
      // A card held up to the camera (the hand, the stack) points from the place on the table that lies behind it.
      const at = this.screen(view.tPos.clone());
      const direction = this.ray(at.x, at.y, new THREE.Vector3());
      if (direction.y < -1e-4) return this.camera.position.clone().addScaledVector(direction, (GROUND + 0.05 - this.camera.position.y) / direction.y);
    }
    if (view) return view.tPos.clone();
    const seatIndex = state.seats.findIndex((seat) => seat.id === id);
    const spot = this.spots.find((candidate) => candidate.index === seatIndex);
    if (!spot) return null;
    // A player is pointed at in the middle of their mat's front edge.
    const at = matToTable(spot, 0, MAT_D / 2 - 0.4);
    return new THREE.Vector3(at.x, GROUND + 0.05, at.z);
  }

  private drawArrows(arrows: StageArrow[], state: TableState): void {
    for (const child of [...this.arrows.children]) {
      this.arrows.remove(child);
      (child as THREE.Mesh).geometry.dispose();
      ((child as THREE.Mesh).material as THREE.Material).dispose();
    }
    const thickness = Math.max(0.03, 1.6 / Math.max(8, this.unitPx()));
    for (const arrow of arrows) {
      const from = this.anchor(arrow.from, state);
      const to = this.anchor(arrow.to, state);
      if (!from || !to || from.distanceTo(to) < 0.01) continue;
      const length = from.distanceTo(to);
      const mid = from.clone().lerp(to, 0.5);
      mid.y = Math.max(from.y, to.y) + 0.5 + length * 0.14;
      const curve = new THREE.QuadraticBezierCurve3(from.clone().setY(from.y + 0.12), mid, to.clone().setY(to.y + 0.16));
      const material = new THREE.MeshBasicMaterial({ color: arrow.strong ? INK : ACCENT_TINT, transparent: true, opacity: arrow.strong ? 0.95 : 0.85, depthTest: false, toneMapped: false });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, thickness, 6, false), material);
      tube.renderOrder = 5;
      const head = new THREE.Mesh(new THREE.ConeGeometry(thickness * 4.2, thickness * 11, 10), material.clone());
      const end = curve.getPoint(1);
      const tangent = curve.getTangent(1).normalize();
      head.position.copy(end).addScaledVector(tangent, -thickness * 4);
      head.quaternion.setFromUnitVectors(UP, tangent);
      head.renderOrder = 5;
      this.arrows.add(tube, head);
    }
  }

  // ---- Frames ----

  /** Puts everything where it is going, at once. */
  private settle(fadeIn: boolean): void {
    for (const view of this.views.values()) {
      view.pos.copy(view.tPos);
      view.quat.copy(view.tQuat);
      view.scale = view.tScale;
      if (!fadeIn) view.opacity = view.tOpacity;
    }
  }

  /** Moves everything one step. Returns true while something is still moving. */
  update(delta: number): boolean {
    if (this.disposed || !this.scene) return false;
    // Only frames that follow a moving frame are timed: the gap after a rest is not a frame time.
    if (this.busy && this.timed) this.frames.push(delta * 1000);
    this.timed = true;
    if (this.frames.length > 600) this.frames.shift();
    const dt = Math.min(delta, 0.05);
    const snap = this.reduced;
    const ease = snap ? 1 : 1 - Math.exp(-dt * 10);
    const quick = snap ? 1 : 1 - Math.exp(-dt * 16);
    let moving = false;

    // Slots held while cards left: once every one has faded or reached its pile, lay the mats out again, the one reflow.
    let holding = false;
    for (const [, reflow] of this.reflows) if (reflow.state.holds.size > 0) holding = true;
    if (holding) {
      const now = performance.now() / 1000;
      let done = true;
      for (const [, reflow] of this.reflows) if (reflow.state.holds.size > 0 && !holdsDone(reflow.state.holds, now, this.exitOf, this.reduced)) done = false;
      if (done) this.setScene(this.scene);
      else moving = true;
    } else if (this.departed.size > 0) this.departed.clear();

    // The camera first: what is held up to it follows at once.
    const want = this.wanted();
    const fly = snap ? 1 : 1 - Math.exp(-dt * 5.5);
    let flew = false;
    for (const key of ["a", "p", "d", "tx", "tz", "ox", "oy"] as const) {
      const gap = want[key] - this.now[key];
      if (Math.abs(gap) > (key === "ox" || key === "oy" ? 0.3 : 0.0008)) {
        this.now[key] += gap * fly;
        flew = true;
      } else this.now[key] = want[key];
    }
    if (flew) {
      moving = true;
      this.place(this.camera, this.now, true);
      const held = new Map<string, Desired>();
      const ui = this.scene.ui;
      this.placeHeld(
        held,
        (id) => (ui.selected.has(id) ? 1 : ui.selectable.has(id) ? 0.5 : 0),
        (id) => (ui.dimOthers && !ui.selected.has(id) && !ui.selectable.has(id) ? 0.42 : 1),
      );
      for (const [id, place] of held) {
        const view = this.views.get(id);
        if (!view) continue;
        // A card on its way to or from the table keeps flying; one already in the hand stays glued to the screen.
        const glued = view.held && view.pos.distanceTo(view.tPos) < 0.05;
        view.tPos.copy(place.pos);
        view.tQuat.copy(place.quat);
        view.tScale = place.scale;
        if (glued) {
          view.pos.copy(place.pos);
          view.quat.copy(place.quat);
          view.scale = place.scale;
        }
      }
    }

    let shadowCount = 0;
    const step = (view: CardView): void => {
      const far = Math.hypot(view.tPos.x - view.pos.x, view.tPos.z - view.pos.z) + Math.abs(view.tPos.y - view.pos.y);
      view.pos.lerp(view.tPos, ease);
      view.quat.slerp(view.tQuat, ease);
      view.scale += (view.tScale - view.scale) * ease;
      view.opacity += (view.tOpacity - view.opacity) * quick;
      view.glowNow += (view.tGlow - view.glowNow) * quick;
      view.dimNow += (view.tDim - view.dimNow) * quick;
      // A card that travels rises off the table in an arc and lands at the end.
      const rise = snap || view.held ? 0 : Math.min(3, far * 0.2);
      view.lift += (rise - view.lift) * (snap ? 1 : 1 - Math.exp(-dt * 8));
      if (far > 0.004 || Math.abs(view.tScale - view.scale) > 0.002 || Math.abs(view.tOpacity - view.opacity) > 0.01 || Math.abs(view.tGlow - view.glowNow) > 0.01 || Math.abs(view.tDim - view.dimNow) > 0.01 || view.lift > 0.004 || view.quat.angleTo(view.tQuat) > 0.004) moving = true;

      view.group.position.set(view.pos.x, view.pos.y + view.lift, view.pos.z);
      view.group.quaternion.copy(view.quat);
      view.group.scale.setScalar(view.scale);
      view.group.visible = view.opacity > 0.01;
      const front = view.front.material;
      const see = view.opacity < 0.995;
      if (front.transparent !== see) {
        front.transparent = see;
        front.needsUpdate = true;
      }
      front.opacity = view.opacity;
      front.color.setScalar(view.dimNow);
      const lit = view.glowNow > 0.02;
      view.glow.visible = lit;
      view.halo.visible = lit;
      if (lit) {
        const chosen = view.glowNow > 0.75;
        view.glow.material.opacity = view.opacity;
        view.glow.material.color.set(chosen ? INK : ACCENT_TINT);
        // What can be used is lit quietly, so a hand full of playable cards stays calm; what is chosen is lit hard.
        view.halo.material.opacity = view.opacity * (chosen ? 0.95 : 0.5 * Math.min(1, view.glowNow * 2));
        view.halo.material.color.set(chosen ? INK : ACCENT_TINT);
      }

      if (view.shadowOn && view.group.visible && !view.held && shadowCount < SHADOW_MAX) {
        const height = view.pos.y + view.lift - GROUND;
        const spread = 1 + height * 0.3;
        // The contact shadow: tight under a lying card, wider and fainter under one in the air.
        this.scratch.set(view.pos.x + height * 0.1, GROUND + 0.012, view.pos.z + view.scale * 0.05 + height * 0.16);
        const flat = this.matrix.compose(this.scratch, new THREE.Quaternion().setFromAxisAngle(UP, 0).multiply(view.quat), this.one.set((1.36 * view.scale * spread) / 1, 1.3 * CARD_RATIO * view.scale * spread, 1));
        this.shadows.setMatrixAt(shadowCount, flat);
        this.scratch.set(view.pos.x, view.pos.y + view.lift - 0.014, view.pos.z);
        this.edges.setMatrixAt(shadowCount, this.matrix.compose(this.scratch, view.quat, this.one.setScalar(view.scale * 1.004)));
        shadowCount += 1;
      }
      const chip = view.chip;
      if (chip) {
        chip.visible = view.hasChipPos && view.group.visible && !view.dying;
        if (chip.visible) {
          // The chip keeps its place beside the card while the card travels.
          chip.position.set(view.chipPos.x + (view.pos.x - view.tPos.x), view.chipPos.y, view.chipPos.z + (view.pos.z - view.tPos.z));
          chip.quaternion.copy(view.chipQuat);
          chip.scale.set(view.chipScale * (chip.userData.aspect as number), view.chipScale, 1);
          chip.material.opacity = view.opacity * (far > 0.6 ? 0 : 1);
        }
      }
    };

    for (const view of this.views.values()) step(view);
    for (let order = this.leaving.length - 1; order >= 0; order -= 1) {
      const view = this.leaving[order];
      step(view);
      if (view.opacity <= 0.02 || snap) {
        this.leaving.splice(order, 1);
        this.cards.remove(view.group);
        if (view.chip) this.chips.remove(view.chip);
        view.dispose();
      }
    }
    this.shadows.count = shadowCount;
    this.edges.count = shadowCount;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.edges.instanceMatrix.needsUpdate = true;

    // The one signal for whose turn it is: the edge of that seat's mat is lit.
    const spot = this.spots.find((candidate) => candidate.index === this.turnSeat);
    const lightTo = spot ? 1 : 0;
    if (spot) {
      this.turnLight.position.set(spot.x, GROUND + 0.006, spot.z);
      this.turnLight.quaternion.copy(lying(seatTurn(spot), false));
      this.turnLight.scale.set(MAT_W * (1120 / 1024), MAT_D * (694 / 598), 1);
    }
    if (Math.abs(lightTo - this.turnGlow) > 0.01) {
      this.turnGlow += (lightTo - this.turnGlow) * (snap ? 1 : 1 - Math.exp(-dt * 6));
      moving = true;
    } else this.turnGlow = lightTo;
    this.turnLight.visible = this.turnGlow > 0.01;
    this.turnLight.material.opacity = this.turnGlow * 0.95;

    for (const mark of this.zoneMarks.values()) {
      const line = mark.line.material;
      const label = mark.label.material;
      const lineTo = mark.hidden ? 0 : 0.1 + 0.12 * mark.target;
      const labelTo = mark.hidden ? 0 : 0.5 * mark.target;
      if (Math.abs(label.opacity - labelTo) > 0.01 || Math.abs(line.opacity - lineTo) > 0.01) {
        label.opacity += (labelTo - label.opacity) * quick;
        line.opacity += (lineTo - line.opacity) * quick;
        moving = true;
      }
      mark.label.visible = label.opacity > 0.02;
      mark.line.visible = line.opacity > 0.02;
    }

    for (const layer of this.layers) if (layer.tick(dt)) moving = true;
    this.busy = moving;
    if (!moving) this.timed = false;
    return moving;
  }

  // ---- Pointer ----

  /** What is under a pixel: the nearest card, else the seat whose mat it is. */
  hit(px: number, py: number): StageHit {
    if (!this.scene || this.disposed) return { kind: "none" };
    const meshes: THREE.Object3D[] = [];
    for (const view of this.views.values()) if (view.pickable && !view.dying) meshes.push(view.front);
    this.raycaster.setFromCamera(new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) return { kind: "object", id: (hits[0].object.userData.view as CardView).id };
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-6) return { kind: "none" };
    const reach = (GROUND - ray.origin.y) / ray.direction.y;
    if (reach <= 0) return { kind: "none" };
    const on = tableToMat(this.spots, ray.origin.x + ray.direction.x * reach, ray.origin.z + ray.direction.z * reach);
    return on ? { kind: "seat", index: on.index } : { kind: "none" };
  }

  /**
   * The pile under a pixel (any seat's graveyard, exile, command zone or library), with the screen point its name is
   * written above: the top of the pile as the screen shows it. Null over an empty pile that has no frame.
   */
  pileAt(px: number, py: number): PileAt | null {
    const scene = this.scene;
    if (!scene || this.disposed) return null;
    this.raycaster.setFromCamera(new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const reach = (GROUND - ray.origin.y) / ray.direction.y;
    if (reach <= 0) return null;
    const on = tableToMat(this.spots, ray.origin.x + ray.direction.x * reach, ray.origin.z + ray.direction.z * reach);
    const plan = on && this.plans.get(on.index);
    const seat = on && scene.state.seats[on.index];
    const spot = on && this.spots.find((each) => each.index === on.index);
    if (!on || !plan || !seat || !spot) return null;
    const framed = scene.zoneFrames !== false;
    const boxes: PileBox[] = PILE_KINDS.filter((kind) => pileNamed(pileCount(seat, kind), framed)).map((kind) => {
      const place = plan.piles[kind];
      return { kind, x: place.u, z: place.v, w: place.s + (kind === "command" ? 0.42 * Math.max(0, seat.command.length - 1) : 0), d: place.s * CARD_RATIO };
    });
    const kind = pileUnder(boxes, on.u, on.v, 0.06);
    const box = kind && boxes.find((each) => each.kind === kind);
    if (!box) return null;
    // The mats are turned every way: the name goes above whichever corner is highest on the screen, over the middle.
    let top = Infinity;
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const corner = matToTable(spot, box.x + (du * box.w) / 2, box.z + (dv * box.d) / 2);
      top = Math.min(top, this.screen(new THREE.Vector3(corner.x, GROUND + 0.05, corner.z)).y);
    }
    const middle = matToTable(spot, box.x, box.z);
    return { seat: seat.id, kind: box.kind, x: Math.round(this.screen(new THREE.Vector3(middle.x, GROUND + 0.05, middle.z)).x), y: Math.round(top) };
  }

  /** Where an object is drawn, in pixels. For tools that drive the table from outside (tests, a screen reader's helper). */
  screenOf(id: string): { x: number; y: number; left: { x: number; y: number } } | null {
    const view = this.views.get(id);
    if (!view) return null;
    // `left` is a point just inside the card's left edge: in a fanned hand that strip is the part never covered.
    const left = new THREE.Vector3(-0.38 * view.tScale, 0, 0).applyQuaternion(view.tQuat).add(view.tPos);
    return { ...this.screen(view.tPos.clone()), left: this.screen(left) };
  }

  /** How much is drawn, for measuring. */
  counts(): { cards: number; frameMs: number; worstMs: number } {
    const frames = this.frames;
    const sum = frames.reduce((total, ms) => total + ms, 0);
    return { cards: this.views.size, frameMs: frames.length ? sum / frames.length : 0, worstMs: frames.length ? Math.max(...frames) : 0 };
  }

  dispose(): void {
    this.disposed = true;
    for (const layer of this.layers.splice(0)) layer.dispose?.();
    for (const view of [...this.views.values(), ...this.leaving]) view.dispose();
    this.views.clear();
    this.leaving.length = 0;
    this.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry && mesh.geometry !== this.geometry && mesh.geometry !== this.plane && mesh.geometry !== this.box && mesh.geometry !== this.outlineGeometry && mesh.geometry !== this.squareGeometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | undefined;
      material?.dispose?.();
    });
    this.geometry.dispose();
    this.plane.dispose();
    this.box.dispose();
    this.outlineGeometry.dispose();
    this.squareGeometry.dispose();
    this.bank.dispose();
  }
}

/** What a card says beside itself on the table: power and toughness or loyalty, counters, damage. */
export function chipText(object: GameObject): { text: string; strong: boolean } | null {
  const parts: string[] = [];
  if (object.power !== null && object.toughness !== null) parts.push(`${object.power}/${object.toughness}`);
  else if (object.loyalty !== null) parts.push(object.loyalty);
  const counters = Object.entries(object.counters).filter(([, count]) => count > 0);
  for (const [name, count] of counters) parts.push(count > 1 ? `${name} x${count}` : name);
  if (object.damage > 0) parts.push(`${object.damage} dmg`);
  if (parts.length === 0) return null;
  return { text: parts.join("  "), strong: counters.length > 0 || object.damage > 0 };
}
