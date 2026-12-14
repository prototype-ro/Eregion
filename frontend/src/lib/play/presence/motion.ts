import type { AvatarPose, AvatarState, EmoteDef, EmoteId, MatBox, SeatId, Spot, Vec2 } from './types.ts';

export interface MotionPose {
  lift: number;
  tilt: number;
  squash: number;
  turn: number;
}

const FALL_DURATION_MS = 700;
const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function neutral(): MotionPose {
  return { lift: 0, tilt: 0, squash: 1, turn: 0 };
}

function nonFall(p: number, build: (t: number) => MotionPose): MotionPose {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return neutral();
  return build(p);
}

function matCenter(mat: MatBox): Vec2 {
  return { x: mat.x + mat.w / 2, y: mat.y + mat.h / 2 };
}

function angleTo(from: Vec2, to: Vec2): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  if (Math.hypot(dx, dy) < 1e-9) return 0;
  return Math.atan2(dy, dx);
}

function resolveUnit(unit: number | undefined, mat: MatBox): number {
  const fallback = Number.isFinite(mat.h) && mat.h > 0 ? mat.h * 0.25 : 1;
  if (unit === undefined) return fallback;
  if (!Number.isFinite(unit) || unit <= 0) return fallback;
  return unit;
}

function finiteProgress(start: number, end: number, now: number): number {
  const safeNow = Number.isFinite(now) ? now : 0;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return safeNow >= start ? 1 : 0;
  }
  return clamp01((safeNow - start) / (end - start));
}

function fallProgress(start: number, now: number): number {
  const safeNow = Number.isFinite(now) ? now : 0;
  if (!Number.isFinite(start)) return 0;
  return clamp01((safeNow - start) / FALL_DURATION_MS);
}

function standingHeading(avatar: AvatarState, targetMat: MatBox, center: Vec2, position: Vec2): number {
  if (avatar.at !== avatar.seat) {
    return angleTo(position, matCenter(targetMat));
  }
  return angleTo(position, center);
}

/** Converts a normalised spot to a point inside a mat. */
export function spotToPoint(mat: MatBox, spot: Spot): Vec2 {
  const u = clamp01(spot.u);
  const v = clamp01(spot.v);
  return { x: mat.x + u * mat.w, y: mat.y + v * mat.h };
}

/** Smoothly eases in and out on 0..1 and clamps outside. */
export function ease(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** Builds a quadratic walk curve pushed away from the table centre. */
export function walkPath(from: Vec2, to: Vec2, center: Vec2, t: number): { position: Vec2; heading: number } {
  const tt = clamp01(t);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist < 1e-6) {
    return { position: { x: to.x, y: to.y }, heading: 0 };
  }
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  let outX = midX - center.x;
  let outY = midY - center.y;
  let outLen = Math.hypot(outX, outY);
  if (!Number.isFinite(outLen) || outLen < 1e-6) {
    outX = -dy;
    outY = dx;
    outLen = Math.hypot(outX, outY);
    if (!Number.isFinite(outLen) || outLen < 1e-6) outLen = 1;
  }
  const push = 0.25 * dist;
  const ctrlX = midX + (outX / outLen) * push;
  const ctrlY = midY + (outY / outLen) * push;
  const mt = 1 - tt;
  const a = mt * mt;
  const b = 2 * mt * tt;
  const c = tt * tt;
  const px = a * from.x + b * ctrlX + c * to.x;
  const py = a * from.y + b * ctrlY + c * to.y;
  const tangentX = 2 * (1 - tt) * (ctrlX - from.x) + 2 * tt * (to.x - ctrlX);
  const tangentY = 2 * (1 - tt) * (ctrlY - from.y) + 2 * tt * (to.y - ctrlY);
  const tangentLen = Math.hypot(tangentX, tangentY);
  let heading = 0;
  if (Number.isFinite(tangentLen) && tangentLen > 1e-9) {
    heading = Math.atan2(tangentY, tangentX);
  }
  return { position: { x: px, y: py }, heading };
}

/** Returns a walk cycle phase 0..1 from the covered distance. */
export function strideAt(distance: number, t: number, strideLength: number): number {
  if (!Number.isFinite(distance) || !Number.isFinite(t) || !Number.isFinite(strideLength)) return 0;
  if (distance <= 0 || strideLength <= 0) return 0;
  return (distance * clamp01(t) / strideLength) % 1;
}

/** Hops once with a slight stretch at the top. */
export function hop(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(Math.PI * t);
    return { lift: 0.28 * s, tilt: 0, squash: 1 + 0.1 * s, turn: 0 };
  });
}

/** Makes one full turn ending back at neutral. */
export function spin(p: number): MotionPose {
  return nonFall(p, (t) => ({ lift: 0, tilt: 0, squash: 1, turn: TWO_PI * t }));
}

/** Shakes side to side. */
export function shake(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(4 * Math.PI * t);
    return { lift: 0, tilt: 0.18 * s, squash: 1, turn: 0 };
  });
}

/** Bows forward once and returns. */
export function bow(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(Math.PI * t);
    return { lift: 0, tilt: 0.4 * s, squash: 1, turn: 0 };
  });
}

/** Waves a little from side to side. */
export function wave(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(2 * Math.PI * t);
    return { lift: 0, tilt: 0, squash: 1, turn: 0.25 * s };
  });
}

/** Stomps once with a bit of squash. */
export function stomp(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(Math.PI * t);
    return { lift: 0.25 * s, tilt: 0, squash: 1 - 0.12 * s, turn: 0 };
  });
}

/** Stands still. */
export function still(_p: number): MotionPose {
  return neutral();
}

/** Knocks twice with small dips. */
export function knock(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(4 * Math.PI * t);
    return { lift: 0, tilt: 0.2 * s, squash: 1 - 0.08 * Math.abs(s), turn: 0 };
  });
}

/** Leans forward and briefly stretches for a lunge. */
export function charge(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(Math.PI * t);
    return { lift: 0, tilt: 0.35 * s, squash: 1 + 0.12 * s, turn: 0 };
  });
}

/** Leans back and squashes to recover. */
export function flinch(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(Math.PI * t);
    return { lift: 0, tilt: -0.35 * s, squash: 1 - 0.22 * s, turn: 0 };
  });
}

/** Makes two quick hops. */
export function cheer(p: number): MotionPose {
  return nonFall(p, (t) => {
    const s = Math.sin(2 * Math.PI * t);
    const hop = s * s;
    return { lift: 0.32 * hop, tilt: 0, squash: 1 + 0.08 * hop, turn: 0 };
  });
}

/** Tilt eases to lying down over the first 700 ms of progress. */
export function fall(p: number): MotionPose {
  const t = clamp01(p);
  if (t <= 0) return { lift: 0, tilt: 0, squash: 1, turn: 0 };
  return { lift: 0, tilt: HALF_PI * ease(t), squash: 1, turn: 0 };
}

/** Maps built-in emote motions to their curve functions. */
export const MOTION_FOR_EMOTE: Record<EmoteDef['motion'], (p: number) => MotionPose> = {
  hop,
  spin,
  shake,
  bow,
  wave,
  stomp,
  still,
};

function motionFor(
  avatar: AvatarState,
  now: number,
  opts?: { emoteMotion?: (id: EmoteId) => EmoteDef['motion']; unit?: number },
): MotionPose {
  if (avatar.fallen) return fall(fallProgress(avatar.activityStart, now));
  switch (avatar.activity) {
    case 'idle':
      return neutral();
    case 'walk':
      return neutral();
    case 'emote': {
      if (avatar.emote === null) return neutral();
      const motion = opts?.emoteMotion ? opts.emoteMotion(avatar.emote) : 'still';
      const curve = MOTION_FOR_EMOTE[motion] ?? still;
      return curve(finiteProgress(avatar.activityStart, avatar.activityEnd, now));
    }
    case 'point':
      return neutral();
    case 'knock':
      return knock(finiteProgress(avatar.activityStart, avatar.activityEnd, now));
    case 'charge':
      return charge(finiteProgress(avatar.activityStart, avatar.activityEnd, now));
    case 'flinch':
      return flinch(finiteProgress(avatar.activityStart, avatar.activityEnd, now));
    case 'cheer':
      return cheer(finiteProgress(avatar.activityStart, avatar.activityEnd, now));
    case 'fall':
      return fall(fallProgress(avatar.activityStart, now));
    default:
      return neutral();
  }
}

/** Returns the draw pose for one avatar at a given time. */
export function poseOf(
  avatar: AvatarState,
  mats: Record<SeatId, MatBox>,
  center: Vec2,
  now: number,
  opts?: { emoteMotion?: (id: EmoteId) => EmoteDef['motion']; unit?: number },
): AvatarPose | null {
  const safeNow = Number.isFinite(now) ? now : 0;
  const targetMat = mats[avatar.at];
  if (!targetMat) return null;

  const from = avatar.from;
  let originMat: MatBox | null = null;
  if (from !== null) {
    originMat = mats[from.at] ?? null;
    if (!originMat) return null;
  }

  const unit = resolveUnit(opts?.unit, targetMat);
  const targetPoint = spotToPoint(targetMat, avatar.spot);
  let position: Vec2 = targetPoint;
  let heading = 0;
  let stride = 0;

  const walking = !avatar.fallen && from !== null && safeNow < avatar.walkEnd;
  if (walking && from !== null && originMat !== null) {
    const originPoint = spotToPoint(originMat, from.spot);
    const duration = avatar.walkEnd - avatar.walkStart;
    const rawT = duration > 0 ? (safeNow - avatar.walkStart) / duration : 1;
    const eased = ease(rawT);
    const distance = Math.hypot(targetPoint.x - originPoint.x, targetPoint.y - originPoint.y);
    const path = walkPath(originPoint, targetPoint, center, eased);
    position = path.position;
    heading = path.heading;
    stride = strideAt(distance, eased, unit);
  } else {
    if (!avatar.fallen && avatar.activity === 'charge' && avatar.chargeToward !== null) {
      const chargeMat = mats[avatar.chargeToward];
      if (chargeMat) {
        const targetCenter = matCenter(chargeMat);
        heading = angleTo(position, targetCenter);
        const p = finiteProgress(avatar.activityStart, avatar.activityEnd, safeNow);
        const lunge = Math.sin(Math.PI * clamp01(p)) * 0.35;
        const dx = targetCenter.x - position.x;
        const dy = targetCenter.y - position.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1e-6) {
          position = { x: position.x + (dx / dist) * dist * lunge, y: position.y + (dy / dist) * dist * lunge };
        }
      } else {
        heading = standingHeading(avatar, targetMat, center, position);
      }
    } else {
      heading = standingHeading(avatar, targetMat, center, position);
    }
  }

  const motion = motionFor(avatar, safeNow, opts);
  return {
    seat: avatar.seat,
    position,
    heading: heading + motion.turn,
    lift: motion.lift * unit,
    tilt: motion.tilt,
    squash: motion.squash,
    stride,
    activity: avatar.activity,
    emote: avatar.emote,
    pointing: avatar.pointing,
  };
}

/** Returns all draw poses sorted far side first. */
export function posesOf(
  avatars: Record<SeatId, AvatarState>,
  mats: Record<SeatId, MatBox>,
  center: Vec2,
  now: number,
  opts?: { emoteMotion?: (id: EmoteId) => EmoteDef['motion']; unit?: number },
): AvatarPose[] {
  const poses: AvatarPose[] = [];
  for (const id of Object.keys(avatars)) {
    const avatar = avatars[id];
    if (!avatar) continue;
    const pose = poseOf(avatar, mats, center, now, opts);
    if (pose !== null) poses.push(pose);
  }
  poses.sort((a, b) => b.position.y - a.position.y);
  return poses;
}
