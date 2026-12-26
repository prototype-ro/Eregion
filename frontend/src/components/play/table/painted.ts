/*
 * The painted battlefield: one seat's table drawn as a place. The environment is a painting; a fixed camera is
 * matched to the painting's ground (lib/play/worlds.ts has the arithmetic), real 3D cards lie on an invisible floor
 * that only catches their shadows, and the lights are set to agree with the painting. The painting is thrown from the
 * fitted camera onto real ground and an upright backdrop, so a slight lean of the camera with the pointer gives
 * depth; a blurred copy of the painting multiplies the cards' colours, so the painting lights the cards; the wide
 * painting is the cards' reflection; and baked surface maps let the fire's flicker shade the painted ground.
 *
 * Like the old table (stage.ts) it is driven by hand: React hands it a snapshot and what is highlighted (setScene),
 * it works out where everything should be, and each frame eases toward that. It owns its renderer and its frame
 * loop. The local hand and the stack are not on the ground: they are drawn flat on top, in screen pixels, so they
 * keep their place whatever the camera does.
 */

import * as THREE from "three";
import { indexState, matchMoves, type Placed } from "@/lib/play/diff";
import { drawsNow, IDLE_AFTER_MS, initialQuality, pixelRatioAt, QUALITY_WINDOW, shadowSizeAt, stepQuality, type QualityState } from "@/lib/play/quality";
import { FX_DEFAULTS, MANA_LIGHT, manaLight, spellFor, type FxEvents, type ManaKey, type TableFx } from "@/lib/play/fx";
import { damageText, groupStart, hitStrength, planFromEvents } from "@/lib/play/beats";
import { detectFx, WIPE_AT, type FxEvent } from "@/lib/play/fxEvents";
import { CARD_RATIO, handHeight, planHand, planStack } from "@/lib/play/layout";
import { cardMarks, marksKey, tabHeight, type CardMarks } from "@/lib/play/marks";
import type { GameObject, ObjectId, SeatId, TableState } from "@/lib/play/protocol";
import { pileMarks } from "@/lib/play/actions";
import { pileCount, pileNamed, pileUnder, type PileAt, type PileBox } from "@/lib/play/zonePiles";
import { boxAt, clearPlace, LIT_WEIGHT, type Box, type Obstacle } from "@/lib/play/placement";
import { clearHold } from "@/lib/play/castHold";
import { emptyReflow, heldPiles, holdsDone, planReflow, remember, type ReflowState } from "@/lib/play/reflow";
import { appendLate, arrangeAttackers, arrangeRows, CARD_H, CARD_T, CARD_W, fitPlate, FIELD_W, ground, PLATE_H, PLATE_W, project, shadowFloor, WORLD_INK, type Layout, type PlateFit, type Slot, type View, type World } from "@/lib/play/worlds";
import type { StageArrow, StageHit, StageUi } from "./stage";
import { dressFace, markLook, TextureBank, type MarkLook, type MarkPicture, artHeld, preloadFace, type FaceSlot } from "./textures";
import { clamp01, hump, inCubic, inOutCubic, kick, lerp, outBack, outCubic, outQuad, toward } from "./fx/ease";
import { FxLayer, MAX_LANDINGS, type FxCard } from "./fx/layer";
import { spellUniforms, spliceSpell, type SpellFaceUniforms } from "./fx/spellFace";
import { reworkLight, type ReworkKind } from "./fx/rework";
import { SOAK_LAST, soakText } from "./soakShader";

/** Effects rework: a hit that plays one of the rendered spells. */
const isSpell = (look: string): look is ReworkKind => look === "dark" || look === "lightning" || look === "freeze";

export interface PaintedScene {
  width: number;
  height: number;
  state: TableState;
  you: SeatId | null;
  ui: StageUi;
  reducedMotion: boolean;
  /** The part of the surface the table may use, in pixels from each edge: the rest is under the interface. */
  inset: { top: number; right: number; bottom: number; left: number };
  narrow: boolean;
  /** Index of the seat whose table is shown. */
  seat: number;
  layout: Layout;
  /** The player's card size for the rows. */
  cardSize: number;
  /** The effects and their choices (lib/play/fx.ts). */
  fx: TableFx;
  /** The state's seq and the link's hello count: effects play only between frames of one link, in order. */
  seq: number;
  epoch: number;
  /**
   * The iron frames around the four zone slots. Off (the player's default, worlds.ts) only the cards lie on the
   * ground and an empty pile shows nothing. Absent means shown, for the labs that never say.
   */
  zoneFrames?: boolean;
  /** `state` indexed by id (diff.indexState), when the caller has it already: the stage then does not index it again. */
  index?: Map<ObjectId, Placed>;
  /**
   * The player's speed (lib/play/pace.ts): what the stage's own times are multiplied by. `fx` comes already paced
   * (fx.paceFx). Absent means 1, the Fast speed the times are written for.
   */
  pace?: number;
}

/** How much the painting lights the cards, how glossy they are, how far the camera leans, how much the ground is relit. */
const SOAK = 1;
const GLOSS = 0.25;
/** How dark a card's shadow on the ground is, at the designed look. */
const FLOOR_SHADOW = 0.62;

/** The player's card readability, from their settings. */
export interface CardLook {
  light: number;
  shadow: number;
  gloss: number;
  brightness: number;
  /** Lifts the dark parts of a card toward its plain art: 0 none, 1 fully. */
  ambient: number;
}
const DEPTH = 0.6;
const RELIGHT = 1;

/** A lying card's underside above the ground, and the height one card adds to a pile. */
const GROUND = 0.0016;
const STEP = CARD_T + 0.0003;
/** How far the card under a graveyard's top is turned (radians) when the piles have no frames: enough to read as a heap. */
const GRAVE_ASKEW = 0.16;
/** A card let go over the field lies on top of what is there, not in the same plane as it (where it can be lost). */
const DROP_Y = 0.012;
/** A card backed out of flies home to the hand in this long (seconds), eased like other card moves. */
const HOMING_S = 0.62;
/** A card cast onto the field waits a little above it (castHold "clear"): not yet resolved. */
const WAIT_Y = 0.024;
/**
 * What still chases its goal (a hand's cards under the pointer, a carried card's turn) closes in at this rate, per
 * second, exponential. A card that changes place does not: it takes MOVE_S.
 */
const CARD_EASE = 8.7;
/**
 * A card moving from one place to another (a row closing up, an attacker stepping forward, a spell going to the
 * stack) takes this long, eased in and out: it starts, travels and arrives, where the exponential chase leapt and then
 * crept. Seconds at the Fast speed; about what the chase took to look arrived.
 */
const MOVE_S = 0.38;
/** A card on the stack whose place jumps by more than this share of its width is moving there, not being nudged. */
const HELD_JUMP = 0.75;
/**
 * An attacker's lunge: it draws back, drives at what it hits, and comes home. Milliseconds at Fast; the blow lands at
 * LUNGE_HIT of the way through, the draw-back ends at LUNGE_WIND.
 */
const LUNGE_MS = 460;
const LUNGE_WIND = 0.2;
const LUNGE_HIT = 0.46;
const SEGMENTS = 22;


function cardShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + r, -h / 2);
  shape.lineTo(w / 2 - r, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  shape.lineTo(w / 2, h / 2 - r);
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  shape.lineTo(-w / 2 + r, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  shape.lineTo(-w / 2, -h / 2 + r);
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return shape;
}

/** Stretches a shape's picture coordinates over its whole face. */
function faceUv(geometry: THREE.BufferGeometry, w: number, h: number): void {
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h + 0.5);
  uv.needsUpdate = true;
}

/** A small steady number from an id, so each card keeps its own slight turn. */
function jitterOf(id: string): number {
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) sum = (sum * 31 + id.charCodeAt(i)) % 9973;
  return ((sum % 5) - 2) * 0.012;
}

/** The size of the soft light around a card, for a card of width and height one: the card is the middle of its picture. */
const HALO_W = 128 / 80;
const HALO_H = 160 / 112;

/** A mark hanging from a card, drawn flat on top in screen pixels: a tab with a figure, or a run of counters. */
interface Mark {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
  key: string;
  /** The picture's size and the room in it around the mark, in screen pixels. */
  w: number;
  h: number;
  pad: number;
}

const noMark = (): Mark => ({ mesh: null, key: "", w: 0, h: 0, pad: 0 });

/** The mana colour a light was made from, for the bolt's sound hook. */
function manaKeyOfLight(light: string): ManaKey {
  return (Object.keys(MANA_LIGHT) as ManaKey[]).find((key) => MANA_LIGHT[key] === light) ?? "W";
}

/** What a card on the ground should be. */
interface WantLying {
  x: number;
  y: number;
  z: number;
  turn: number;
  scale: number;
  face: GameObject | null;
  sleeve: string | null;
  glow: number;
  dim: number;
  /** What hangs from the card, and how wide the card is on the screen. Null for a card that carries no marks. */
  marks: CardMarks | null;
  px: number;
  /** Attacking: its edge takes the world's heat. */
  hot: boolean;
  /** Just arrived and not yet able to attack: a little grey and dim. */
  sick: boolean;
  pickable: boolean;
  tapped: boolean;
}

const NO_HIT: StageHit = { kind: "none" };

/** One card on the ground. It eases toward its place, its turn and its size every frame, unless an effect owns it. */
class Lying implements FxCard {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly face: THREE.MeshPhysicalMaterial;
  readonly halo: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly rim: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  /** The tab at the lower right, and the counters at the lower left. */
  readonly tab = noMark();
  readonly hang = noMark();
  /** The card is too narrow on the screen for both side by side: the counters hang one line lower. */
  drop = false;
  hot = false;
  sick = 0;
  toSick = 0;
  textureKey = "";
  imageOf = "";
  artWait: FaceSlot["artWait"] = null;
  readonly pos = new THREE.Vector3();
  readonly to = new THREE.Vector3();
  turn = 0;
  toTurn = 0;
  scale = 1;
  toScale = 1;
  opacity = 0;
  toOpacity = 1;
  glow = 0;
  toGlow = 0;
  dim = 1;
  toDim = 1;
  lift = 0;
  tapped = false;
  pickable = false;
  dying = false;
  /** An attacker from another table, standing in front of the player it attacks. */
  incoming = false;
  // What the effects (fx/layer.ts) move.
  label = "";
  tiltX = 0;
  tiltZ = 0;
  extraY = 0;
  punch = 0;
  own = false;
  ownTurn = false;
  air = false;
  shake: FxCard["shake"] = null;
  readonly hit = { colour: new THREE.Color(), amount: 0 };
  // Effects rework (fx/rework.ts): the spell layer of the face it wears now (the dying face's while it dies), and the
  // recoil a spell adds to its tilt and height.
  spell: SpellFaceUniforms;
  readonly kick = { x: 0, y: 0, z: 0 };
  /** On the effects clock: hidden until then (a card arriving on its pile after its death), 0 when not waiting. */
  waitUntil = 0;
  arriveTo: "grave" | "exile" | null = null;
  /** A leave effect owns it; `gone` once it has finished and the card can be taken away. */
  leaving = false;
  gone = false;
  /** Its death has begun: the marks it carries are hidden. */
  marksOff = false;
  /** Marks held back until a blow lands, so the number changes with the hit. */
  holdMarks = false;
  heldMarks: { marks: CardMarks | null; px: number; narrow: boolean } | null = null;
  tabPunch = 0;
  /** The move under way: where it began, where it was going when it began, and how far along (1 at rest, -1 unset). */
  readonly moveFrom = new THREE.Vector3();
  readonly moveTo = new THREE.Vector3();
  moveScaleFrom = 1;
  moveScaleTo = 1;
  moveTurnFrom = 0;
  moveTurnTo = 0;
  moveT = -1;
  /** The move began while another was under way: it carries on and slows in, with no second start. */
  moveGlide = false;
  /** A lunge at what it attacks: added to where it is drawn, never to where it lies. */
  readonly lunge = { x: 0, y: 0, z: 0 };

  constructor(
    public id: string,
    slab: THREE.BufferGeometry,
    plane: THREE.BufferGeometry,
    light: THREE.Texture,
    outline: THREE.BufferGeometry,
    face: THREE.MeshPhysicalMaterial,
    edge: THREE.Material,
  ) {
    this.face = face;
    this.spell = (face.userData.spell as SpellFaceUniforms | undefined) ?? spellUniforms();
    this.mesh = new THREE.Mesh(slab, [face, edge]);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.view = this;
    // What can be played or chosen is lit at its rim, never washed over: a one-pixel line on its edge, and for what
    // is chosen a soft light on the ground around the card.
    this.halo = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: light, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    this.halo.position.z = -0.0004;
    this.halo.scale.set(CARD_W * HALO_W, CARD_H * HALO_H, 1);
    this.halo.visible = false;
    this.rim = new THREE.LineLoop(outline, new THREE.LineBasicMaterial({ transparent: true, opacity: 0, toneMapped: false }));
    this.rim.position.z = CARD_T + 0.0002;
    this.rim.visible = false;
    this.group.add(this.halo, this.mesh, this.rim);
  }

  dispose(): void {
    this.face.dispose();
    this.halo.material.dispose();
    this.rim.material.dispose();
    this.tab.mesh?.material.dispose();
    this.hang.mesh?.material.dispose();
  }
}

interface WantHeld {
  x: number;
  y: number;
  w: number;
  lean: number;
  order: number;
  /** Null for a hidden card: another player's hand, drawn as their sleeve. */
  face: GameObject | null;
  sleeve?: string | null;
  glow: number;
  dim: number;
}

/** The ids given to the backs of another player's hidden hand: never an object's, never pointed at. */
export const HAND_BACK = "hand-back:";

/** A card held up to the player: in the hand or on the stack. Screen pixels, y down. */
class Held {
  readonly group = new THREE.Group();
  readonly front: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly halo: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly rim: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  textureKey = "";
  imageOf = "";
  artWait: FaceSlot["artWait"] = null;
  x = 0;
  y = 0;
  w = 1;
  lean = 0;
  toX = 0;
  toY = 0;
  toW = 1;
  toLean = 0;
  opacity = 0;
  toOpacity = 1;
  glow = 0;
  toGlow = 0;
  dim = 1;
  toDim = 1;
  order = 0;
  dying = false;
  /** A card back, shown while a drawn card turns over on its way from the library. */
  readonly back: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** A draw from the library: progress 0 to 1, or -1 when the card is not being drawn; where it started. */
  draw = -1;
  readonly drawFrom = { x: 0, y: 0, w: 0 };
  /** Going home to the hand from the field (a cast backed out of): progress 0 to 1, or -1; where it started. */
  homing = -1;
  readonly homeFrom = { x: 0, y: 0, w: 0 };
  /** Moving to a new place (the hand to the stack): progress 0 to 1, or -1; where it started; the place last aimed at. */
  glide = -1;
  readonly glideFrom = { x: 0, y: 0, w: 0 };
  aimX = Number.NaN;
  aimY = Number.NaN;
  readonly backSlot = { textureKey: "", imageOf: "" };
  /** A spell that resolved burns away in its colour: the burn's material while it runs. */
  burn: THREE.ShaderMaterial | null = null;

  constructor(
    public id: string,
    flat: THREE.BufferGeometry,
    plane: THREE.BufferGeometry,
    light: THREE.Texture,
    outline: THREE.BufferGeometry,
    backMap: THREE.Texture,
  ) {
    const over = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    this.halo = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: light, opacity: 0, ...over }));
    this.halo.scale.set(HALO_W, CARD_RATIO * HALO_H, 1);
    this.halo.visible = false;
    this.front = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ color: 0xffffff, ...over }));
    this.front.renderOrder = 1;
    this.rim = new THREE.LineLoop(outline, new THREE.LineBasicMaterial({ opacity: 0, ...over }));
    this.rim.renderOrder = 2;
    this.rim.visible = false;
    this.back = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: backMap, color: 0xffffff, ...over }));
    this.back.renderOrder = 1;
    this.back.visible = false;
    this.group.add(this.halo, this.front, this.back, this.rim);
  }

  dispose(): void {
    this.front.material.dispose();
    this.back.material.dispose();
    this.halo.material.dispose();
    this.rim.material.dispose();
    this.burn?.dispose();
  }
}

interface Arrow extends StageArrow {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

export class PaintedStage {
  readonly element: HTMLCanvasElement;
  readonly bank = new TextureBank();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly over = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly flatCamera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
  private readonly aim: THREE.Vector3;
  private readonly loader = new THREE.TextureLoader();
  private readonly owned: { dispose(): void }[] = [];

  // Light.
  private readonly fire: THREE.PointLight;
  private readonly flash: THREE.PointLight;
  private readonly shade: Record<string, { value: unknown }>;
  // The painting's light on the cards, shared with the effects: the blurred painting, where it lies on the canvas,
  // its mean, whether it is loaded, the board's dimming, and how dark or bright it may make a card.
  private readonly lit = { uGlow: { value: new THREE.Texture() as THREE.Texture }, uOrigin: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2(1, 1) }, uMean: { value: new THREE.Vector3(1, 1, 1) }, uSoak: { value: 0 }, uDim: { value: 1 }, uClamp: { value: new THREE.Vector2(0.62, 1.7) }, uBright: { value: 1 }, uAmbient: { value: 0 } };
  /** The player's card readability (worlds.ts TableSettings): live uniforms, applied each frame, no rebuild. */
  private cardLook: CardLook = { light: SOAK, shadow: 1, gloss: GLOSS, brightness: 1, ambient: 0 };
  private floorShade: THREE.ShadowMaterial | null = null;
  private soaking = false;
  private around: THREE.Texture | null = null;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly mists: THREE.Sprite[] = [];
  private readonly embers: THREE.Points;
  private readonly firePlace: [number, number];

  // Cards.
  private readonly slab: THREE.ExtrudeGeometry;
  private readonly flat: THREE.ShapeGeometry;
  private readonly outline: THREE.BufferGeometry;
  private readonly unit: THREE.ShapeGeometry;
  private readonly unitOutline: THREE.BufferGeometry;
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly edge = new THREE.MeshStandardMaterial({ color: "#1b1a18", roughness: 0.8 });
  private readonly lying = new Map<string, Lying>();
  private readonly held = new Map<string, Held>();
  private readonly leavingLying: Lying[] = [];
  /** Held slots of the battlefield shown (lib/play/reflow.ts), what it was last laid out as, and whose it is. */
  private reflow: ReflowState = emptyReflow();
  private reflowBefore: readonly GameObject[] = [];
  private reflowSeat: SeatId | null = null;
  private reflowPiles: ReadonlyMap<ObjectId, readonly ObjectId[]> = new Map();
  /** When each leaving card's exit started (seconds, performance clock). */
  private readonly exitStarted = new Map<ObjectId, number>();
  /** The exit of a card that left the battlefield: not begun while it still lies here or waits for its blow. */
  private readonly exitOf = (id: ObjectId): { started: number | null; done: boolean } => {
    if (this.lying.has(id)) return { started: null, done: false };
    const card = this.leavingLying.find((each) => each.id === id);
    if (!card) return { started: null, done: true };
    const done = card.leaving ? card.gone : card.opacity <= 0.02;
    return { started: this.exitStarted.get(id) ?? null, done };
  };
  private readonly leavingHeld: Held[] = [];
  private readonly frames: THREE.Mesh[] = [];
  private readonly pile: THREE.Mesh[] = [];
  private readonly pileFace: THREE.MeshPhysicalMaterial;
  private readonly pileSlot = { textureKey: "", imageOf: "" };
  /** The count under each pile, in the same tab the cards carry; `at` is the pile's lower right corner. */
  private readonly pileTags: Record<"library" | "graveyard" | "exile", Mark & { at: THREE.Vector3 }> = {
    library: { ...noMark(), at: new THREE.Vector3() },
    graveyard: { ...noMark(), at: new THREE.Vector3() },
    exile: { ...noMark(), at: new THREE.Vector3() },
  };
  /** The world's colours, for the marks on the cards and the light around them. */
  private readonly look: MarkLook;
  private readonly light: THREE.Texture;
  private arrows: Arrow[] = [];
  private readonly veil: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  // State.
  private now: PaintedScene | null = null;
  /**
   * A card carried out of the hand by the pointer (Table.tsx, lib/play/actions.ts): where the pointer is, and the card
   * on the battlefield once the pointer is over it. It moves as a battlefield card moved by hand does in the effects
   * lab: it trails the pointer with some lag, lifted, leaning with its speed.
   */
  private carried: { id: ObjectId; px: number; py: number; card: Lying | null; vx: number; vz: number } | null = null;
  /** Cards let go over the field while their spell is under way: they lie where they were dropped until it resolves. */
  private readonly dropped = new Map<ObjectId, Lying>();
  /** Where each dropped card was let go, on the ground: a held card that moves away from it is placed from there. */
  private readonly dropHome = new WeakMap<Lying, THREE.Vector3>();
  /** Where a card waiting on the field was last put (screen centre), kept while it stays clear. */
  private readonly waitAt = new WeakMap<Lying, { x: number; y: number }>();
  /** Every id a card cast onto the field has had (hand, stack): what resolves from it resolved there, not in the spotlight. */
  private readonly fieldIds = new Set<ObjectId>();
  /** Dropped cards whose spell has been on the stack: back in the hand, they were backed out of. */
  private readonly castUp = new WeakSet<Lying>();
  private perUnit = 1;
  private index = new Map<ObjectId, Placed>();
  private fit: PlateFit = { scale: 1, x: 0, y: 0, panMin: 0, panMax: 0 };
  private fitKey = "";
  private panKey = "";
  private pan = 0;
  private panNow = 0;
  private readonly lean = new THREE.Vector2();
  private readonly leaning = new THREE.Vector2();
  private width = 1;
  private height = 1;
  /** The screen's device pixels per pixel (2 at most): what marks and pictures are made for. */
  private dpr = 1;
  /** What the canvas is drawn at: `dpr`, or less while frames are slow (lib/play/quality.ts). */
  private renderDpr = 1;
  private quality: QualityState = initialQuality;
  /** The running window the quality is judged on: full-rate frames only. */
  private readonly window = { frames: 0, frameMs: 0, workMs: 0 };
  /** The display's own frame time as far as it was seen. */
  private refreshMs = 1000 / 60;
  /** The loop draws every tick until this time (the display's clock); after it, with nothing moving, about 30 a second. */
  private activeUntil = 0;
  private wasActive = false;
  private shadowFull = 2048;
  private sky: THREE.DirectionalLight | null = null;
  /** The card under the pointer, told by the pointer itself (setRaised), not through a scene. */
  private raised: ObjectId | null = null;
  private sceneRaised: ObjectId | null = null;
  /** Plain frames a tick may still draw for cards whose picture is late (textures.artHeld). */
  private framesLeft = 2;
  private readonly hitMeshes: THREE.Object3D[] = [];
  private readonly hitFound: THREE.Intersection[] = [];
  private readonly hitNdc = new THREE.Vector2();
  /** Where the four piles of the seat on view lie on the ground, for the pointer (pileAt): the ones that answer it. */
  private pileBoxes: PileBox[] = [];
  private reduced = false;
  private dirty = true;
  private disposed = false;
  private frame = 0;
  private last = -1000;
  private readonly raycaster = new THREE.Raycaster();
  private readonly scratch = new THREE.Vector3();
  /** Frame times of the last seconds, for measuring. */
  readonly times: number[] = [];
  /** Time spent in the frame's own script, for measuring. */
  readonly work: number[] = [];

  // Effects (fx/layer.ts), started by events read off the snapshots (lib/play/fxEvents.ts).
  private readonly fx: FxLayer;
  private settings: TableFx = FX_DEFAULTS;
  private events: FxEvents = {};
  private lastSeq = -1;
  private lastEpoch = -1;
  private readonly fitted: THREE.Matrix4;
  /** The tilt that turns a card lying on the ground to face the camera. */
  private readonly facing: number;
  private readonly pointerNdc = new THREE.Vector2(9, 9);
  private readonly hoverAt = new THREE.Vector3();
  private holdNow = 0;
  private dimNow = 1;
  private readonly holdAt = new THREE.Vector3();
  private readonly aimAt = new THREE.Vector3();
  private readonly tiltQ = new THREE.Quaternion();
  private readonly baseQ = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly plateMap: [number, number, number, number] = [1, 1, 0, 0];
  /**
   * Effects run this much slower or faster: a browser test slows them to look at one moment, and the table runs them
   * faster while the beat queue catches up (lib/play/beats.ts FAST_RATE).
   */
  timeScale = 1;
  /** The player's speed, from the scene. */
  private pace = 1;

  constructor(
    private readonly host: HTMLElement,
    private readonly world: World,
    private readonly view: View,
    /** Where a player's plate is on the screen, when the interface shows one: arrows at a player point there. */
    private readonly seatPoint: (seat: SeatId) => { x: number; y: number } | null = () => null,
  ) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer = renderer;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderDpr = pixelRatioAt(this.quality.level, this.dpr);
    renderer.setPixelRatio(this.renderDpr);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    this.element = renderer.domElement;
    Object.assign(this.element.style, { display: "block", position: "absolute", inset: "0", touchAction: "none", userSelect: "none" });
    this.element.setAttribute("role", "img");
    this.element.setAttribute("aria-label", "The game table");
    host.appendChild(this.element);
    this.loader.setCrossOrigin("anonymous");
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    this.bank.setAnisotropy(anisotropy);
    this.bank.onLoad = () => (this.dirty = true);
    this.look = markLook(world);
    this.light = this.bank.halo();

    const { scene } = this;
    const z0 = view.z0;
    const camera = new THREE.PerspectiveCamera((2 * Math.atan(PLATE_H / 2 / view.focal) * 180) / Math.PI, PLATE_W / PLATE_H, 0.01, 20);
    this.camera = camera;
    camera.position.set(view.x0, view.height, 0);
    camera.rotation.set(-(view.pitch * Math.PI) / 180, 0, 0);
    // The camera's own "up", for when it leans: seen from almost straight above, the world's up is nearly the line of
    // sight, and aiming by it would spin the whole view round as the pointer crosses the screen.
    camera.up.set(0, Math.cos((view.pitch * Math.PI) / 180), -Math.sin((view.pitch * Math.PI) / 180));
    // The camera the painting was fitted to, kept as it is now. The painting is thrown from this camera onto real
    // ground, so when the live camera drifts a little the ground, the cards and the far scenery shift by different
    // amounts, as real depth would.
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const fitted = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.fitted = fitted;
    this.facing = Math.PI / 2 - (view.pitch * Math.PI) / 180;
    this.aim = new THREE.Vector3(view.x0, 0, -view.height / Math.tan((view.pitch * Math.PI) / 180));

    // Light that agrees with the painting: the sky's light from behind, a fire, heat from below.
    const sky = new THREE.DirectionalLight(world.sun.color, world.sun.power);
    sky.position.set(view.x0 + world.sun.from[0], world.sun.from[1], z0 + world.sun.from[2]);
    sky.target.position.set(view.x0, 0, z0);
    sky.castShadow = true;
    // A phone gets a smaller shadow map: the cards are small on it, and it has less to spend.
    const shadowSize = Math.min(renderer.capabilities.maxTextureSize, window.innerWidth < 720 ? 2048 : 4096);
    sky.shadow.mapSize.set(shadowSize, shadowSize);
    this.shadowFull = shadowSize;
    this.sky = sky;
    const sc = sky.shadow.camera;
    sc.left = -0.6;
    sc.right = 0.6;
    sc.top = 0.5;
    sc.bottom = -0.5;
    sc.near = 0.3;
    sc.far = 4;
    sky.shadow.bias = -0.0002;
    sky.shadow.normalBias = 0.0006;
    sky.shadow.radius = 2.5;
    scene.add(sky, sky.target);
    scene.add(new THREE.HemisphereLight(world.fill[0], world.fill[1], world.fill[2]));
    const [fx, fz] = ground(view, view.fire[0], view.fire[1]);
    this.firePlace = [fx, fz];
    this.fire = new THREE.PointLight(world.fire, 0.16, 1.4, 2);
    this.fire.position.set(fx, 0.05, fz);
    scene.add(this.fire);
    const heat = new THREE.PointLight("#ff3a22", world.heat, 0.9, 2);
    heat.position.set(0.3, 0.03, z0 + 0.24);
    scene.add(heat);
    // The flash of a card landing: lights the cards here, and the painted ground through its surface maps.
    this.flash = new THREE.PointLight("#ffffff", 0, 0.32, 2);
    this.flash.position.set(0, 0.05, z0);
    scene.add(this.flash);

    // The painting as ground. Where the painting says the flat ground ends (`wall`), the geometry turns upright, so
    // what stands at the back (stones, seats, sky) is a backdrop and not something lying flat.
    const land = new THREE.Group();
    land.visible = false;
    const plateMap = this.loader.load(view.plate, () => {
      land.visible = true;
      this.dirty = true;
    });
    plateMap.colorSpace = THREE.SRGBColorSpace;
    plateMap.anisotropy = anisotropy;
    // The painting's surface maps, baked from the painting: which way each bit of surface faces, how rough it is,
    // and what glows by itself. With them the game's own lights (the fire's flicker, the flash of a card landing,
    // the sun's gleam as the camera leans) shade the painted ground. The painted light stays; only changing light
    // is added.
    // A painting without them (not baked yet, or tried from a file in the world lab) is flat, matte ground that
    // glows nowhere: plain lighting, nothing breaks.
    const companion = (suffix: string, uniform: "uMaps" | "uGlows", plain: [number, number, number]): THREE.Texture => {
      const flat = new THREE.DataTexture(new Uint8Array([...plain, 255]), 1, 1);
      flat.colorSpace = THREE.NoColorSpace;
      flat.needsUpdate = true;
      this.owned.push(flat);
      if (!view.plate.endsWith(".jpg")) return flat;
      const map = this.loader.load(view.plate.replace(/\.jpg$/, `${suffix}.jpg`), () => (this.dirty = true), undefined, () => {
        this.shade[uniform].value = flat;
        this.dirty = true;
      });
      map.colorSpace = THREE.NoColorSpace;
      this.owned.push(map);
      return map;
    };
    const mapsMap = companion("-maps", "uMaps", [128, 128, 255]);
    const glowsMap = companion("-glow", "uGlows", [0, 255, 0]);
    this.owned.push(plateMap);
    this.shade = {
      uPlate: { value: plateMap },
      uMaps: { value: mapsMap },
      uGlows: { value: glowsMap },
      uFitted: { value: fitted },
      uEye: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uRelight: { value: RELIGHT },
      uGlowing: { value: world.glow },
      uFire: { value: new THREE.Vector3(fx, 0.06, fz) },
      uFireColor: { value: new THREE.Color(world.fire) },
      uFirePower: { value: 1 },
      uFlash: { value: new THREE.Vector3(0, 0.05, z0) },
      uFlashColor: { value: new THREE.Color("#ffffff") },
      uFlashPower: { value: 0 },
      uSun: { value: new THREE.Vector3(...world.sun.from).normalize() },
      uSunColor: { value: new THREE.Color(world.sun.color) },
      uDeep: { value: new THREE.Color(`rgb(${world.deep.join(",")})`) },
      uDim: { value: 1 },
      uRip: { value: [new THREE.Vector4(0, 0, -1, 0), new THREE.Vector4(0, 0, -1, 0)] },
      uShimmer: { value: 0 },
    };
    const surface = (right: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3) =>
      new THREE.ShaderMaterial({
        uniforms: { ...this.shade, uRight: { value: right }, uUp: { value: up }, uOut: { value: out } },
        vertexShader: "uniform mat4 uFitted;\nvarying vec4 vAt;\nvarying vec3 vWorld;\nvoid main() {\n  vec4 world = modelMatrix * vec4(position, 1.0);\n  vWorld = world.xyz;\n  vAt = uFitted * world;\n  gl_Position = projectionMatrix * viewMatrix * world;\n}",
        fragmentShader: `
        uniform sampler2D uPlate; uniform sampler2D uMaps; uniform sampler2D uGlows;
        uniform vec3 uEye; uniform float uTime; uniform float uRelight; uniform float uGlowing;
        uniform vec3 uFire; uniform vec3 uFireColor; uniform float uFirePower;
        uniform vec3 uFlash; uniform vec3 uFlashColor; uniform float uFlashPower;
        uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uDeep;
        uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uOut;
        uniform float uDim; uniform vec4 uRip[2]; uniform float uShimmer;
        varying vec4 vAt; varying vec3 vWorld;
        vec3 lamp(vec3 at, vec3 colour, float power, float reach, vec3 base, vec3 n, vec3 eye, float rough) {
          vec3 to = at - vWorld;
          float d = length(to);
          to /= d;
          float fall = power / (1.0 + (d * d) / (reach * reach));
          float shine = pow(max(dot(n, normalize(to + eye)), 0.0), mix(90.0, 6.0, rough)) * (1.0 - rough);
          return colour * fall * (base * max(dot(n, to), 0.0) * 2.2 + shine * 0.5);
        }
        void main() {
          vec2 uv = vAt.xy / vAt.w * 0.5 + 0.5;
          float crest = 0.0;
          // A hit's ripple: a ring runs outward from a point and drags the painting with it as it passes.
          for (int i = 0; i < 2; i += 1) {
            vec4 r = uRip[i];
            if (r.z >= 0.0) {
              vec2 d = (uv - r.xy) * vec2(${(PLATE_W / PLATE_H).toFixed(4)}, 1.0);
              float len = max(length(d), 0.0001);
              float ring = exp(-pow((len - (0.05 + r.z * 0.15)) / 0.024, 2.0)) * pow(1.0 - r.z, 1.5);
              uv += (d / len) * vec2(${(PLATE_H / PLATE_W).toFixed(4)}, 1.0) * ring * r.w * 0.012;
              crest += ring * r.w;
            }
          }
          // Hot ground shimmers.
          if (uShimmer > 0.0) {
            float hotGround = texture2D(uGlows, uv).r;
            uv += uShimmer * (0.25 + 2.0 * hotGround) * 0.0011 * vec2(sin(uv.y * 170.0 + uTime * 2.6), sin(uv.x * 110.0 - uTime * 2.1) * 0.6);
          }
          vec3 base = texture2D(uPlate, uv).rgb;
          vec3 m = texture2D(uMaps, uv).rgb;
          vec2 tilt = m.xy * 2.0 - 1.0;
          vec3 n = normalize(uRight * tilt.x + uUp * tilt.y + uOut * sqrt(max(0.0, 1.0 - dot(tilt, tilt))));
          vec3 eye = normalize(uEye - vWorld);
          vec3 added = lamp(uFire, uFireColor, uFirePower, 0.22, base, n, eye, m.b);
          added += lamp(uFlash, uFlashColor, uFlashPower, 0.2, base, n, eye, m.b);
          added += uSunColor * pow(max(dot(n, normalize(uSun + eye)), 0.0), mix(120.0, 10.0, m.b)) * (1.0 - m.b) * 0.35;
          vec3 extra = texture2D(uGlows, uv).rgb;
          added *= mix(0.35, 1.0, extra.g);
          float hot = extra.r * uGlowing;
          added += base * hot * (0.9 + 0.9 * sin(uTime * 1.3 + vWorld.x * 9.0 + vWorld.z * 7.0));
          // The painting ends softly at its top and bottom, for a screen it does not cover (a phone held upright):
          // it goes into the world's own shadow, the colour of the bands around it.
          float inside = smoothstep(0.0, 0.03, uv.y) * smoothstep(1.0, 0.97, uv.y) * step(0.0, uv.x) * step(uv.x, 1.0);
          gl_FragColor = vec4(mix(uDeep, base * (1.0 + crest * 0.35) * uDim + added * uRelight, inside), 1.0);
          #include <colorspace_fragment>
        }`,
        depthWrite: false,
      });
    const back = view.wall === undefined ? -9 : ground(view, PLATE_W / 2, view.wall)[1];
    const lie = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5 - back), surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
    lie.rotation.x = -Math.PI / 2;
    lie.position.set(view.x0, -0.0006, (1.5 + back) / 2);
    lie.renderOrder = -2;
    land.add(lie);
    if (view.wall !== undefined) {
      const upright = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)));
      upright.position.set(view.x0, 3 - 0.0006, back);
      upright.renderOrder = -2;
      land.add(upright);
    }
    scene.add(land);

    // The painting as surroundings: the view with the sky in it is wrapped around the scene, so the gloss on a card
    // mirrors this world's sky and fire and the cards take a little of its colour.
    this.pmrem = new THREE.PMREMGenerator(renderer);
    const widest = world.plates[world.plates.length - 1].plate;
    this.loader.load(widest, (wide) => {
      if (this.disposed) return wide.dispose();
      wide.mapping = THREE.EquirectangularReflectionMapping;
      wide.colorSpace = THREE.SRGBColorSpace;
      this.around = this.pmrem.fromEquirectangular(wide).texture;
      wide.dispose();
      for (const card of this.lying.values()) {
        card.face.envMap = this.around;
        card.face.needsUpdate = true;
      }
      this.pileFace.envMap = this.around;
      this.pileFace.needsUpdate = true;
      this.dirty = true;
      // Effects rework: every effect's program compiled now, so the first death or spell does not stall a frame.
      if (this.settings.warm) {
        this.warmBurn();
        this.warmFade();
        this.fx.warmUp(this.renderer);
      }
    });

    // The invisible ground: shows nothing but the shadows that fall on it.
    this.floorShade = new THREE.ShadowMaterial({ opacity: FLOOR_SHADOW, color: "#02060a" });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), this.floorShade);
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = z0;
    floor.receiveShadow = true;
    scene.add(floor);

    // The painting lights the cards. A blurred, small copy of the painting keeps its light and shadow but none of
    // its detail; every card pixel is multiplied by the painting's light at that same spot. A card lying in a painted
    // shadow goes dark, one by the painted fire goes warm, with no knowledge of the scene's shapes.
    const glow = document.createElement("canvas");
    glow.width = 364;
    glow.height = 204;
    const glowMap = new THREE.CanvasTexture(glow);
    glowMap.colorSpace = THREE.SRGBColorSpace;
    this.owned.push(glowMap);
    this.lit.uGlow.value = glowMap;
    const source = new Image();
    source.onload = () => {
      if (this.disposed) return;
      const g = glow.getContext("2d", { willReadFrequently: true });
      if (!g) return;
      g.filter = "blur(5px)";
      g.drawImage(source, -12, -12, glow.width + 24, glow.height + 24);
      g.filter = "none";
      // What "normal" light is on this painting: the average over the clear ground in the middle.
      const data = g.getImageData(90, 60, 184, 110).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) sum[c] += (data[i + c] / 255) ** 2.2;
      const n = data.length / 4;
      const grey = (sum[0] + sum[1] + sum[2]) / (3 * n);
      // Mostly brightness, a share of colour: full colour would stain every card with the ground's own hue.
      this.lit.uMean.value.set(grey * 0.45 + (sum[0] / n) * 0.55, grey * 0.45 + (sum[1] / n) * 0.55, grey * 0.45 + (sum[2] / n) * 0.55);
      this.soaking = true;
      glowMap.needsUpdate = true;
      this.dirty = true;
    };
    source.src = view.plate;

    // Card shapes: a slab for the ground, a flat card of width one for what is held up.
    const shape = cardShape(CARD_W, CARD_H, CARD_W * 0.048);
    this.slab = new THREE.ExtrudeGeometry(shape, { depth: CARD_T, bevelEnabled: false, curveSegments: 6 });
    faceUv(this.slab, CARD_W, CARD_H);
    this.flat = new THREE.ShapeGeometry(shape, 6);
    this.outline = new THREE.BufferGeometry().setFromPoints(shape.getPoints(6));
    const unit = cardShape(1, CARD_RATIO, 0.048);
    this.unit = new THREE.ShapeGeometry(unit, 6);
    faceUv(this.unit, 1, CARD_RATIO);
    this.unitOutline = new THREE.BufferGeometry().setFromPoints(unit.getPoints(6));

    // The four slots are the game's own, not the painting's: thin frames lying on the ground, lit by the scene's
    // lights, so their place and size are exact in every painting and every view.
    const frameMap = this.loader.load(world.frame.src, () => (this.dirty = true));
    frameMap.colorSpace = THREE.SRGBColorSpace;
    frameMap.anisotropy = anisotropy;
    this.owned.push(frameMap);
    // Size the frame so a card just fits inside its opening.
    const frameShape = new THREE.PlaneGeometry((CARD_W + 0.007) / world.frame.openX, (CARD_H + 0.007) / world.frame.openY);
    const iron = this.soaked(new THREE.MeshStandardMaterial({ map: frameMap, transparent: true, alphaTest: 0.08, roughness: 0.55, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
    for (let i = 0; i < 4; i += 1) {
      const frame = new THREE.Mesh(frameShape, iron);
      frame.rotation.x = -Math.PI / 2;
      frame.receiveShadow = true;
      frame.visible = false;
      scene.add(frame);
      this.frames.push(frame);
    }
    // The library: a pile of backs, as many as say "a few" or "a lot".
    this.pileFace = this.cardFace();
    for (let i = 0; i < 12; i += 1) {
      const back = new THREE.Mesh(this.slab, [this.pileFace, this.edge]);
      back.rotation.x = -Math.PI / 2;
      back.castShadow = true;
      back.receiveShadow = true;
      back.visible = false;
      scene.add(back);
      this.pile.push(back);
    }

    // Moving air: slow mist across the far ground, embers from the fire.
    const soft = document.createElement("canvas");
    soft.width = 128;
    soft.height = 128;
    const sg = soft.getContext("2d");
    if (sg) {
      const fade = sg.createRadialGradient(64, 64, 0, 64, 64, 64);
      fade.addColorStop(0, "rgba(255,255,255,1)");
      fade.addColorStop(0.5, "rgba(255,255,255,0.35)");
      fade.addColorStop(1, "rgba(255,255,255,0)");
      sg.fillStyle = fade;
      sg.fillRect(0, 0, 128, 128);
    }
    const softMap = new THREE.CanvasTexture(soft);
    this.owned.push(softMap);
    for (let i = 0; i < 9; i += 1) {
      const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: softMap, color: world.air, opacity: 0.08, depthWrite: false, toneMapped: false }));
      mist.scale.set(0.9 + (i % 3) * 0.3, 0.16, 1);
      mist.position.set(-1 + i * 0.26, 0.04 + (i % 2) * 0.03, z0 - 0.34 - (i % 4) * 0.12);
      scene.add(mist);
      this.mists.push(mist);
    }
    this.embers = new THREE.Points(
      new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(36 * 3), 3)),
      new THREE.PointsMaterial({ map: softMap, color: "#ff8a4a", size: 0.007, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.embers.frustumCulled = false;
    scene.add(this.embers);

    // The lower band: the painting darkens into the world's own shadow, like smoke at the frame's edge. The hand is
    // held over it, and the player's life and the question being asked are written on it.
    const fade = document.createElement("canvas");
    fade.width = 2;
    fade.height = 64;
    const fg = fade.getContext("2d");
    if (fg) {
      const deep = world.deep.join(",");
      const down = fg.createLinearGradient(0, 0, 0, 64);
      down.addColorStop(0, `rgba(${deep},0)`);
      down.addColorStop(0.5, `rgba(${deep},0.86)`);
      down.addColorStop(1, `rgba(${deep},0.98)`);
      fg.fillStyle = down;
      fg.fillRect(0, 0, 2, 64);
    }
    const fadeMap = new THREE.CanvasTexture(fade);
    this.owned.push(fadeMap);
    this.veil = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: fadeMap, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    this.veil.renderOrder = -10;
    this.over.add(this.veil);

    // The effects: particles, bolts, marks on the ground, shafts of light, on the scene's own clock.
    this.fx = new FxLayer(scene, camera, view, world, this.lit, () => this.around, () => this.settings, () => this.events, () => this.calm(), () => this.lying.values());
    this.fx.firePoint = [fx, fz];

    // The pointer leans the camera, wherever on the page it is. A finger does not: it is busy tapping.
    window.addEventListener("pointermove", this.onPointer);
    document.documentElement.addEventListener("pointerleave", this.onLeave);
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly onPointer = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse") return;
    const r = this.element.getBoundingClientRect();
    if (r.width === 0) return;
    this.pointerNdc.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
    this.leaning.set(Math.max(-1, Math.min(1, ((event.clientX - r.left) / r.width) * 2 - 1)), Math.max(-1, Math.min(1, -((event.clientY - r.top) / r.height) * 2 + 1)));
    this.wake();
  };

  /** Something is about to move: the loop draws every tick again. */
  private wake(): void {
    this.activeUntil = performance.now() + IDLE_AFTER_MS;
  }

  private readonly onLeave = (): void => {
    this.leaning.set(0, 0);
    this.pointerNdc.set(9, 9);
    this.wake();
  };

  private readonly fxCards: Lying[] = [];
  /** Every card on the ground, staying or leaving, in one reused list. */
  private allLying(): Lying[] {
    this.fxCards.length = 0;
    for (const card of this.lying.values()) this.fxCards.push(card);
    for (const card of this.leavingLying) this.fxCards.push(card);
    return this.fxCards;
  }

  /** The player's card readability; it shows on the next frame. */
  setLook(look: CardLook): void {
    this.cardLook = look;
    for (const card of [...this.lying.values(), ...this.leavingLying]) card.face.envMapIntensity = look.gloss;
    this.dirty = true;
  }

  /** Reduced motion, from the system or from the effects' own setting. */
  private calm(): boolean {
    return this.reduced || this.settings.reducedMotion;
  }

  /** The hooks effects call on the frame they happen (sound). */
  setEvents(events: FxEvents): void {
    this.events = events;
  }

  /** Makes a material take the painting's light: each of its pixels is multiplied by the blurred painting behind it. */
  private soaked<T extends THREE.Material>(material: T): T {
    // Each material keeps its own measure of how grey it is: a creature that just arrived loses some of its colour.
    const sick = { value: 0 };
    material.userData.sick = sick;
    // And its own flash of colour when it is hit.
    const hitColour = { value: new THREE.Color() };
    const hitAmount = { value: 0 };
    material.userData.hitColour = hitColour;
    material.userData.hitAmount = hitAmount;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.lit, { uSick: sick, uHitC: hitColour, uHitK: hitAmount });
      shader.fragmentShader = soakText(shader.fragmentShader);
    };
    material.customProgramCacheKey = () => "soaked";
    return material;
  }

  private cardFace(): THREE.MeshPhysicalMaterial {
    const face = this.soaked(new THREE.MeshPhysicalMaterial({ map: this.bank.back(), roughness: 0.62, clearcoat: 0.3, clearcoatRoughness: 0.42, envMap: this.around, envMapIntensity: this.cardLook.gloss }));
    // Effects rework: the spell layer (fx/spellFace.ts) spliced into every card face; one program for all of them.
    const spell = spellUniforms();
    face.userData.spell = spell;
    const soak = face.onBeforeCompile;
    face.onBeforeCompile = (shader, renderer) => {
      soak.call(face, shader, renderer);
      spliceSpell(shader, spell, SOAK_LAST);
    };
    face.customProgramCacheKey = () => "soaked-spell";
    return face;
  }

  /**
   * Where every card held up to the player goes: the hand along the bottom, the stack. Read from the scene and from the
   * card under the pointer, so a hover re-plans only this (setRaised) and never the whole table.
   */
  private planHeld(next: PaintedScene): Map<string, WantHeld> {
    const { state, ui } = next;
    const seat = state.seats[next.seat] ?? state.seats[0];
    const glowOf = (id: string) => (ui.selected.has(id) ? 1 : ui.selectable.has(id) ? 0.5 : 0);
    const dimOf = (id: string) => (ui.dimOthers && !ui.selected.has(id) && !ui.selectable.has(id) ? 0.42 : 1);
    // What is held up: the hand of the table on view along the bottom, the stack down the right edge, its top card first.
    // At the player's own table their hand; at another player's table that player's, as their sleeve backs, as many
    // as they hold.
    const hold = new Map<string, WantHeld>();
    const mine = state.seats.find((each) => each.id === next.you);
    const ownTable = !!mine && seat.id === mine.id;
    if (!ownTable && !ui.hideHand) {
      // Never a face: even when an adapter sends another player's cards, they are drawn as that player's backs.
      const held = seat.hand ? seat.hand.length : Math.max(0, seat.handCount);
      const ids = Array.from({ length: held }, (_, i) => `${HAND_BACK}${seat.id}:${i}`);
      planHand(ids, next.width, next.height).forEach((slot, order) => {
        hold.set(slot.id, { x: slot.x, y: slot.y, w: slot.w, lean: slot.lean, order: 1 + order, face: null, sleeve: seat.sleeve, glow: 0, dim: 1 });
      });
    }
    if (ownTable && mine?.hand && !ui.hideHand) {
      // A card lifted to the casting spot leaves the fan and waits there, larger, for Cast or Cancel.
      const lifted = ui.lifted && mine.hand.some((card) => card.id === ui.lifted!.id) ? ui.lifted : null;
      const hand = lifted ? mine.hand.filter((card) => card.id !== lifted.id) : mine.hand;
      planHand(hand.map((card) => card.id), next.width, next.height, this.raised, ui.handUp).forEach((slot, order) => {
        hold.set(slot.id, { x: slot.x, y: slot.y, w: slot.w, lean: slot.lean, order: 1 + order, face: hand[order], glow: glowOf(slot.id), dim: dimOf(slot.id) });
      });
      if (lifted) hold.set(lifted.id, { x: lifted.x, y: lifted.y, w: lifted.w, lean: 0, order: 150, face: mine.hand.find((card) => card.id === lifted.id)!, glow: 1, dim: 1 });
    }
    const count = state.stack.length;
    const w = next.narrow ? 58 : 104;
    const h = w * CARD_RATIO;
    const firstY = next.inset.top + (next.narrow ? 84 : 46) + h / 2;
    const room = next.height - next.inset.bottom - h / 2 - firstY;
    const gap = count > 1 ? Math.min(h * 0.36, room / (count - 1)) : 0;
    const stackX = next.width - (next.narrow ? 10 : 24) - w / 2;
    // On a wide screen the stack is a written column (StackColumn): each card flies to its entry and rests behind
    // the entry's picture, where the arrows to its targets start. On a phone the cards themselves are the stack.
    const column = next.narrow || ui.spot ? null : planStack(count, next.width, next.height, next.inset.top, next.inset.bottom);
    const spot = ui.spot ?? null;
    state.stack.forEach((object, order) => {
      // The spotlight: the top of the stack large between the rows, the rest smaller behind it to the left.
      if (spot) {
        const behind = order === 0 ? 0 : Math.min(order, 4);
        hold.set(object.id, { x: spot.x - behind * spot.w * 0.42, y: spot.y + (order === 0 ? 0 : spot.w * 0.16), w: order === 0 ? spot.w : spot.w * 0.78, lean: 0, order: 200 + (count - order), face: object, glow: glowOf(object.id), dim: order === 0 ? 1 : 0.55 });
        return;
      }
      const raised = this.raised === object.id;
      if (column) hold.set(object.id, { x: column.slots[order].x, y: column.slots[order].y, w: order < column.shown ? column.thumb / CARD_RATIO - 6 : 8, lean: 0, order: 200 + (count - order), face: object, glow: 0, dim: 1 });
      else hold.set(object.id, { x: stackX - (raised ? 8 : 0), y: firstY + order * gap, w: order === 0 || raised ? w : w * 0.92, lean: 0, order: 200 + (count - order), face: object, glow: glowOf(object.id), dim: 1 });
    });
    return hold;
  }

  /**
   * The card under the pointer, or none. Told by the pointer itself, outside React: the hand opens around the card
   * and the card lifts, and nothing else on the table is laid out again.
   */
  setRaised(id: ObjectId | null): void {
    if (id === this.raised || this.disposed) return;
    this.raised = id;
    this.dirty = true;
    this.wake();
    const now = this.now;
    if (!now) return;
    for (const [key, to] of this.planHeld(now)) {
      const up = this.held.get(key);
      if (!up || up.dying) continue;
      up.toX = to.x;
      up.toY = to.y;
      up.toW = to.w;
      up.toLean = to.lean;
    }
  }

  /**
   * Starts loading the pictures a snapshot names for the table on view, before any card shows them: the table calls it
   * the moment a snapshot arrives, ahead of the beat queue, so a card is usually revealed with its picture.
   */
  preload(state: TableState): void {
    const now = this.now;
    if (this.disposed || !now) return;
    const seat = state.seats[now.seat] ?? state.seats[0];
    if (!seat) return;
    const sleeves = new Map(state.seats.map((each) => [each.id, each.sleeve]));
    const lying = CARD_W * now.cardSize * this.perUnit;
    const held = now.narrow ? 58 : 104;
    for (const object of [...seat.battlefield, ...seat.command, ...seat.graveyard.slice(-2), ...seat.exile.slice(-2)]) preloadFace(this.bank, object, sleeves.get(object.owner), lying, this.dpr);
    for (const object of state.stack) preloadFace(this.bank, object, sleeves.get(object.owner), held, this.dpr);
    const mine = state.seats.find((each) => each.id === now.you);
    if (mine?.hand && mine.hand.length > 0) {
      const w = planHand(mine.hand.map((card) => card.id), now.width, now.height)[0]?.w ?? held;
      for (const object of mine.hand) preloadFace(this.bank, object, mine.sleeve, w, this.dpr);
    }
  }

  // ---- The scene ----

  setScene(next: PaintedScene): void {
    if (this.disposed || next.width <= 0 || next.height <= 0) return;
    const first = this.now === null;
    const before = this.now?.state ?? null;
    const stateChanged = before !== next.state;
    const seatChanged = this.now !== null && this.now.seat !== next.seat;
    this.now = next;
    this.reduced = next.reducedMotion;
    this.settings = next.fx;
    this.pace = next.pace ?? 1;
    const pace = this.pace;
    this.dirty = true;
    const { state, ui, layout } = next;
    const view = this.view;
    const z0 = view.z0;
    // A caller that still names the raised card in its scene (a lab) is followed when that changes; the table tells
    // the stage directly (setRaised) and leaves this null.
    if ((ui.raised ?? null) !== this.sceneRaised) {
      this.sceneRaised = ui.raised ?? null;
      this.raised = this.sceneRaised;
    }

    const fitKey = `${next.width}x${next.height}|${next.inset.top},${next.inset.right},${next.inset.bottom},${next.inset.left}|${next.narrow}`;
    if (fitKey !== this.fitKey) {
      this.fitKey = fitKey;
      this.width = next.width;
      this.height = next.height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.renderDpr = pixelRatioAt(this.quality.level, this.dpr);
      this.renderer.setPixelRatio(this.renderDpr);
      this.renderer.setSize(next.width, next.height, false);
      this.element.style.width = `${next.width}px`;
      this.element.style.height = `${next.height}px`;
      // On a wide screen the painting covers everything but the strip the hand's shade hides. A phone held upright is
      // too narrow for that at a readable size: there the painting fills the room between the bars, and slides.
      const between = { top: next.inset.top - (next.narrow ? 6 : 14), bottom: next.inset.bottom - (next.narrow ? 4 : 10) };
      // The painting need only reach half way down the lower band: below that the band is all shadow, and the painting
      // ends in that same shadow.
      this.fit = next.narrow ? fitPlate(view, next, next.inset, between) : fitPlate(view, next, next.inset, { top: 0, bottom: Math.round(next.inset.bottom * 0.5) });
      // A wide screen that is not wide enough (a small window, a tablet) would hide part of the field under the
      // panels at its sides: there too the painting only fills the room between the bars, which makes it smaller.
      if (!next.narrow && this.fit.panMax > this.fit.panMin) this.fit = fitPlate(view, next, next.inset, between);
      this.pan = Math.max(this.fit.panMin, Math.min(this.fit.panMax, this.pan));
      const band = handHeight(next.width, next.height) * (next.narrow ? 1.5 : 1.2);
      this.veil.scale.set(next.width, band, 1);
      this.veil.position.set(next.width / 2, band / 2, 0);
      this.flatCamera.right = next.width;
      this.flatCamera.top = next.height;
      this.flatCamera.updateProjectionMatrix();
    }

    const seat = state.seats[next.seat] ?? state.seats[0];
    const sleeves = new Map(state.seats.map((each) => [each.id, each.sleeve]));
    const glowOf = (id: string) => (ui.selected.has(id) ? 1 : ui.selectable.has(id) ? 0.5 : 0);
    const dimOf = (id: string) => (ui.dimOthers && !ui.selected.has(id) && !ui.selectable.has(id) ? 0.42 : 1);
    const out = seat.lost ? 0.5 : 1;

    // The four frames and what lies in them.
    const slots: Slot[] = [layout.exile, layout.grave, layout.commander, layout.library];
    slots.forEach(([x, dz, k], i) => {
      const frame = this.frames[i];
      frame.visible = next.zoneFrames !== false;
      frame.scale.set(k, k, 1);
      frame.position.set(x, 0.0004, z0 + dz);
    });

    // What the pointer finds as a pile (pileAt): each pile's footprint, the command zone as wide as its commanders.
    // An empty pile with no frame is bare ground and answers nothing.
    const framed = next.zoneFrames !== false;
    this.pileBoxes = (
      [
        ["exile", layout.exile, 1],
        ["graveyard", layout.grave, 1],
        ["command", layout.commander, 1 + 0.5 * Math.max(0, seat.command.length - 1)],
        ["library", layout.library, 1],
      ] as const
    )
      .filter(([kind]) => pileNamed(pileCount(seat, kind), framed))
      .map(([kind, [x, dz, k], wide]) => ({ kind, x, z: z0 + dz, w: CARD_W * k * wide, d: CARD_H * k }));

    const want = new Map<string, WantLying>();
    // How wide a card lying at this depth is on the screen: farther rows are smaller where the view is across the field.
    const pxAt = (z: number, width: number) => (project(view, width / 2, 0, z)[0] - project(view, -width / 2, 0, z)[0]) * this.fit.scale;
    const lay = (object: GameObject, x: number, level: number, z: number, scale: number, tapped: boolean, turn: number, tag: boolean, pickable: boolean): void => {
      const marks = tag ? pileMarks(cardMarks(object), ui.piles?.get(object.id)?.length ?? 0) : null;
      want.set(object.id, {
        x,
        y: GROUND + level * STEP,
        z,
        turn: (tapped ? -Math.PI / 2 : 0) + turn,
        scale,
        face: object.faceDown && !object.name ? null : object,
        sleeve: sleeves.get(object.owner) ?? null,
        glow: glowOf(object.id),
        dim: dimOf(object.id) * out,
        marks: marks && (marks.figure || marks.counters.length > 0) ? marks : null,
        px: pxAt(z + ((tapped ? CARD_W : CARD_H) * scale) / 2, (tapped ? CARD_H : CARD_W) * scale),
        hot: ui.attacking.has(object.id),
        sick: tag && object.summoningSick && object.typeLine.includes("Creature"),
        pickable,
        tapped,
      });
    };
    const objects = new Map(seat.battlefield.map((object) => [object.id, object]));
    // A card leaving the battlefield keeps its slot until its exit has played (lib/play/reflow.ts): the rows are laid
    // out with the held slots in place, nothing is drawn in them, and the row closes up once, eased, when all are done.
    if (seatChanged || first || this.reflowSeat !== seat.id) {
      this.reflow = emptyReflow();
      this.reflowBefore = [];
      this.reflowPiles = new Map();
      this.reflowSeat = seat.id;
    }
    const leftField = this.reflowBefore.some((object) => !objects.has(object.id));
    const movedTo = new Map<ObjectId, ObjectId>();
    // Indexed and paired once for a snapshot: the caller's index when it has one.
    const index = stateChanged ? (next.index ?? indexState(state)) : this.index;
    const moves = stateChanged && !seatChanged ? matchMoves(this.index, index) : new Map<ObjectId, ObjectId>();
    if ((leftField || this.reflow.holds.size > 0) && stateChanged) for (const [to, from] of seatChanged ? matchMoves(this.index, index) : moves) movedTo.set(from, to);
    const plan = planReflow(this.reflow, { before: this.reflowBefore, after: seat.battlefield, now: performance.now() / 1000, movedTo, exit: this.exitOf, calm: this.calm(), pace });
    // Token piles hold too: while slots are held the piles are the ones last laid out (a token that left keeps its
    // place in its pile), so a pile losing its top does not open a new slot.
    const piles = plan.keepOrder ? heldPiles(this.reflowPiles, plan.arrange) : (ui.piles ?? new Map<ObjectId, readonly ObjectId[]>());
    const laid = arrangeRows(plan.arrange, layout, next.cardSize, ui.attacking, piles, plan.keepOrder);
    this.reflow = remember(plan.state, laid.map((card) => card.id));
    this.reflowPiles = piles;
    this.reflowBefore = seat.battlefield;
    for (const card of [...laid, ...appendLate(laid, plan.late, next.cardSize, ui.attacking)]) {
      const object = objects.get(card.id);
      if (object) lay(object, card.x, card.level, z0 + card.z, card.scale, card.tapped, jitterOf(card.id), true, true);
    }
    // Creatures attacking this seat stand beyond its far row. They come from the other tables.
    const here = new Set<string>([seat.id, ...seat.battlefield.map((object) => object.id)]);
    const incoming = state.combat.filter((group) => here.has(group.defending) && !objects.has(group.attacker)).map((group) => group.attacker);
    const strangers = new Map<ObjectId, GameObject>();
    for (const other of state.seats) for (const object of other.battlefield) if (incoming.includes(object.id)) strangers.set(object.id, object);
    for (const card of arrangeAttackers(incoming.filter((id) => strangers.has(id)), layout, next.cardSize)) {
      lay(strangers.get(card.id)!, card.x, card.level, z0 + card.z, card.scale, false, jitterOf(card.id), true, true);
    }
    // The command zone shows every commander, side by side when there are two; the piles show their top card.
    seat.command.forEach((object, order) => {
      const [x, dz, k] = layout.commander;
      lay(object, x + (order - (seat.command.length - 1) / 2) * CARD_W * 0.5 * k, order, z0 + dz, k, false, 0, false, true);
    });
    for (const [zone, slot] of [["graveyard", layout.grave], ["exile", layout.exile]] as const) {
      const list = seat[zone];
      // With no frame to say which pile is which, the graveyard is the untidy one: the card under its top lies
      // askew, as discarded cards do, while exile stays square. The top card keeps its place either way.
      const askew = zone === "graveyard" && !framed ? GRAVE_ASKEW : 0.05;
      list.slice(-2).forEach((object, order, shown) => {
        const top = order === shown.length - 1;
        lay(object, slot[0], order, z0 + slot[1], slot[2], false, top ? 0 : askew, false, top);
      });
      this.setCount(this.pileTags[zone], list.length > 1 ? list.length : 0, slot, pxAt);
    }
    const backs = seat.libraryCount <= 0 ? 0 : Math.min(this.pile.length, Math.max(1, Math.ceil(seat.libraryCount / 8)));
    this.pile.forEach((back, level) => {
      const [x, dz, k] = layout.library;
      back.visible = level < backs;
      back.scale.set(k, k, 1);
      back.position.set(x + (level ? (((level * 5) % 3) - 1) * 0.0008 : 0), GROUND + level * STEP, z0 + dz);
    });
    dressFace(this.bank, this.pileSlot, this.pileFace, { face: null, sleeve: seat.sleeve, px: 200 }, this.dpr, () => (this.dirty = true));
    this.setCount(this.pileTags.library, seat.libraryCount, layout.library, pxAt);

    // What is held up: the hand of the table on view along the bottom, the stack down the right edge (planHeld).
    const hold = this.planHeld(next);
    const mine = state.seats.find((each) => each.id === next.you);

    // Reconcile: keep the same card through an id change, bring new cards in from where they came, let the rest go.
    const perUnit = (view.width / FIELD_W) * this.fit.scale;
    this.perUnit = perUnit;
    const arriving = !first && !seatChanged && stateChanged;
    // What happened, read off the two snapshots (lib/play/fxEvents.ts). Nothing plays across a reconnect, for a frame
    // older than the last one, or when the view moves to another table.
    const fxOn = arriving && next.epoch === this.lastEpoch && next.seq >= this.lastSeq;
    if (stateChanged) {
      this.lastEpoch = next.epoch;
      this.lastSeq = next.seq;
    }
    const events: FxEvent[] = fxOn ? detectFx(before, state, this.index, index, moves) : [];
    // When each part of this snapshot starts (lib/play/beats.ts): its hits, its combat groups one after another, the
    // deaths no blow causes, what arrives. The beat queue holds the next snapshot for the same plan.
    const beats = fxOn ? planFromEvents(events, before, state, next.you) : null;
    const deathsAt = (beats?.starts.deaths ?? 0) * pace;
    const arrivalsAt = (beats?.starts.arrivals ?? 0) * pace;
    /** Runs now, or on the effects' clock in `ms`. */
    const later = (ms: number, run: () => void): void => {
      if (ms > 0 && !this.calm()) this.fx.after(ms, run);
      else run();
    };
    const leaves = new Map<ObjectId, Extract<FxEvent, { kind: "leave" }>>();
    const lands = new Map<ObjectId, Extract<FxEvent, { kind: "land" }>>();
    const draws = new Set<ObjectId>();
    /** Cards a blow is on its way to: their marks change when it lands. */
    const struck = new Set<ObjectId>();
    for (const event of events) {
      if (event.kind === "leave") leaves.set(event.id, event);
      else if (event.kind === "land") lands.set(event.id, event);
      else if (event.kind === "draw") draws.add(event.id);
      else if (event.kind === "damage" && event.source && !event.seat) struck.add(event.target);
    }
    /** A card that died or was exiled is destroyed where it lies; its new self waits on its pile until that is over. */
    const burns = (id: ObjectId) => {
      const leave = leaves.get(id);
      return !!leave && (leave.where === "graveyard" || leave.where === "exile" || leave.where === "command" || (leave.where === "gone" && leave.token));
    };
    for (const [to, from] of moves) {
      // Effects: a drop waiting for its permanent follows the object as its id changes between zones.
      this.fx.carryDrop(from, to);
      // A card dropped from the hand follows its object through the stack.
      const lying = this.dropped.get(from);
      if (lying && !this.dropped.has(to)) {
        this.dropped.delete(from);
        this.dropped.set(to, lying);
        lying.id = to;
        this.fieldIds.add(to);
      }
      const card = this.lying.get(from);
      if (card && want.has(to) && !this.lying.has(to) && !burns(from)) {
        this.lying.delete(from);
        card.id = to;
        this.lying.set(to, card);
      }
      const up = this.held.get(from);
      if (up && hold.has(to) && !this.held.has(to)) {
        this.held.delete(from);
        up.id = to;
        this.held.set(to, up);
      }
    }
    let landings = 0;
    // Only a permanent takes over the dropped card; a spell gone to a pile burns away where it waited (below).
    const onBattlefield = new Set(next.state.seats.flatMap((seat) => seat.battlefield.map((object) => object.id)));
    for (const [id, to] of want) {
      let card = this.lying.get(id);
      // The permanent of a card dropped from the hand: it is that card, already on the ground where it was let go.
      const claimed = card || !onBattlefield.has(id) ? undefined : (this.dropped.get(id) ?? this.dropped.get(moves.get(id) ?? ""));
      if (claimed) {
        for (const [key, one] of this.dropped) if (one === claimed) this.dropped.delete(key);
        claimed.id = id;
        claimed.air = false;
        this.fieldIds.add(id);
        this.lying.set(id, claimed);
        card = claimed;
      }
      if (!card) {
        card = new Lying(id, this.slab, this.plane, this.light, this.outline, this.cardFace(), this.edge);
        this.lying.set(id, card);
        this.scene.add(card.group);
        card.to.set(to.x, to.y, to.z);
        card.toTurn = to.turn;
        card.toScale = to.scale;
        card.label = to.face?.name || "card";
        const from = moves.get(id);
        const up = from ? this.held.get(from) : undefined;
        const land = lands.get(id);
        card.pos.set(to.x, to.y, to.z);
        card.turn = to.turn;
        card.scale = to.scale;
        if (from && burns(from)) {
          // It shows on its pile once its death on the field is over.
          const exiled = leaves.get(from)?.where === "exile";
          card.waitUntil = this.fx.time + (this.calm() ? 0.3 : ((exiled ? this.settings.exile.ms : this.settings.destroy.ms) + 450 * pace + deathsAt) / 1000);
          card.arriveTo = exiled ? "exile" : "grave";
          card.opacity = 0;
        } else if (land && land.from !== "battlefield" && objects.has(id) && landings < MAX_LANDINGS) {
          // A permanent comes down with its weight: from where it was held up (the hand, the stack), or from above its place.
          landings += 1;
          const start = up ? this.facingPoint(up.x, up.y, up.w) : null;
          if (start) {
            card.pos.copy(start);
            card.tiltX = this.facing;
            card.turn = 0;
            card.scale = 1;
            card.opacity = 1;
          } else {
            card.pos.y += 0.12;
            card.opacity = 0;
          }
          const play = this.settings.play;
          const landing = card;
          const light = manaLight(objects.get(id)!.manaCost);
          if (land.from === "stack" || arrivalsAt <= 0 || this.calm()) this.fx.fly(landing, play.variant, play.ms * (land.from === "stack" ? 0.85 : 1), play.intensity, light);
          else {
            // It arrives after what this same snapshot destroyed: held where it starts until its turn.
            landing.own = true;
            this.fx.after(arrivalsAt, () => {
              if (!landing.dying) this.fx.fly(landing, play.variant, play.ms, play.intensity, light);
            });
          }
        } else {
          // One held up a moment ago falls from where it was; one from nowhere settles.
          const air = arriving && up ? this.airPoint(up.x, up.y, 0.13) : null;
          card.pos.copy(air ?? this.scratch.set(to.x, to.y + (arriving ? 0.03 : 0), to.z));
        }
      }
      card.dying = false;
      card.to.set(to.x, to.y, to.z);
      card.toTurn = to.turn;
      card.toScale = to.scale;
      if (claimed) {
        // It resolved where it waited: a flash there in its colour, then it settles into its place with the weight of a
        // landing. Its drop threw the one dust (fx/layer.ts claims the drop's record), so the settling throws none.
        const colour = manaLight(index.get(id)?.object.manaCost ?? "");
        if (!this.calm()) this.fx.flashAt(claimed.pos.x, claimed.pos.y, claimed.pos.z, colour, 0.55);
        const play = this.settings.play;
        this.fx.fly(claimed, play.variant, play.ms * 0.85, play.intensity, colour);
      }
      card.toOpacity = 1;
      card.toGlow = to.glow;
      card.toDim = to.dim;
      card.tapped = to.tapped;
      card.pickable = to.pickable;
      card.incoming = strangers.has(id);
      card.hot = to.hot;
      card.toSick = to.sick ? 1 : 0;
      card.label = to.face?.name || "card";
      dressFace(this.bank, card, card.face, { face: to.face, sleeve: to.sleeve, px: CARD_W * to.scale * perUnit }, this.dpr, () => (this.dirty = true), true);
      if (struck.has(id)) card.holdMarks = true;
      if (card.holdMarks) card.heldMarks = { marks: to.marks, px: to.px, narrow: next.narrow };
      else this.setMarks(card, to.marks, to.px, next.narrow);
    }
    // A dropped card whose spell left the stack with no permanent (an instant, a counter) goes.
    const myHand = next.state.seats.find((seat) => seat.id === next.you)?.hand ?? [];
    for (const [key, card] of this.dropped) {
      const placed = index.get(key);
      if (placed?.zone === "stack") this.castUp.add(card);
      // Backed out of after it went on the stack: it flies back to the hand from where it waited (the engine may have
      // given it a new id in the hand: then the hand's card of its name).
      const back = placed?.zone === "hand" && this.castUp.has(card) ? key : !placed && this.castUp.has(card) ? myHand.find((object) => object.name === card.label)?.id ?? null : null;
      if (back) {
        this.dropped.delete(key);
        this.fx.forgetDrop(key);
        this.backToHand(card, back);
        continue;
      }
      if (!placed || (placed.zone !== "hand" && placed.zone !== "stack")) {
        this.dropped.delete(key);
        this.fx.forgetDrop(key);
        // Resolved (an instant, a sorcery) or countered: it burns away where it waited, as a spell does on the stack.
        const gone = next.state.seats.flatMap((seat) => [...seat.graveyard, ...seat.exile]).find((object) => object.id === key);
        if (gone) this.burnLying(card, manaLight(gone.manaCost));
        else this.retire(card);
      }
    }
    // While its spell is cast, a dropped card keeps off the player's permanents, and above all off what can pay.
    for (const card of this.dropped.values()) this.keepClear(card);
    /** The deaths this step, started now, when a blow lands, or at a board wipe's flash. */
    const starts = new Map<ObjectId, (opt: { from?: { u: number; v: number }; thin?: number; ms?: number }) => void>();
    for (const [id, card] of this.lying) {
      if (want.has(id)) continue;
      this.lying.delete(id);
      card.dying = true;
      card.pickable = false;
      card.toGlow = 0;
      this.leavingLying.push(card);
      if (!burns(id)) {
        card.toOpacity = 0;
        this.exitStarted.set(id, performance.now() / 1000);
        continue;
      }
      card.leaving = true;
      card.own = true;
      const exiled = leaves.get(id)?.where === "exile";
      let started = false;
      starts.set(id, (opt) => {
        if (started || card.gone) return;
        started = true;
        this.exitStarted.set(id, performance.now() / 1000);
        card.marksOff = true;
        const s = exiled ? this.settings.exile : this.settings.destroy;
        this.fx.leave(card, s.variant, opt.ms ?? s.ms, s.intensity, opt, () => {
          card.gone = true;
          card.opacity = 0;
        });
      });
    }
    for (const event of events) {
      if (event.kind !== "tap") continue;
      const card = this.lying.get(event.id);
      if (card && !card.own) this.fx.tap(card, event.tapped);
    }
    // Damage travels from its source to what it hits; a death it causes waits for the blow.
    const waiting = new Set<ObjectId>();
    let bolts = 0;
    // Effects rework: the card that caused a hit, by the id it had in the step before (or now), so the hit plays its
    // spell (spellFor: red lightning, black dark magic, blue or a holding tap frost). Combat stays the plain blow.
    const sourceOf = (id: ObjectId | null): { manaCost: string; rulesText: string } | null => {
      if (!id) return null;
      for (const each of [before, state]) {
        if (!each) continue;
        const onStack = each.stack.find((object) => object.id === id);
        if (onStack) return onStack;
        for (const seatHere of each.seats) {
          for (const zone of Object.values(seatHere)) {
            if (!Array.isArray(zone)) continue;
            for (const object of zone as unknown[]) if (object && typeof object === "object" && (object as { id?: unknown }).id === id) return object as { manaCost: string; rulesText: string };
          }
        }
      }
      return null;
    };
    const wasAttacker = new Set(before?.combat.map((group) => group.attacker) ?? []);
    /** Attackers already lunging in this snapshot, and when their blow lands: a second blocker is struck by the same lunge. */
    const lunging = new Map<ObjectId, number>();
    for (const event of events) {
      if (event.kind !== "damage") continue;
      const look = event.combat ? "current" : spellFor(this.settings.bolt.spell, sourceOf(event.source));
      // How hard it lands follows how much it dealt; the amount is written by the card it hit (a player's is written
      // at their life total). A lethal blow from a spell has no amount the snapshots tell, and its death says it.
      const strength = this.settings.bolt.intensity * hitStrength(event.amount, event.lethal);
      const written = !event.seat && (!event.lethal || event.combat) ? damageText(event.amount) : null;
      const startsAt = (beats ? (event.combat ? groupStart(beats, event.group) : beats.starts.hits) : 0) * pace;
      const target = event.seat ? null : (this.lying.get(event.target) ?? this.leavingLying.find((card) => card.id === event.target && card.leaving && !card.gone) ?? null);
      const here = !!target || (event.seat && event.target === seat.id);
      const from = event.source ? this.sourcePoint(event.source) : null;
      if (!here && !from?.here) continue;
      const aim = target ? () => this.aimAt.set(target.pos.x, target.pos.y + 0.012, target.pos.z) : this.seatPoint3d(event.target);
      if (!aim) continue;
      if (target && event.lethal) waiting.add(target.id);
      const strike = () => {
        const at = aim();
        const dx = from ? at.x - from.point.x : 0;
        const dz = from ? at.z - from.point.z : -1;
        const long = Math.hypot(dx, dz) || 1;
        if (target) {
          target.holdMarks = false;
          if (target.heldMarks) this.setMarks(target, target.heldMarks.marks, target.heldMarks.px, target.heldMarks.narrow);
          target.heldMarks = null;
          target.tabPunch = this.calm() ? 0 : 1;
        }
        this.fx.impact(target, at, dx / long, dz / long, event.colour, strength, event.seat ? (state.seats.find((each) => each.id === event.target)?.name ?? "player") : "card", this.fitted, event.lethal, look);
        if (target && written) this.hitNumber(target, written);
        if (!target && event.seat) this.edgeGlow(event.target, isSpell(look) ? reworkLight(look, this.settings.rework.darkColour) : event.colour);
        if (target && event.lethal) this.fx.after(280 * pace, () => starts.get(target.id)?.({ from: this.fx.sideTowards(target, target.pos.x - (dx / long) * CARD_H * 0.2, target.pos.z - (dz / long) * CARD_H * 0.2) }));
      };
      if (event.combat) {
        // Combat: the creature itself goes at what it hits, a short heavy move there and back, and the blow lands as
        // it arrives. Nothing flies across the table. A blocker striking back goes a shorter way.
        const source = event.source;
        const striker = source ? (this.lying.get(source) ?? this.leavingLying.find((card) => card.id === source && card.leaving && !card.gone)) : undefined;
        const landsAt = source ? lunging.get(source) : undefined;
        if (landsAt !== undefined) later(landsAt, strike);
        else if (source && striker && !this.calm()) {
          lunging.set(source, startsAt + LUNGE_MS * pace * LUNGE_HIT);
          later(startsAt, () => this.lungeAt(striker, aim, LUNGE_MS * pace, wasAttacker.has(source) ? 1 : 0.55, strike));
        } else later(startsAt + (this.calm() ? 0 : LUNGE_MS * pace * LUNGE_HIT), strike);
        continue;
      }
      later(startsAt, () => {
        if (from && bolts < 10) {
          bolts += 1;
          this.events.onBolt?.(manaKeyOfLight(event.colour));
          this.fx.bolt(from.point, aim, event.colour, strike, target, look);
        } else strike();
      });
    }
    // What died and was not waiting for a blow: at once, or, when several creatures die together, at a wipe's flash.
    const free = [...starts.keys()].filter((id) => !waiting.has(id));
    const victims = free.filter((id) => leaves.get(id)?.creature);
    const wiped = events.some((event) => event.kind === "wipe") && victims.length >= WIPE_AT && !this.calm();
    if (wiped) {
      const cards = victims.map((id) => this.leavingLying.find((card) => card.id === id)).filter((card): card is Lying => !!card);
      const centre = new THREE.Vector3();
      for (const card of cards) centre.add(card.pos);
      centre.divideScalar(Math.max(1, cards.length));
      cards.sort((a, b) => Math.abs(a.pos.x - centre.x) - Math.abs(b.pos.x - centre.x));
      const s = this.settings;
      const total = Math.min(1500 * pace, s.react.wipeMs);
      const length = Math.min(450 * pace, s.destroy.ms);
      const each = cards.length > 1 ? Math.max(0, Math.min(60 * pace, (total * 0.8 - 290 * pace - length) / (cards.length - 1))) : 0;
      const thin = cards.length > 6 ? 0.4 : 0.8;
      later(deathsAt, () => {
        this.fx.wipe(cards.length, centre, this.fitted, () => {
          cards.forEach((card, i) => this.fx.after(50 * pace + i * each, () => starts.get(card.id)?.({ thin, ms: length, from: this.fx.sideTowards(card, centre.x, centre.z + 0.03) })));
        });
        for (const id of free) if (!victims.includes(id)) starts.get(id)?.({});
      });
    } else {
      // After the hits of this same snapshot, not with them.
      const thin = free.length > 6 ? 0.4 : free.length > 2 ? 0.8 : 1;
      later(deathsAt, () => {
        for (const id of free) starts.get(id)?.({ thin });
      });
    }
    for (const [id, to] of hold) {
      let up = this.held.get(id);
      if (!up) {
        up = new Held(id, this.unit, this.plane, this.light, this.unitOutline, this.bank.back());
        this.held.set(id, up);
        this.over.add(up.group);
        // A card that lay on the ground a moment ago (returned to the hand, say) rises from there.
        const from = moves.get(id);
        const down = from ? this.leavingLying.find((card) => card.id === from) : undefined;
        const at = arriving && down ? this.screen(this.scratch.copy(down.pos)) : null;
        up.x = at?.x ?? to.x;
        up.y = at?.y ?? to.y + (arriving ? 24 : 0);
        up.w = at ? CARD_W * perUnit : to.w;
        up.lean = to.lean;
        if (draws.has(id)) {
          if (to.face) this.events.onDraw?.(to.face.name);
          if (!this.calm()) {
            // Drawn: it turns over on its way from the library (this table's pile, when it is the player's own).
            const own = !!mine && seat.id === mine.id;
            const [lx, ldz, lk] = layout.library;
            const pile = own ? this.screen(this.scratch.set(lx, GROUND, z0 + ldz)) : { x: to.x, y: next.height + to.w };
            up.draw = 0;
            up.drawFrom.x = pile.x;
            up.drawFrom.y = pile.y;
            up.drawFrom.w = own ? CARD_W * lk * perUnit : to.w;
            up.x = pile.x;
            up.y = pile.y;
            up.w = up.drawFrom.w;
            dressFace(this.bank, up.backSlot, up.back.material, { face: null, sleeve: mine?.sleeve ?? null, px: to.w }, this.dpr, () => (this.dirty = true));
          }
        }
      }
      up.dying = false;
      up.toX = to.x;
      up.toY = to.y;
      up.toW = to.w;
      up.toLean = to.lean;
      up.toOpacity = 1;
      up.toGlow = to.glow;
      up.toDim = to.dim;
      up.order = to.order;
      up.group.renderOrder = to.order;
      dressFace(this.bank, up, up.front.material, { face: to.face, sleeve: to.sleeve, px: to.w }, this.dpr, () => (this.dirty = true), true);
    }
    for (const [id, up] of this.held) {
      if (hold.has(id)) continue;
      this.held.delete(id);
      up.dying = true;
      up.toOpacity = 0;
      up.toGlow = 0;
      this.leavingHeld.push(up);
    }
    // The stack's beats: a cast flares the fire and lights the ground in its colour; a spell that is done burns away.
    for (const event of events) {
      if (event.kind === "cast") {
        this.events.onCast?.(event.name);
        this.fx.flare(0.7);
        const up = this.held.get(event.id);
        const at = up ? this.airPoint(up.toX, up.toY, 0.05) : null;
        if (at) this.fx.flashAt(at.x, at.y, at.z, event.colour, 0.6);
      } else if (event.kind === "resolve") {
        this.events.onResolve?.(event.name);
        // Effects: a spell gone without a permanent (countered, say) will never land where it was dropped.
        if (!event.permanent) {
          this.fx.forgetDrop(event.id);
          this.fx.forgetDrop(event.to);
        }
        const up = this.leavingHeld.find((each) => each.id === event.id);
        if (up && !event.permanent && event.zone === "graveyard") this.burnHeld(up, event.colour);
      }
    }
    this.index = index;
    const inUse = new Set<string>();
    for (const each of state.seats) for (const object of [...each.battlefield, ...each.graveyard.slice(-2), ...each.exile.slice(-2), ...each.command, ...(each.hand ?? [])]) if (object.image) inUse.add(object.image.normal);
    for (const object of state.stack) if (object.image) inUse.add(object.image.normal);
    this.bank.trim(inUse);

    // Where the painting slides, what a choice is about is slid into view.
    const panKey = `${fitKey}|${next.seat}|${ui.dimOthers ? [...ui.selectable].join(",") : ""}`;
    if (panKey !== this.panKey) {
      this.panKey = panKey;
      if (this.fit.panMax > this.fit.panMin && ui.dimOthers) {
        let low = Infinity;
        let high = -Infinity;
        for (const id of ui.selectable) {
          const to = want.get(id);
          if (!to) continue;
          const x = project(view, to.x, 0, to.z)[0] * this.fit.scale + this.fit.x;
          low = Math.min(low, x);
          high = Math.max(high, x);
        }
        const margin = 40;
        let pan = this.pan;
        if (high + pan > next.width - next.inset.right - margin) pan = next.width - next.inset.right - margin - high;
        if (low + pan < next.inset.left + margin) pan = next.inset.left + margin - low;
        if (Number.isFinite(low)) this.pan = Math.max(this.fit.panMin, Math.min(this.fit.panMax, pan));
      }
    }

    this.setArrows(ui.arrows);
    if (first || seatChanged || this.reduced) this.settle(!first && !this.reduced);
  }

  /** Shows a picture as a mark, or takes the mark away. `key` says what the picture is, so it is made once. */
  private setMark(mark: Mark, key: string, make: (() => MarkPicture) | null): void {
    if (!make) key = "";
    if (key === mark.key) return;
    mark.key = key;
    if (!make) {
      if (mark.mesh) {
        this.over.remove(mark.mesh);
        mark.mesh.material.dispose();
        mark.mesh = null;
      }
      return;
    }
    const picture = make();
    if (!mark.mesh) {
      mark.mesh = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      mark.mesh.renderOrder = -5;
      this.over.add(mark.mesh);
    }
    mark.mesh.material.map = picture.texture;
    mark.mesh.material.needsUpdate = true;
    mark.w = picture.width / this.dpr;
    mark.h = picture.height / this.dpr;
    mark.pad = picture.pad / this.dpr;
  }

  /** What hangs from a card that is `px` wide on the screen: its figure at the right, its counters at the left. */
  private setMarks(card: Lying, marks: CardMarks | null, px: number, narrow: boolean): void {
    const h = Math.round(tabHeight(px, narrow) * this.dpr);
    const key = marks ? `${h}|${marksKey(marks)}` : "";
    const figure = marks?.figure;
    let taken = 0;
    this.setMark(card.tab, key, figure ? () => this.bank.figureTab(figure.text, figure.tone, h, this.dpr, this.look) : null);
    if (figure) taken = card.tab.w - card.tab.pad * 2 + 3;
    const counters = marks?.counters ?? [];
    this.setMark(card.hang, `${key}|${Math.round(px)}`, counters.length > 0 ? () => this.bank.counterTabs(counters, h, Math.max(0, px - taken) * this.dpr, this.dpr, this.look) : null);
    card.drop = !!figure && counters.length > 0 && taken + card.hang.w - card.hang.pad * 2 > px;
  }

  /** The count under a pile, hanging from its lower right corner. Nothing for an empty pile. */
  private setCount(tag: Mark & { at: THREE.Vector3 }, count: number, slot: Slot, pxAt: (z: number, width: number) => number): void {
    const z = this.view.z0 + slot[1] + (CARD_H * slot[2]) / 2;
    tag.at.set(slot[0] + (CARD_W * slot[2]) / 2, GROUND, z);
    const h = Math.round(tabHeight(pxAt(z, CARD_W * slot[2]), this.now?.narrow ?? false) * this.dpr);
    this.setMark(tag, `${h}|${count}`, count > 0 ? () => this.bank.figureTab(String(count), "plain", h, this.dpr, this.look) : null);
  }

  private setArrows(arrows: StageArrow[]): void {
    for (const arrow of this.arrows) {
      this.over.remove(arrow.mesh);
      arrow.mesh.geometry.dispose();
      arrow.mesh.material.dispose();
    }
    this.arrows = arrows.map((arrow) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(((SEGMENTS + 1) * 2 + 3) * 3), 3));
      const order: number[] = [];
      for (let i = 0; i < SEGMENTS; i += 1) order.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      const head = (SEGMENTS + 1) * 2;
      order.push(head, head + 1, head + 2);
      geometry.setIndex(order);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: arrow.strong ? WORLD_INK : this.look.accent, transparent: true, opacity: arrow.strong ? 0.95 : 0.85, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 900;
      this.over.add(mesh);
      return { ...arrow, mesh };
    });
  }

  /** Puts everything where it is going, at once. */
  private settle(fadeIn: boolean): void {
    for (const card of this.lying.values()) {
      // An effect's card (a reduced-motion fade, say) finishes on its own.
      if (card.own || card.waitUntil > 0) continue;
      card.pos.copy(card.to);
      card.turn = card.toTurn;
      card.scale = card.toScale;
      if (!fadeIn) card.opacity = card.toOpacity;
    }
    for (const up of this.held.values()) {
      up.x = up.toX;
      up.y = up.toY;
      up.w = up.toW;
      up.lean = up.toLean;
      if (!fadeIn) up.opacity = up.toOpacity;
    }
    for (const card of this.leavingLying) if (!card.leaving) card.opacity = 0;
    for (const up of this.leavingHeld) up.opacity = 0;
    this.panNow = this.pan;
  }

  // ---- Where things are ----

  /** A point of the scene as a screen pixel. Changes the vector it is given. */
  private screen(world: THREE.Vector3): { x: number; y: number } {
    const point = world.project(this.camera);
    return { x: ((point.x + 1) / 2) * this.width, y: ((1 - point.y) / 2) * this.height };
  }

  /** The point at this height above the ground that a screen pixel looks through. */
  private airPoint(px: number, py: number, height: number): THREE.Vector3 | null {
    const direction = new THREE.Vector3((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    if (direction.y > -1e-4) return null;
    return this.camera.position.clone().addScaledVector(direction, (height - this.camera.position.y) / direction.y);
  }

  /**
   * The point in the scene where a card held up on the screen (in the hand, on the stack) would be, at its size and
   * facing the camera: where a card that goes from the screen to the ground starts, so it does not jump.
   */
  private facingPoint(px: number, py: number, w: number): THREE.Vector3 | null {
    if (w <= 0 || this.width <= 0) return null;
    const direction = new THREE.Vector3((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    const fullH = PLATE_H * this.fit.scale;
    const focal = (fullH / 2 / Math.tan((this.camera.fov * Math.PI) / 360)) * this.camera.zoom;
    const distance = Math.max(0.12, Math.min(0.9, (CARD_W * focal) / w));
    const at = this.camera.position.clone().addScaledVector(direction, distance);
    return at.y > 0.02 ? at : this.airPoint(px, py, 0.05);
  }

  /** Where damage comes from: a card on this table, a card held up (the stack), or a player's plate. `here`: on this table. */
  private sourcePoint(id: ObjectId): { point: THREE.Vector3; here: boolean } | null {
    const card = this.lying.get(id) ?? this.leavingLying.find((each) => each.id === id);
    if (card) return { point: new THREE.Vector3(card.pos.x, card.pos.y + 0.022, card.pos.z), here: true };
    const up = this.held.get(id) ?? this.leavingHeld.find((each) => each.id === id);
    if (up) {
      const point = this.facingPoint(up.x, up.y, Math.max(up.w, 40));
      return point ? { point, here: true } : null;
    }
    const at = this.anchor(id);
    const point = at ? (this.airPoint(at.x, at.y, 0.02) ?? this.facingPoint(at.x, at.y, 30)) : null;
    return point ? { point, here: false } : null;
  }

  /**
   * An attacker goes at what it hits: it draws back a little, drives forward with its weight, the blow lands (`hit`)
   * as it arrives, and it comes home. The card's place does not change; the lunge is added to where it is drawn.
   * `reach`: 1 for an attacker, less for a blocker striking back.
   */
  private lungeAt(card: Lying, aim: () => THREE.Vector3, ms: number, reach: number, hit: () => void): void {
    const at = aim();
    const dx = at.x - card.pos.x;
    const dz = at.z - card.pos.z;
    const far = Math.hypot(dx, dz);
    if (far < 1e-4) {
      this.fx.after(ms * LUNGE_HIT, hit);
      return;
    }
    const length = CARD_H * card.scale;
    const go = Math.max(length * 0.18, Math.min(far * 0.45, length * 0.85)) * reach;
    const back = 0.14;
    let struck = false;
    this.fx.tween(ms, (k) => {
      let along: number;
      if (k < LUNGE_WIND) along = -back * outQuad(k / LUNGE_WIND);
      else if (k < LUNGE_HIT) along = lerp(-back, 1, inCubic((k - LUNGE_WIND) / (LUNGE_HIT - LUNGE_WIND)));
      else along = 1 - inOutCubic((k - LUNGE_HIT) / (1 - LUNGE_HIT));
      card.lunge.x = (dx / far) * go * along;
      card.lunge.z = (dz / far) * go * along;
      // Lifted as it gathers, down on the blow.
      card.lunge.y = k < LUNGE_HIT ? 0.007 * hump(k / LUNGE_HIT) : 0;
      if (!struck && k >= LUNGE_HIT) {
        struck = true;
        hit();
      }
      this.dirty = true;
    }, () => {
      card.lunge.x = 0;
      card.lunge.y = 0;
      card.lunge.z = 0;
      if (!struck) hit();
    });
  }

  /**
   * The amount of a hit, written above the far edge of the card it struck (off the card's picture), in the table's
   * number style and the world's heat; it rises a little and fades. Nothing to click.
   */
  private hitNumber(card: Lying, text: string): void {
    const box = this.renderer.domElement.parentElement;
    if (!box || typeof document === "undefined") return;
    const deep = ((card.tapped ? CARD_W : CARD_H) * card.scale) / 2;
    const at = this.screen(this.scratch.set(card.pos.x, card.pos.y + CARD_T, card.pos.z - deep));
    const mark = document.createElement("span");
    mark.className = "play-num play-hit-num";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = text;
    mark.style.left = `${Math.round(at.x)}px`;
    mark.style.top = `${Math.round(at.y) - 6}px`;
    box.appendChild(mark);
    const calm = this.calm();
    const frames = calm
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }]
      : [
          { opacity: 0, transform: "translate(-50%, -60%)" },
          { opacity: 1, transform: "translate(-50%, -100%)", offset: 0.14 },
          { opacity: 1, transform: "translate(-50%, -135%)", offset: 0.7 },
          { opacity: 0, transform: "translate(-50%, -160%)" },
        ];
    const run = mark.animate?.(frames, { duration: 1100 * this.pace, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", fill: "forwards" });
    if (run) run.onfinish = () => mark.remove();
    else window.setTimeout(() => mark.remove(), 1100 * this.pace);
  }

  private edgeBand: HTMLDivElement | null = null;

  /**
   * Effects rework: a player hit, the edge of the screen they sit at (the one nearest their plate) takes the hit's
   * colour for a moment. A soft band, no text, nothing to click.
   */
  private edgeGlow(seat: SeatId, colour: string): void {
    const box = this.renderer.domElement.parentElement;
    const scene = this.now;
    if (!box || !scene || typeof document === "undefined") return;
    const at = this.seatPoint(seat);
    const fx = at ? at.x / Math.max(1, scene.width) : 0.5;
    const fy = at ? at.y / Math.max(1, scene.height) : 0;
    const side = fy < 0.34 ? "top" : fy > 0.66 ? "bottom" : fx < 0.5 ? "left" : "right";
    if (!this.edgeBand) {
      this.edgeBand = document.createElement("div");
      this.edgeBand.setAttribute("aria-hidden", "true");
      box.appendChild(this.edgeBand);
    }
    const band = side === "top" || side === "bottom" ? "left:0;right:0;height:22%" : "top:0;bottom:0;width:18%";
    const toward = { top: "to bottom", bottom: "to top", left: "to right", right: "to left" }[side];
    this.edgeBand.style.cssText = `position:absolute;${side}:0;${band};pointer-events:none;opacity:0;background:linear-gradient(${toward}, ${colour}, transparent)`;
    this.edgeBand.animate?.([{ opacity: 0.45 }, { opacity: 0 }], { duration: (this.calm() ? 400 : 320) * this.pace, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" });
  }

  /** A player as a point in the scene: under their plate on the screen, on the ground or as near it as the view allows. */
  private seatPoint3d(seat: SeatId): (() => THREE.Vector3) | null {
    if (!this.anchor(seat)) return null;
    const point = new THREE.Vector3();
    return () => {
      const at = this.anchor(seat);
      const found = at ? (this.airPoint(at.x, at.y, 0.02) ?? this.facingPoint(at.x, at.y, 30)) : null;
      if (found) point.copy(found);
      return point;
    };
  }

  /**
   * The burn of a held card (burnHeld). Effects rework: one of these lives hidden under the ground from the start
   * (warmBurn), so its program is compiled with the effects' warm-up and kept, and a resolving spell never waits on it.
   */
  private burnMaterial(map: THREE.Texture | null, colour: string): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, uK: { value: 0 }, uEdge: { value: new THREE.Color(colour) }, uSeed: { value: Math.random() * 50 }, uOpacity: { value: 1 } },
      vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
      fragmentShader: `
        uniform sampler2D map; uniform float uK; uniform vec3 uEdge; uniform float uSeed; uniform float uOpacity;
        varying vec2 vUv;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
        float fbm(vec2 p) { return n(p) * 0.5 + n(p * 2.1 + 3.7) * 0.3 + n(p * 4.3 + 9.1) * 0.2; }
        void main() {
          vec4 c = texture2D(map, vUv);
          float pattern = fbm(vUv * vec2(5.0, 7.0) + uSeed);
          float line = uK * 1.2 - 0.1;
          if (pattern < line) discard;
          float edge = 1.0 - smoothstep(0.0, 0.2, pattern - line);
          float glow = smoothstep(0.35, 1.0, edge);
          vec3 colour = c.rgb * (1.0 - 0.94 * smoothstep(0.0, 0.4, edge)) + uEdge * (glow * glow * 2.6 + pow(edge, 8.0) * 4.0);
          gl_FragColor = vec4(colour, c.a * uOpacity);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
  }

  /**
   * A card fading in or out is drawn by another program than a solid one (the renderer builds one for see-through
   * faces). One such card lives hidden under the ground from the start, so that program is made with the warm-up and
   * the first card to arrive in a game does not stall the frame it arrives in.
   */
  private warmFade(): void {
    const card = new Lying("warm-fade", this.slab, this.plane, this.light, this.outline, this.cardFace(), this.edge);
    card.face.transparent = true;
    card.face.opacity = 0.5;
    card.group.position.set(this.view.x0, -0.4, this.view.z0);
    card.group.scale.setScalar(0.01);
    card.group.traverse((node) => (node.frustumCulled = false));
    card.group.visible = false;
    this.scene.add(card.group);
  }

  private warmBurn(): void {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), this.burnMaterial(null, "#ffffff"));
    mesh.position.set(0, -0.4, 0);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.scene.add(mesh);
  }

  /** A spell that is done burns away where it is held, in its own colour. */
  private burnHeld(up: Held, colour: string): void {
    if (this.calm() || up.burn) return;
    const map = up.front.material.map;
    if (!map) return;
    const material = this.burnMaterial(map, colour);
    up.burn = material;
    const mesh = new THREE.Mesh(up.front.geometry, material);
    mesh.renderOrder = 1;
    up.group.add(mesh);
    up.front.visible = false;
    up.toOpacity = 1;
    up.opacity = 1;
    const at = this.facingPoint(up.x, up.y, up.w);
    if (at) this.fx.flashAt(at.x, at.y, at.z, colour, 0.45);
    this.fx.tween(380 * this.pace, (k) => {
      material.uniforms.uK.value = k;
      this.dirty = true;
    }, () => {
      up.group.remove(mesh);
      up.opacity = 0;
      up.toOpacity = 0;
    });
  }

  /** Where an arrow starts or ends, in screen pixels: a card wherever it is drawn, a player at their edge of the field. */
  private anchor(id: string): { x: number; y: number } | null {
    const scene = this.now;
    if (!scene) return null;
    const up = this.held.get(id);
    if (up) return { x: up.x, y: up.y };
    const card = this.lying.get(id);
    if (card) return this.screen(this.scratch.set(card.pos.x, card.pos.y + card.lift, card.pos.z));
    const seats = scene.state.seats;
    const direct = seats.findIndex((seat) => seat.id === id);
    const owner = direct >= 0 ? direct : seats.findIndex((seat) => seat.id === this.index.get(id)?.seat);
    if (owner < 0) return null;
    // A card on another table, or a player: the arrow goes to that player's plate, when there is one on screen.
    const plate = this.seatPoint(seats[owner].id);
    if (plate) return plate;
    const left = scene.inset.left;
    const room = scene.width - scene.inset.left - scene.inset.right;
    // The player whose table this is sits at the near edge; everyone else is across the field, in turn order.
    if (owner === scene.seat) return { x: left + room / 2, y: scene.height - scene.inset.bottom - 6 };
    const others = seats.map((_, i) => i).filter((i) => i !== scene.seat);
    return { x: left + (room * (others.indexOf(owner) + 1)) / (others.length + 1), y: scene.inset.top + 8 };
  }

  // ---- Frames ----

  private readonly tick = (now: number): void => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.tick);
    if (document.hidden || !this.now) return;
    const elapsed = now - this.last;
    // Every tick of the display while something moves (whatever its rate: all motion goes by the time that passed);
    // with nothing moving and no effect running, the fire, the mist and the motes at about 30 a second.
    if (this.dirty) this.activeUntil = now + IDLE_AFTER_MS;
    const active = now < this.activeUntil;
    if (!drawsNow(active, elapsed)) return;
    const dt = Math.min(elapsed / 1000, 0.05) * this.timeScale;
    this.last = now;
    // With reduced motion nothing drifts or flickers, so a frame is drawn only when something changed or an effect's
    // fade is running.
    if (this.reduced && !this.dirty && !this.fx.busy() && this.reflow.holds.size === 0) return;
    const began = performance.now();
    if (elapsed < 400) {
      this.times.push(elapsed);
      if (this.times.length > 600) this.times.shift();
    }
    // Judged on frames drawn at full rate, one after another: an idle frame says nothing about what the table costs.
    const judged = active && this.wasActive && !this.reduced && elapsed < 400;
    this.wasActive = active;
    if (active && elapsed > 3 && elapsed < this.refreshMs) this.refreshMs = elapsed;
    /** Set by anything still on its way this frame: the loop then stays at full rate. */
    let moving = false;
    this.framesLeft = 2;
    this.bank.warmNext(this.renderer);
    this.fx.idle = !active;
    this.dirty = false;
    const still = this.reduced;
    const calm = this.calm();
    const t = still ? 0 : now / 1000;
    const { view, camera } = this;
    const [fx, fz] = this.firePlace;
    const s = this.settings;

    // The effects first: they move cards, lamps and the camera's knock for this frame.
    this.plateMap[0] = (this.width * this.renderDpr) / Math.max(1, this.lit.uSize.value.x);
    this.plateMap[1] = (this.height * this.renderDpr) / Math.max(1, this.lit.uSize.value.y);
    this.plateMap[2] = -this.lit.uOrigin.value.x / Math.max(1, this.lit.uSize.value.x);
    this.plateMap[3] = -this.lit.uOrigin.value.y / Math.max(1, this.lit.uSize.value.y);
    this.fx.update(dt, this.allLying(), this.plateMap);

    const flicker = 0.85 + 0.1 * Math.sin(t * 9.1) + 0.07 * Math.sin(t * 23.7);
    this.fire.intensity = 0.16 * flicker * (1 + this.fx.fireBoost * 3);
    this.mists.forEach((mist, i) => {
      mist.position.x = ((((-1 + i * 0.26 + t * (0.012 + (i % 3) * 0.004) + 1.3) % 2.6) + 2.6) % 2.6) - 1.3;
    });
    const spots = this.embers.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < spots.count; i += 1) {
      const life = (t * (0.1 + (i % 5) * 0.02) + i * 0.137) % 1;
      spots.setXYZ(i, fx + Math.sin(t * 0.8 + i) * 0.012 + life * 0.07 * Math.sin(i * 1.9), 0.03 + life * 0.2, fz + life * 0.05 * Math.cos(i * 2.3));
    }
    spots.needsUpdate = true;
    // The lamp: an effect's flash, or the light of the spell waiting on top of the stack, under it, in its colour.
    const top = this.now.state.stack[0];
    const topHeld = top ? this.held.get(top.id) : undefined;
    this.holdNow += ((topHeld ? 0.22 * s.stack.intensity : 0) - this.holdNow) * toward(dt, 0.12);
    const holding = topHeld && this.holdNow > this.fx.flashPower ? this.airPoint(topHeld.x, topHeld.y, 0.04) : null;
    if (holding && top) {
      this.flash.position.copy(holding);
      this.flash.color.set(manaLight(top.manaCost));
    } else {
      this.flash.position.copy(this.fx.flashPos);
      this.flash.color.copy(this.fx.flashColour);
    }
    const lamp = Math.max(this.fx.flashPower, this.holdNow) * (calm ? 0.4 : 1);
    (this.shade.uFlash.value as THREE.Vector3).copy(this.flash.position);
    (this.shade.uFlashColor.value as THREE.Color).copy(this.flash.color);
    this.shade.uFlashPower.value = lamp * 2.2;
    // The lamp that lights the cards hangs higher than the one the ground sees, so it washes over a few cards rather
    // than burning out the nearest one. A third of the lab's strength: the table's soaked cards take light more strongly
    // than the lab's, and the lab's number washed the landed card pink.
    // Effects rework: a reworked spell's lamp is local, it colours the cards near it and never washes the struck one out.
    const local = this.fx.flashLocal && !holding;
    this.flash.position.y += local ? 0.035 : 0.05;
    this.flash.intensity = lamp * 0.035 * RELIGHT * (local ? 0.14 : 1);
    this.shade.uTime.value = t;
    this.shade.uFirePower.value = flicker * 0.9 * (1 + this.fx.fireBoost * 2.2);
    this.lit.uSoak.value = this.soaking ? this.cardLook.light : 0;
    this.lit.uClamp.value.x = shadowFloor(this.cardLook.shadow);
    this.lit.uBright.value = this.cardLook.brightness;
    this.lit.uAmbient.value = this.cardLook.ambient;
    if (this.floorShade) this.floorShade.opacity = FLOOR_SHADOW * Math.min(1.25, this.cardLook.shadow);
    // The board dims a little under a spell on the stack, and for the beat before a board wipe.
    this.dimNow += (Math.min(top ? 1 - 0.32 * s.stack.intensity : 1, 1 - (this.now.ui.boardDim ?? 0)) - this.dimNow) * (still ? 1 : toward(dt, 0.1));
    if (Math.abs(Math.min(top ? 1 - 0.32 * s.stack.intensity : 1, 1 - (this.now.ui.boardDim ?? 0)) - this.dimNow) > 0.003 || Math.abs((topHeld ? 0.22 * s.stack.intensity : 0) - this.holdNow) > 0.003) moving = true;
    this.shade.uDim.value = this.dimNow * this.fx.wipeDim;
    this.lit.uDim.value = this.dimNow * Math.min(1.25, this.fx.wipeDim);
    this.shade.uShimmer.value = this.fx.shimmer();
    const rip = this.shade.uRip.value as THREE.Vector4[];
    rip[0].copy(this.fx.ripples[0]);
    rip[1].copy(this.fx.ripples[1]);

    // Depth: the camera leans a little with the pointer, still aimed at the same spot of ground, and looks a touch
    // closer so the painting's edges never show. The painting's place on the screen is a window into the camera's view.
    const reach = still ? 0 : DEPTH;
    this.lean.lerp(this.leaning, still ? 1 : 1 - Math.exp(-dt * 3.7));
    this.panNow += (this.pan - this.panNow) * (still ? 1 : 1 - Math.exp(-dt * 9));
    if (this.lean.distanceToSquared(this.leaning) > 1e-6 || Math.abs(this.pan - this.panNow) > 0.05) moving = true;
    camera.position.set(view.x0 + this.lean.x * 0.03 * reach, view.height + this.lean.y * 0.012 * reach + this.fx.knockY, 0);
    camera.lookAt(this.aim);
    camera.zoom = 1 + 0.05 * Math.min(1, reach);
    const fullW = PLATE_W * this.fit.scale;
    const fullH = PLATE_H * this.fit.scale;
    const left = this.fit.x + this.panNow;
    camera.setViewOffset(fullW, fullH, -left, -this.fit.y, this.width, this.height);
    camera.updateMatrixWorld();
    (this.shade.uEye.value as THREE.Vector3).copy(camera.position);
    this.lit.uOrigin.value.set(left * this.renderDpr, (this.height - this.fit.y - fullH) * this.renderDpr);
    this.lit.uSize.value.set(fullW * this.renderDpr, fullH * this.renderDpr);

    // Card moves (to the stack, onto the field, between places) settle at this rate: slow enough to follow by eye.
    // What chases its goal frame by frame (the hand under the pointer, a carried card's turn) closes in at this rate;
    // a card that changes place takes `moveS`, eased in and out (stepLying, stepHeld).
    const ease = still ? 1 : 1 - Math.exp(-dt * CARD_EASE);
    const quick = still ? 1 : 1 - Math.exp(-dt * 16);
    const moveS = MOVE_S * this.pace;
    const raised = this.raised;
    const { accent, hot } = this.look;
    const mayDraw = (): boolean => (this.framesLeft > 0 ? ((this.framesLeft -= 1), true) : false);
    // Under the pointer: the card lifts, and leans where it is pressed (the corner under the pointer goes down).
    const hoverK = still ? 1 : toward(dt, s.hover.ms / 1000);
    const hovered = raised ? this.lying.get(raised) : undefined;
    let hoverX = 0;
    let hoverZ = 0;
    if (hovered && !hovered.own && s.hover.variant === "lift-tilt" && !calm && Math.abs(this.pointerNdc.x) <= 1) {
      this.raycaster.setFromCamera(this.pointerNdc, camera);
      const hit = this.raycaster.intersectObject(hovered.mesh, false)[0];
      if (hit) {
        this.hoverAt.copy(hit.point);
        hoverX = Math.max(-1, Math.min(1, (this.hoverAt.z - hovered.pos.z) / (CARD_H / 2))) * 0.2 * s.hover.intensity;
        hoverZ = -Math.max(-1, Math.min(1, (this.hoverAt.x - hovered.pos.x) / (CARD_H / 2))) * 0.2 * s.hover.intensity;
      }
    }
    // A mark is drawn pixel for pixel: its corner is put on a whole device pixel.
    const snap = (value: number) => Math.round(value * this.renderDpr) / this.renderDpr;
    const place = (mark: Mark, left: number, top: number, opacity: number, punch = 1): void => {
      if (!mark.mesh) return;
      mark.mesh.position.set(snap(left) + mark.w / 2, this.height - snap(top) - mark.h / 2, 0);
      mark.mesh.scale.set(mark.w * punch, mark.h * punch, 1);
      mark.mesh.material.opacity = opacity;
    };
    const stepLying = (card: Lying): void => {
      if (card.waitUntil > 0) {
        // Waiting on its pile for its own death on the field to finish; then it arrives.
        if (this.fx.time < card.waitUntil) card.opacity = 0;
        else {
          card.waitUntil = 0;
          if (card.arriveTo) this.events.onArrive?.(card.label, card.arriveTo);
        }
      }
      if (card.own) card.moveT = -1;
      else {
        // A new place, size or turn starts a move from where the card is: a fixed time, eased in and out. One that
        // begins while another is under way carries on from its speed and only slows in.
        if (card.moveT < 0 || !card.moveTo.equals(card.to) || card.moveScaleTo !== card.toScale || (!card.ownTurn && card.moveTurnTo !== card.toTurn)) {
          card.moveGlide = card.moveT >= 0 && card.moveT < 1;
          card.moveFrom.copy(card.pos);
          card.moveScaleFrom = card.scale;
          card.moveTurnFrom = card.turn;
          card.moveTo.copy(card.to);
          card.moveScaleTo = card.toScale;
          card.moveTurnTo = card.toTurn;
          card.moveT = 0;
        }
        if (card.moveT < 1) card.moveT = still ? 1 : Math.min(1, card.moveT + dt / moveS);
        const moved = card.moveT >= 1 ? 1 : card.moveGlide ? outCubic(card.moveT) : inOutCubic(card.moveT);
        card.pos.lerpVectors(card.moveFrom, card.to, moved);
        card.scale = lerp(card.moveScaleFrom, card.toScale, moved);
        if (!card.ownTurn) {
          card.turn = lerp(card.moveTurnFrom, card.toTurn, moved);
          const isHot = card === hovered;
          card.tiltX += ((isHot ? hoverX : 0) - card.tiltX) * hoverK;
          card.tiltZ += ((isHot ? hoverZ : 0) - card.tiltZ) * hoverK;
        }
        if (card.waitUntil === 0) card.opacity += (card.toOpacity - card.opacity) * quick;
      }
      card.glow += (card.toGlow - card.glow) * quick;
      card.dim += (card.toDim - card.dim) * quick;
      const lift = card.id === raised && !card.dying && !card.own ? 0.011 * s.hover.intensity * (calm ? 0.5 : 1) : 0;
      card.lift += (lift - card.lift) * hoverK;
      if (card.own || (card.moveT >= 0 && card.moveT < 1) || card.waitUntil > 0 || card.shake || card.tabPunch > 0 || Math.abs(card.toOpacity - card.opacity) > 0.004 || Math.abs(card.toGlow - card.glow) > 0.004 || Math.abs(card.toDim - card.dim) > 0.004 || Math.abs(lift - card.lift) > 0.00002 || Math.abs(card.toSick - card.sick) > 0.004 || card.hit.amount > 0 || Math.abs((card === hovered ? hoverX : 0) - card.tiltX) > 0.0005 || Math.abs((card === hovered ? hoverZ : 0) - card.tiltZ) > 0.0005) moving = true;
      let sx = 0;
      let sz = 0;
      if (card.shake) {
        card.shake.t += dt / 0.22;
        if (card.shake.t >= 1) card.shake = null;
        else {
          const k = kick(card.shake.t) * card.shake.amp * 1.8;
          sx = card.shake.dx * k;
          sz = card.shake.dz * k;
        }
      }
      // `kick`: a reworked spell's recoil (fx/rework.ts), added to the height and tilt.
      card.group.position.set(card.pos.x + sx + card.lunge.x, card.pos.y + card.lift + card.extraY + card.kick.y + card.lunge.y, card.pos.z + sz + card.lunge.z);
      this.baseQ.setFromEuler(this.euler.set(-Math.PI / 2, 0, card.turn, "XYZ"));
      if (card.tiltX !== 0 || card.tiltZ !== 0 || card.kick.x !== 0 || card.kick.z !== 0) {
        this.tiltQ.setFromEuler(this.euler.set(card.tiltX + card.kick.x, 0, card.tiltZ + card.kick.z, "XZY"));
        card.group.quaternion.multiplyQuaternions(this.tiltQ, this.baseQ);
      } else card.group.quaternion.copy(this.baseQ);
      const size = card.scale * (1 + card.punch);
      card.group.scale.set(size, size, 1);
      // A card shown for the first time is kept out of sight a moment for its picture (textures.artHeld).
      const unseen = !!card.artWait && !card.dying && artHeld(card, card.face, began, mayDraw);
      if (card.artWait) moving = true;
      card.group.visible = card.opacity > 0.01 && !unseen;
      card.mesh.castShadow = !card.air && card.opacity > 0.5 && (!card.leaving || card.mesh.castShadow);
      const see = card.opacity < 0.995;
      if (card.face.transparent !== see) {
        card.face.transparent = see;
        card.face.needsUpdate = true;
      }
      card.face.opacity = card.opacity;
      card.face.color.setScalar(card.dim);
      card.sick += (card.toSick - card.sick) * quick;
      (card.face.userData.sick as { value: number }).value = card.sick;
      if (card.hit.amount > 0 || (card.face.userData.hitAmount as { value: number }).value > 0) {
        (card.face.userData.hitColour as { value: THREE.Color }).value.copy(card.hit.colour);
        (card.face.userData.hitAmount as { value: number }).value = card.hit.amount;
      }
      // An attacker's edge is a one-pixel line of the world's heat. What can be used has a quiet line of its light,
      // so a board full of playable cards stays calm; what is chosen has the full line and a soft light around it.
      const lit = card.glow > 0.02 && !card.leaving;
      const chosen = card.glow > 0.75;
      const edge = (lit || card.hot) && !card.leaving;
      card.rim.visible = edge;
      card.halo.visible = lit;
      if (edge) {
        card.rim.material.color.set(card.hot ? hot : accent);
        card.rim.material.opacity = card.opacity * (card.hot || chosen ? 1 : 0.7);
      }
      if (lit) {
        card.halo.material.color.set(card.hot ? hot : accent);
        card.halo.material.opacity = card.opacity * (chosen ? (card.hot ? 0.5 : 0.85) : 0.3 * Math.min(1, card.glow * 2));
      }
      if (card.tabPunch > 0) card.tabPunch = Math.max(0, card.tabPunch - dt / 0.26);
      const tab = card.tab.mesh;
      const hang = card.hang.mesh;
      if (tab || hang) {
        // A card that is leaving keeps its marks until its death begins (a blow on its way still changes the number).
        const show = card.group.visible && !card.marksOff && (!card.dying || card.leaving) && !card.air;
        if (tab) tab.visible = show;
        if (hang) hang.visible = show;
        if (show) {
          // The marks hang from the card's lower edge as it lies on the screen, upright whichever way the card is
          // turned: the figure from its right corner, the counters from its left.
          const deep = ((card.tapped ? CARD_W : CARD_H) * card.scale) / 2;
          const wide = ((card.tapped ? CARD_H : CARD_W) * card.scale) / 2;
          const y = card.pos.y + card.lift + CARD_T;
          // Its marks go with it when it lunges.
          const right = this.screen(this.scratch.set(card.pos.x + card.lunge.x + wide, y, card.pos.z + card.lunge.z + deep));
          const tuck = Math.round((card.tab.h - card.tab.pad) * 0.2);
          // A hit punches the figure up for a moment.
          const punch = card.tabPunch > 0 ? 1 + 0.7 * (1 - outBack(1 - card.tabPunch, 2.5)) : 1;
          place(card.tab, right.x - card.tab.w + card.tab.pad, right.y - tuck, card.opacity, punch);
          if (hang) {
            const left = this.screen(this.scratch.set(card.pos.x + card.lunge.x - wide, y, card.pos.z + card.lunge.z + deep));
            const under = right.y - tuck + card.tab.h - card.tab.pad + 1;
            place(card.hang, left.x - card.hang.pad, card.drop ? under : left.y - Math.round((card.hang.h - card.hang.pad) * 0.2), card.opacity);
          }
        }
      }
    };
    // A card carried out of the hand: over the field it is a card on the ground, lifted, trailing the pointer and
    // leaning with its speed (the drag of a moved battlefield card in the effects lab); over the hand it is the
    // hand's own card, under the pointer.
    const carried = this.carried;
    if (carried) {
      const over = carried.py < this.height - handHeight(this.width, this.height) - 30;
      if (over && !carried.card) carried.card = this.carriedCard(carried.id);
      if (!over && carried.card) {
        this.backToHand(carried.card, carried.id);
        carried.card = null;
      }
      const card = carried.card;
      if (card) {
        const height = 0.03;
        const aim = this.airPoint(carried.px, carried.py, height);
        if (aim) {
          const k = calm ? 1 : toward(dt, 0.09);
          const nx = card.pos.x + (aim.x - card.pos.x) * k;
          const nz = card.pos.z + (aim.z - card.pos.z) * k;
          if (dt > 0) {
            const f = toward(dt, 0.05);
            carried.vx += ((nx - card.pos.x) / dt - carried.vx) * f;
            carried.vz += ((nz - card.pos.z) / dt - carried.vz) * f;
          }
          card.pos.x = nx;
          card.pos.z = nz;
          card.pos.y += (height - card.pos.y) * (calm ? 1 : toward(dt, 0.06));
          const tilt = calm ? 0 : 1.5;
          // From facing the camera (as it left the hand) down to lying flat, then the lean of its speed.
          const lie = Math.max(-0.6, Math.min(0.6, -carried.vz * tilt));
          card.tiltX += (lie - card.tiltX) * (calm ? 1 : toward(dt, 0.08));
          card.tiltZ = Math.max(-0.6, Math.min(0.6, carried.vx * tilt));
        }
        card.turn += (0 - card.turn) * ease;
        stepLying(card);
      }
      this.dirty = true;
    }
    // The held slots' exits are over (lib/play/reflow.ts): lay the field out again, the one reflow.
    if (this.reflow.holds.size > 0 && this.now && holdsDone(this.reflow.holds, performance.now() / 1000, this.exitOf, this.calm(), this.pace)) this.setScene(this.now);
    for (const card of this.dropped.values()) stepLying(card);
    for (const card of this.lying.values()) stepLying(card);
    for (let i = this.leavingLying.length - 1; i >= 0; i -= 1) {
      const card = this.leavingLying[i];
      stepLying(card);
      if (card.leaving ? card.gone : card.opacity <= 0.02 || still) {
        this.leavingLying.splice(i, 1);
        this.exitStarted.delete(card.id);
        this.scene.remove(card.group);
        if (card.tab.mesh) this.over.remove(card.tab.mesh);
        if (card.hang.mesh) this.over.remove(card.hang.mesh);
        card.dispose();
      }
    }
    for (const tag of Object.values(this.pileTags)) {
      if (!tag.mesh) continue;
      const at = this.screen(this.scratch.copy(tag.at));
      place(tag, at.x - tag.w + tag.pad, at.y - Math.round((tag.h - tag.pad) * 0.2), 1);
    }

    const stepHeld = (up: Held): void => {
      if (up.draw >= 0) {
        // Drawn: from the library to its place in the hand on an arc, turned over half way.
        up.draw = Math.min(1, up.draw + dt / Math.max(0.05, s.draw.ms / 1000));
        const k = up.draw;
        const e = inOutCubic(k);
        up.x = lerp(up.drawFrom.x, up.toX, e);
        up.y = lerp(up.drawFrom.y, up.toY, e) - 46 * s.draw.intensity * hump(k);
        up.w = lerp(up.drawFrom.w, up.toW, e);
        up.lean = lerp(0, up.toLean, e);
        const angle = s.draw.variant === "flip" ? inOutCubic(clamp01((k - 0.1) / 0.6)) * Math.PI : Math.PI;
        const shown = angle >= Math.PI / 2;
        up.front.visible = shown && !up.burn;
        up.back.visible = !shown;
        up.opacity = 1;
        up.group.scale.set(up.w * Math.max(0.02, Math.abs(Math.cos(angle))), up.w, 1);
        if (k >= 1) {
          up.draw = -1;
          up.back.visible = false;
          up.front.visible = !up.burn;
        }
      } else if (up.homing >= 0) {
        // Back to the hand on a soft arc, at the weight of any other card's move.
        up.homing = Math.min(1, up.homing + dt / (HOMING_S * this.pace));
        const e = inOutCubic(up.homing);
        up.x = lerp(up.homeFrom.x, up.toX, e);
        up.y = lerp(up.homeFrom.y, up.toY, e) - 28 * hump(up.homing);
        up.w = lerp(up.homeFrom.w, up.toW, e);
        up.lean += (up.toLean - up.lean) * ease;
        up.opacity += (up.toOpacity - up.opacity) * quick;
        up.group.scale.set(up.w, up.w, 1);
        if (up.homing >= 1) up.homing = -1;
        up.glide = -1;
      } else if (!still && up.order >= 200 && (up.glide >= 0 || (Number.isFinite(up.aimX) && Math.hypot(up.toX - up.aimX, up.toY - up.aimY) > up.toW * HELD_JUMP))) {
        // A card on the stack whose place jumped (it came from the hand): a move of a fixed time, eased in and out, to
        // wherever its place is now. The hand itself (order under 200) answers the pointer and is chased, below.
        if (up.glide < 0 || Math.hypot(up.toX - up.aimX, up.toY - up.aimY) > up.toW * HELD_JUMP) {
          up.glide = 0;
          up.glideFrom.x = up.x;
          up.glideFrom.y = up.y;
          up.glideFrom.w = up.w;
        }
        up.glide = Math.min(1, up.glide + dt / moveS);
        const e = inOutCubic(up.glide);
        up.x = lerp(up.glideFrom.x, up.toX, e);
        up.y = lerp(up.glideFrom.y, up.toY, e);
        up.w = lerp(up.glideFrom.w, up.toW, e);
        up.lean += (up.toLean - up.lean) * ease;
        up.opacity += (up.toOpacity - up.opacity) * quick;
        up.group.scale.set(up.w, up.w, 1);
        if (up.glide >= 1) up.glide = -1;
      } else {
        up.x += (up.toX - up.x) * ease;
        up.y += (up.toY - up.y) * ease;
        up.w += (up.toW - up.w) * ease;
        up.lean += (up.toLean - up.lean) * ease;
        up.opacity += (up.toOpacity - up.opacity) * quick;
        up.group.scale.set(up.w, up.w, 1);
      }
      up.aimX = up.toX;
      up.aimY = up.toY;
      up.glow += (up.toGlow - up.glow) * quick;
      up.dim += (up.toDim - up.dim) * quick;
      up.group.position.set(up.x, this.height - up.y, 0);
      up.group.rotation.z = -up.lean;
      const unseen = !!up.artWait && !up.dying && artHeld(up, up.front.material, began, mayDraw);
      if (up.artWait || up.draw >= 0 || up.homing >= 0 || up.glide >= 0 || Math.abs(up.toX - up.x) > 0.25 || Math.abs(up.toY - up.y) > 0.25 || Math.abs(up.toW - up.w) > 0.25 || Math.abs(up.toLean - up.lean) > 0.001 || Math.abs(up.toOpacity - up.opacity) > 0.004 || Math.abs(up.toGlow - up.glow) > 0.004 || Math.abs(up.toDim - up.dim) > 0.004) moving = true;
      up.group.visible = up.opacity > 0.01 && !unseen;
      up.front.material.opacity = up.opacity;
      up.front.material.color.setScalar(up.dim);
      up.back.material.opacity = up.opacity;
      const on = up.glow > 0.02 && up.draw < 0;
      up.halo.visible = on;
      up.rim.visible = on;
      if (on) {
        const chosen = up.glow > 0.75;
        up.halo.material.color.set(accent);
        up.halo.material.opacity = up.opacity * (chosen ? 0.9 : 0.35 * Math.min(1, up.glow * 2));
        up.rim.material.color.set(accent);
        up.rim.material.opacity = up.opacity * (chosen ? 1 : 0.8);
      }
    };
    // The hand's card that is being carried: under the pointer over the hand, hidden while its card is on the ground.
    for (const id of [carried?.id, ...this.dropped.keys()]) {
      const up = id ? this.held.get(id) : undefined;
      if (!up) continue;
      if (carried && id === carried.id && !carried.card) {
        up.toX = carried.px;
        up.toY = carried.py;
        up.toLean = 0;
        // Under the pointer it is chased, never sent on a move of its own.
        up.aimX = up.toX;
        up.aimY = up.toY;
        up.glide = -1;
      } else {
        up.toOpacity = 0;
        up.opacity = 0;
      }
    }
    for (const up of this.held.values()) stepHeld(up);
    for (let i = this.leavingHeld.length - 1; i >= 0; i -= 1) {
      const up = this.leavingHeld[i];
      stepHeld(up);
      if (up.burn ? up.opacity <= 0.02 && up.toOpacity === 0 : up.opacity <= 0.02 || still) {
        this.leavingHeld.splice(i, 1);
        this.over.remove(up.group);
        up.dispose();
      }
    }
    for (const arrow of this.arrows) this.bend(arrow);
    // Reduced motion draws only what changed, so there an effect's fade keeps asking (as before). Otherwise the
    // ambient motes alone do not keep the loop at full rate: they drift at the idle rate with the fire and the mist.
    if (this.fx.busy() && this.reduced) this.dirty = true;
    if (moving || this.carried || this.fx.working() || this.leavingLying.length > 0 || this.leavingHeld.length > 0 || this.reflow.holds.size > 0) this.activeUntil = now + IDLE_AFTER_MS;
    const worked = performance.now() - began;
    this.work.push(worked);
    if (this.work.length > 600) this.work.shift();

    this.renderer.clear();
    this.renderer.render(this.scene, camera);
    this.renderer.clearDepth();
    this.renderer.render(this.over, this.flatCamera);
    if (judged) this.judge(elapsed, worked);
    // With reduced motion the eases above finish in the frame they start in; a picture that arrives asks again.
  };

  /** Draws one arrow as a bowed ribbon with a head, between where its two ends are now. */
  private bend(arrow: Arrow): void {
    // An attacker standing in front of the player it attacks needs no arrow: its place says so.
    const told = this.lying.get(arrow.from)?.incoming && arrow.to === this.now?.state.seats[this.now.seat]?.id;
    const from = told ? null : this.anchor(arrow.from);
    const to = told ? null : this.anchor(arrow.to);
    const length = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
    arrow.mesh.visible = !!from && !!to && length > 6;
    if (!from || !to || !arrow.mesh.visible) return;
    const H = this.height;
    const half = this.now?.narrow ? 1.5 : 2;
    const tip = half * 6;
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - (24 + length * 0.2) };
    const spot = arrow.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const at = (k: number) => ({ x: (1 - k) * (1 - k) * from.x + 2 * (1 - k) * k * mid.x + k * k * to.x, y: (1 - k) * (1 - k) * from.y + 2 * (1 - k) * k * mid.y + k * k * to.y });
    // The ribbon stops where the head begins.
    const stop = Math.max(0.2, 1 - (tip * 1.6) / length);
    let nx = 0;
    let ny = 0;
    for (let i = 0; i <= SEGMENTS; i += 1) {
      const k = (i / SEGMENTS) * stop;
      const p = at(k);
      const q = at(Math.min(1, k + 0.01));
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      nx = -(q.y - p.y) / d;
      ny = (q.x - p.x) / d;
      spot.setXYZ(i * 2, p.x + nx * half, H - (p.y + ny * half), 0);
      spot.setXYZ(i * 2 + 1, p.x - nx * half, H - (p.y - ny * half), 0);
    }
    const base = at(stop);
    const head = (SEGMENTS + 1) * 2;
    spot.setXYZ(head, to.x, H - to.y, 0);
    spot.setXYZ(head + 1, base.x + nx * tip * 0.7, H - (base.y + ny * tip * 0.7), 0);
    spot.setXYZ(head + 2, base.x - nx * tip * 0.7, H - (base.y - ny * tip * 0.7), 0);
    spot.needsUpdate = true;
  }

  // ---- Pointer ----

  /** What is under a pixel: a card held up first, else the nearest card on the ground. */
  hit(px: number, py: number): StageHit {
    if (!this.now || this.disposed) return NO_HIT;
    const best = this.heldAt(px, py);
    if (best) return { kind: "object", id: best.id };
    // Asked on every frame the pointer moves: the lists are reused, nothing is made for the asking.
    const meshes = this.hitMeshes;
    meshes.length = 0;
    for (const card of this.lying.values()) if (card.pickable) meshes.push(card.mesh);
    this.raycaster.setFromCamera(this.hitNdc.set((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const hits = this.hitFound;
    hits.length = 0;
    this.raycaster.intersectObjects(meshes, false, hits);
    return hits.length > 0 ? { kind: "object", id: (hits[0].object.userData.view as Lying).id } : NO_HIT;
  }

  /** The topmost card held up on the screen (the hand, the stack) under a pixel. */
  private heldAt(px: number, py: number): Held | null {
    let best: Held | null = null;
    for (const up of this.held.values()) {
      if (up.id.startsWith(HAND_BACK)) continue;
      const dx = px - up.toX;
      const dy = py - up.toY;
      const cos = Math.cos(up.toLean);
      const sin = Math.sin(up.toLean);
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(lx) <= up.toW / 2 && Math.abs(ly) <= (up.toW * CARD_RATIO) / 2 && (!best || up.order > best.order)) best = up;
    }
    return best;
  }

  /**
   * The pile of the seat on view under a pixel (graveyard, exile, command zone, library), with the screen point its
   * name is written above: the middle of its far edge. Null over a card held up, which covers the ground, and over
   * an empty pile that has no frame. Asked as often as `hit`; it makes one small object when it finds a pile.
   */
  pileAt(px: number, py: number): PileAt | null {
    const now = this.now;
    if (!now || this.disposed || this.pileBoxes.length === 0 || this.heldAt(px, py)) return null;
    this.raycaster.setFromCamera(this.hitNdc.set((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const ray = this.raycaster.ray;
    if (ray.direction.y > -1e-6) return null;
    const reach = (GROUND - ray.origin.y) / ray.direction.y;
    const kind = pileUnder(this.pileBoxes, ray.origin.x + ray.direction.x * reach, ray.origin.z + ray.direction.z * reach, 0.003);
    const box = kind && this.pileBoxes.find((each) => each.kind === kind);
    const seat = now.state.seats[now.seat] ?? now.state.seats[0];
    if (!box || !seat) return null;
    const at = this.screen(this.scratch.set(box.x, GROUND + CARD_T, box.z - box.d / 2));
    return { seat: seat.id, kind: box.kind, x: Math.round(at.x), y: Math.round(at.y) };
  }

  /** A drag slides the painting sideways, where it is wider than the screen can show. */
  drag(dx: number): void {
    this.pan = Math.max(this.fit.panMin, Math.min(this.fit.panMax, this.pan + dx));
    this.dirty = true;
  }

  /** The painting has one size: its camera is the painting's own. */
  zoom(): void {}

  resetView(): void {
    this.pan = 0;
    this.dirty = true;
  }

  // ---- A card carried out of the hand ----

  /** The pointer carries a card of the hand: it is at this pixel. Over the field the card is a card on the ground. */
  carry(id: ObjectId, px: number, py: number): void {
    if (!this.carried || this.carried.id !== id) {
      if (this.carried?.card) this.retire(this.carried.card);
      this.carried = { id, px, py, card: null, vx: 0, vz: 0 };
    }
    this.carried.px = px;
    this.carried.py = py;
    this.dirty = true;
  }

  /**
   * The carried card is let go. Over the field (`drop`) it lands where it was let go, with the landing of a moved
   * battlefield card, and stays there while its spell is under way. True when it landed.
   */
  release(drop: boolean): boolean {
    const carried = this.carried;
    this.carried = null;
    this.dirty = true;
    if (!carried?.card) return false;
    const card = carried.card;
    if (!drop) {
      this.backToHand(card, carried.id);
      return false;
    }
    const ground = this.airPoint(carried.px, carried.py, DROP_Y) ?? card.pos.clone().setY(DROP_Y);
    card.to.set(ground.x, DROP_Y, ground.z);
    card.toTurn = 0;
    card.air = false;
    this.dropped.set(carried.id, card);
    this.dropHome.set(card, card.to.clone());
    this.fieldIds.add(carried.id);
    // Held where the table holds a card being cast (today: where it was let go).
    this.keepClear(card);
    this.fx.drop(card, 1, undefined, undefined, carried.id);
    return true;
  }

  /** Where a lying card is going, as a box on the screen: its four corners as they will be, projected. */
  private boxOf(card: Lying): Box {
    const half = new THREE.Vector3((CARD_W * card.toScale) / 2, 0, (CARD_H * card.toScale) / 2);
    const cos = Math.cos(card.toTurn);
    const sin = Math.sin(card.toTurn);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const x = sx * half.x;
      const z = sz * half.z;
      const at = this.screen(new THREE.Vector3(card.to.x + x * cos + z * sin, card.to.y, card.to.z - x * sin + z * cos));
      left = Math.min(left, at.x);
      right = Math.max(right, at.x);
      top = Math.min(top, at.y);
      bottom = Math.max(bottom, at.y);
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  /** Where a permanent or a dropped card lies on the screen, as a box; null when it is not on the ground. */
  rectOf(id: ObjectId): Box | null {
    const card = this.dropped.get(id) ?? this.lying.get(id);
    return card ? this.boxOf(card) : null;
  }

  /** The player's permanents not to cover, as boxes; those that can pay now weigh most. */
  private keepOff(): Obstacle[] {
    const keep = this.now?.ui.held;
    if (!keep) return [];
    const out: Obstacle[] = [];
    for (const id of keep.ids) {
      const card = this.lying.get(id);
      if (card) out.push({ ...this.boxOf(card), weight: keep.lit.has(id) ? LIT_WEIGHT : 1 });
    }
    return out;
  }

  /**
   * Where a card dropped on the field is held while its spell waits on payment, targets or choices (lib/play/castHold.ts):
   * where it was let go (today), aside on clear ground, risen above the rows, at the casting place, faint, or over the
   * hand. It eases there with the weight it always moves with. Once nothing waits it keeps its place, solid.
   */
  private keepClear(card: Lying): void {
    const scene = this.now;
    if (!scene) return;
    const held = scene.ui.held;
    const home = this.dropHome.get(card);
    if (!held || held.mode === "stay") {
      card.toOpacity = 1;
      card.toGlow = 0;
      return;
    }
    const base = scene.cardSize;
    if (held.mode === "clear") {
      this.waitOnField(card, scene, base);
      return;
    }
    if (held.mode === "ghost") {
      // Faint, with the outline of what can be used, so what lies under it shows and can be tapped through it.
      if (home) card.to.copy(home);
      card.toScale = base;
      card.toOpacity = 0.42;
      card.toGlow = 0.6;
      this.dirty = true;
      return;
    }
    card.toOpacity = 1;
    card.toGlow = 0;
    const bounds = { left: scene.inset.left + 8, top: scene.inset.top + 8, width: Math.max(1, this.width - scene.inset.left - scene.inset.right - 16), height: Math.max(1, this.height - scene.inset.top - scene.inset.bottom - 16) };
    if (held.mode === "aside") {
      const obstacles = this.keepOff();
      if (obstacles.length === 0) return;
      const box = this.boxOf(card);
      const to = clearPlace(box, obstacles, bounds, { pad: 10, lean: 1 });
      if (Math.hypot(to.x - (box.left + box.width / 2), to.y - (box.top + box.height / 2)) < 2) return;
      const ground = this.airPoint(to.x, to.y, DROP_Y);
      if (!ground) return;
      card.to.set(ground.x, DROP_Y, ground.z);
      this.dirty = true;
      return;
    }
    // Rise, the casting place, over the hand: a point on the screen, the card in the air through it at a width in pixels.
    const ground = home ?? card.to;
    const dropAt = this.screen(ground.clone());
    const keepTo = card.to.clone();
    const keepScale = card.toScale;
    card.to.copy(ground);
    card.toScale = base;
    const groundBox = this.boxOf(card);
    card.to.copy(keepTo);
    card.toScale = keepScale;
    const rows = this.keepOff();
    const ratio = groundBox.height / Math.max(1, groundBox.width);
    if (held.mode === "rise") {
      // Up off the rows, a little smaller than it lay, over the ground between the player's rows and the far side.
      const w = groundBox.width * held.size;
      const h = w * ratio;
      const top = rows.length ? Math.min(...rows.map((one) => one.top)) : dropAt.y;
      const want = { x: dropAt.x, y: Math.max(bounds.top + h / 2, Math.min(dropAt.y, top - h / 2 - 22)) };
      const at = clearPlace({ left: want.x - w / 2, top: want.y - h / 2, width: w, height: h }, rows, bounds, { pad: 10, lean: 1 });
      this.holdHere(card, at.x, at.y, w, 0.07);
    } else if (held.mode === "spot" && held.fixed) {
      this.holdHere(card, held.fixed.x, held.fixed.y, held.fixed.w * held.size, 0.05);
    } else if (held.mode === "hand" && held.fixed) {
      // Just above the hand, under the player's rows: as large as the room between them lets it be.
      const below = rows.length ? Math.max(...rows.map((one) => one.top + one.height)) : 0;
      const bottom = held.fixed.y + (held.fixed.w * ratio) / 2;
      const room = Math.max(60, bottom - below - 14);
      const h = Math.min(held.fixed.w * ratio * held.size, room);
      this.holdHere(card, held.fixed.x, bottom - h / 2, h / ratio, 0.11);
    } else return;
    this.dirty = true;
  }

  /** Puts a card in the air at a height, through a screen point, at a width in pixels (lying flat, as on the ground). */
  private holdHere(card: Lying, x: number, y: number, width: number, height: number): void {
    const at = this.airPoint(x, y, height);
    if (!at) return;
    const base = this.now?.cardSize ?? 1;
    card.to.copy(at);
    card.toScale = base;
    const drawn = this.boxOf(card).width;
    card.toScale = base * (width / Math.max(1, drawn));
  }

  /**
   * castHold "clear": the card waits on the field, a little raised with a faint light under it. Off the player's
   * permanents: where it was let go when that is clear, else clear ground close by, else faint where it was let go.
   */
  private waitOnField(card: Lying, scene: PaintedScene, base: number): void {
    const home = this.dropHome.get(card) ?? card.to.clone().setY(DROP_Y);
    const keepTo = card.to.clone();
    const keepScale = card.toScale;
    card.to.copy(home).setY(DROP_Y);
    card.toScale = base;
    const homeBox = this.boxOf(card);
    card.to.copy(keepTo);
    card.toScale = keepScale;
    const bounds = this.groundBox(scene);
    const last = this.waitAt.get(card);
    const rowsNow = this.keepOff();
    const rowsTop = rowsNow.length ? Math.min(...rowsNow.map((one) => one.top)) : null;
    const decided = clearHold(homeBox, last ? boxAt(last.x, last.y, homeBox.width, homeBox.height) : null, rowsNow, bounds, undefined, rowsTop);
    this.waitAt.set(card, { x: decided.x, y: decided.y });
    const ground = this.airPoint(decided.x, decided.y, WAIT_Y);
    if (!ground) return;
    card.to.copy(ground);
    card.toScale = base;
    card.toTurn = 0;
    card.air = false;
    // Faint (sources under it stay in sight, and they are tapped through it), or solid with a faint light under it.
    card.toOpacity = decided.kind === "ghost" ? 0.42 : 1;
    card.toGlow = decided.kind === "ghost" ? 0.6 : 0.28;
    this.dirty = true;
  }

  /** The top of the player's hand as drawn (its cards, not the band kept for it), leaving out one card (the one being cast). */
  private handTop(scene: PaintedScene, except: ObjectId | null = null): number {
    const ids = scene.state.seats.find((one) => one.id === scene.you)?.hand?.map((card) => card.id).filter((one) => one !== except && !this.dropped.has(one)) ?? [];
    const tops = ids.map((one) => this.held.get(one)).filter((up): up is Held => !!up).map((up) => up.toY - up.toW * 0.7);
    return tops.length ? Math.min(...tops) : this.height - scene.inset.bottom;
  }

  /** How low a waiting card may sit: above the hand as drawn, and on a phone above the prompt across the bottom. */
  private floorOf(scene: PaintedScene, except: ObjectId | null = null): number {
    return Math.min(this.handTop(scene, except), scene.ui.held?.floor ?? Infinity);
  }

  /** The ground a waiting card may use: inside the bands at the edges, and above the hand as drawn. */
  private groundBox(scene: PaintedScene): Box {
    // Never below the player's lowest row (the lands): the waiting card stays on the field between the player's rows
    // and the far side, or beside the rows; with no room there it turns faint where it was let go.
    const rows = this.keepOff();
    const rowsBottom = rows.length ? Math.max(...rows.map((one) => one.top + one.height)) + 4 : Infinity;
    const bottom = Math.max(scene.inset.top + 60, Math.min(this.floorOf(scene) - 8, rowsBottom));
    return { left: scene.inset.left + 8, top: scene.inset.top + 8, width: Math.max(1, this.width - scene.inset.left - scene.inset.right - 16), height: Math.max(1, bottom - scene.inset.top - 8) };
  }

  /** A spell that waited on the field burns away there (a resolved instant or sorcery, a countered spell). */
  private burnLying(card: Lying, colour: string): void {
    const map = this.calm() ? null : card.face.map;
    if (!map) {
      this.retire(card);
      return;
    }
    const material = this.burnMaterial(map, colour);
    const mesh = new THREE.Mesh(this.plane, material);
    mesh.scale.set(CARD_W, CARD_H, 1);
    mesh.position.z = CARD_T + 0.0003;
    mesh.renderOrder = 1;
    card.group.add(mesh);
    card.mesh.visible = false;
    card.halo.visible = false;
    card.rim.visible = false;
    card.pickable = false;
    card.dying = true;
    card.toGlow = 0;
    card.glow = 0;
    this.leavingLying.push(card);
    this.fx.flashAt(card.pos.x, card.pos.y, card.pos.z, colour, 0.5);
    this.fx.tween(420 * this.pace, (k) => {
      material.uniforms.uK.value = k;
      this.dirty = true;
    }, () => {
      card.group.remove(mesh);
      material.dispose();
      card.toOpacity = 0;
      card.opacity = 0;
    });
  }

  /**
   * A card cast with a click (lifted, then Cast): it comes down onto the field in front of the player's rows, nearest
   * the hand, from where it was held up, and waits there as a dropped card does. True when it was placed.
   */
  placeOnField(id: ObjectId): boolean {
    const scene = this.now;
    if (!scene || this.dropped.has(id)) return false;
    const card = this.carriedCard(id);
    if (!card) return false;
    const rows = this.keepOff();
    // Just above the player's rows, toward the far side (never below the lands, toward the hand).
    const floor = this.floorOf(scene, id);
    const h = rows.length ? Math.max(...rows.map((one) => Math.min(one.height, one.width * 1.5))) : 100;
    const above = rows.length ? Math.min(...rows.map((one) => one.top)) - 14 - h / 2 : (scene.inset.top + floor) / 2;
    const y = Math.max(scene.inset.top + h / 2 + 8, Math.min(above, floor - h / 2 - 10));
    const ground = this.airPoint(this.width / 2, y, DROP_Y) ?? card.pos.clone().setY(DROP_Y);
    card.to.set(ground.x, DROP_Y, ground.z);
    card.toTurn = 0;
    card.air = false;
    this.dropped.set(id, card);
    this.dropHome.set(card, card.to.clone());
    this.fieldIds.add(id);
    this.dirty = true;
    this.keepClear(card);
    this.fx.drop(card, 1, undefined, undefined, id);
    return true;
  }

  /** The object is a card the player cast onto the field (waiting there, or resolved there). */
  onField(id: ObjectId): boolean {
    return this.dropped.has(id) || this.fieldIds.has(id);
  }

  /** The cast of a dropped card was given up: it goes back to the hand from where it lies. */
  letGo(id: ObjectId): void {
    const card = this.dropped.get(id);
    if (!card) return;
    this.dropped.delete(id);
    this.backToHand(card, id);
  }

  /** The card leaves the ground; the hand's own card appears where it was and slides home. */
  private backToHand(card: Lying, id: ObjectId): void {
    const up = this.held.get(id);
    if (up) {
      const at = this.screen(card.pos.clone());
      const box = this.boxOf(card);
      up.x = at.x;
      up.y = at.y;
      up.w = box.width > 0 ? box.width : up.w;
      up.opacity = 1;
      up.homeFrom.x = up.x;
      up.homeFrom.y = up.y;
      up.homeFrom.w = up.w;
      up.homing = this.calm() ? -1 : 0;
    }
    this.retire(card);
    this.dirty = true;
  }

  /** A card this stage made for a carry, taken away. */
  private retire(card: Lying): void {
    card.dying = true;
    card.own = false;
    card.pickable = false;
    card.toOpacity = 0;
    card.opacity = 0;
    this.leavingLying.push(card);
  }

  /** The card on the ground for a carried card of the hand, starting where the hand's card is. */
  private carriedCard(id: ObjectId): Lying | null {
    const now = this.now;
    // From the hand, or the command zone (a commander cast with a click), or the player's own spell on the stack (put
    // back on the field after the view went to another table and came back).
    const onStack = now?.state.stack.find((card) => card.id === id && card.kind === "spell" && card.controller === now.you);
    const seat = onStack ? now?.state.seats.find((one) => one.id === onStack.controller) : now?.state.seats.find((one) => one.hand?.some((card) => card.id === id) || one.command.some((card) => card.id === id));
    const object = onStack ?? seat?.hand?.find((card) => card.id === id) ?? seat?.command.find((card) => card.id === id);
    if (!now || !seat || !object) return null;
    const card = new Lying(id, this.slab, this.plane, this.light, this.outline, this.cardFace(), this.edge);
    this.scene.add(card.group);
    const scale = now.cardSize;
    card.scale = scale;
    card.toScale = scale;
    card.label = object.name || "card";
    dressFace(this.bank, card, card.face, { face: object, sleeve: seat.sleeve, px: CARD_W * scale * this.perUnit }, this.dpr, () => (this.dirty = true));
    const up = this.held.get(id);
    const start = up ? this.facingPoint(up.x, up.y, up.w) : null;
    if (start) {
      card.pos.copy(start);
      card.tiltX = this.facing;
    } else if (this.carried) {
      const at = this.airPoint(this.carried.px, this.carried.py, 0.03);
      if (at) card.pos.copy(at);
    }
    card.own = true;
    card.air = true;
    card.opacity = 1;
    card.toOpacity = 1;
    return card;
  }

  /** Where an object is drawn, in pixels. For tools that drive the table from outside (tests, a screen reader's helper). */
  screenOf(id: string): { x: number; y: number; left: { x: number; y: number } } | null {
    // A card dropped on the field while its spell is cast is drawn there, not at the stack's place (which is empty).
    const down = this.dropped.get(id);
    const up = down ? undefined : this.held.get(id);
    // `left` is a point just inside the card's left edge: in a fanned hand that strip is the part never covered.
    if (up) return { x: up.toX, y: up.toY, left: { x: up.toX - 0.38 * up.toW * Math.cos(up.toLean), y: up.toY - 0.38 * up.toW * Math.sin(up.toLean) } };
    const card = down ?? this.lying.get(id);
    if (!card) return null;
    const side = card.tapped ? CARD_H : CARD_W;
    return { ...this.screen(card.to.clone()), left: this.screen(card.to.clone().add(new THREE.Vector3(-0.38 * side * card.toScale, 0, 0))) };
  }

  /**
   * One more full-rate frame for the quality's window (lib/play/quality.ts). When a window is full it is judged: frames
   * that stay slow step the canvas down (fewer pixels, then a smaller shadow map), frames that have recovered step it
   * back up, with the hysteresis written there. Materials, light and motion are the same at every level.
   */
  private judge(frameMs: number, workMs: number): void {
    const w = this.window;
    w.frames += 1;
    w.frameMs += frameMs;
    w.workMs += workMs;
    if (w.frames < QUALITY_WINDOW) return;
    const next = stepQuality(this.quality, { frameMs: w.frameMs / w.frames, workMs: w.workMs / w.frames, refreshMs: this.refreshMs });
    w.frames = 0;
    w.frameMs = 0;
    w.workMs = 0;
    const changed = next.level !== this.quality.level;
    this.quality = next;
    if (changed) this.applyQuality();
  }

  private applyQuality(): void {
    const level = this.quality.level;
    const ratio = pixelRatioAt(level, this.dpr);
    if (ratio !== this.renderDpr) {
      this.renderDpr = ratio;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(this.width, this.height, false);
    }
    const sky = this.sky;
    const side = shadowSizeAt(level, this.shadowFull);
    if (sky && sky.shadow.mapSize.x !== side) {
      sky.shadow.mapSize.set(side, side);
      // The map is made again at its new size on the next frame.
      sky.shadow.map?.dispose();
      sky.shadow.map = null;
    }
    this.dirty = true;
  }

  /** The quality level now and what it draws at, for measuring. `force` sets a level, for a browser test to look at one. */
  qualityNow(force?: 0 | 1 | 2): { level: number; pixelRatio: number; shadow: number; refreshMs: number } {
    if (force !== undefined && force !== this.quality.level) {
      this.quality = { ...initialQuality, level: force };
      this.applyQuality();
    }
    return { level: this.quality.level, pixelRatio: this.renderDpr, shadow: this.sky?.shadow.mapSize.x ?? 0, refreshMs: this.refreshMs };
  }

  /** How much is drawn, for measuring. */
  counts(): { cards: number; frameMs: number; worstMs: number; workMs: number; worstWorkMs: number; particles: number; over20: number; dusts: number; dustsHeld: number } {
    const sum = this.times.reduce((total, ms) => total + ms, 0);
    const work = this.work.reduce((total, ms) => total + ms, 0);
    return {
      cards: this.lying.size + this.held.size,
      frameMs: this.times.length ? sum / this.times.length : 0,
      worstMs: this.times.length ? Math.max(...this.times) : 0,
      workMs: this.work.length ? work / this.work.length : 0,
      worstWorkMs: this.work.length ? Math.max(...this.work) : 0,
      particles: this.fx.particles.alive(),
      over20: this.times.filter((ms) => ms > 20).length,
      dusts: this.fx.dusts,
      dustsHeld: this.fx.dustsHeld,
    };
  }

  /** Starts the frame-time measure afresh. */
  resetCounts(): void {
    this.times.length = 0;
    this.work.length = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.edgeBand?.remove();
    cancelAnimationFrame(this.frame);
    window.removeEventListener("pointermove", this.onPointer);
    document.documentElement.removeEventListener("pointerleave", this.onLeave);
    this.fx.dispose();
    for (const card of [...this.lying.values(), ...this.leavingLying]) card.dispose();
    for (const up of [...this.held.values(), ...this.leavingHeld]) up.dispose();
    this.lying.clear();
    this.held.clear();
    // Everything left in the two scenes: geometry and materials. Pictures belong to the bank and to `owned`.
    for (const root of [this.scene, this.over]) {
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        for (const one of Array.isArray(material) ? material : material ? [material] : []) one.dispose();
        const light = node as THREE.DirectionalLight;
        if (light.isDirectionalLight) light.shadow.dispose();
      });
    }
    for (const geometry of [this.slab, this.flat, this.outline, this.unit, this.unitOutline, this.plane]) geometry.dispose();
    this.edge.dispose();
    this.pileFace.dispose();
    for (const thing of this.owned) thing.dispose();
    this.around?.dispose();
    this.pmrem.dispose();
    this.bank.dispose();
    this.renderer.dispose();
    // Give the GPU context back now: a change of world makes a new renderer, and browsers allow only a few at once.
    this.renderer.forceContextLoss();
    if (this.element.parentElement === this.host) this.host.removeChild(this.element);
  }
}
