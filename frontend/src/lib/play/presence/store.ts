import type { SeatId } from '../protocol.ts';
import type { AvatarState, AutoReaction, EmoteId, PresenceAct, PresenceEvent, PresenceState, Spot } from './types.ts';

/** Home spot near the owner's edge of the mat. */
export const HOME_SPOT: Spot = { u: 0.5, v: 0.2 };

/** Default spot when visiting another seat. */
const VISITING_SPOT: Spot = { u: 0.5, v: 0.75 };

/** Default duration of an emote in milliseconds. */
const DEFAULT_EMOTE_MS = 1800;

/** Duration of a point act in milliseconds. */
const POINT_MS = 4000;

/** Duration of a knock act in milliseconds. */
const KNOCK_MS = 900;

/** Duration of a charge reaction in milliseconds. */
const CHARGE_MS = 1100;

/** Duration of a flinch reaction in milliseconds. */
const FLINCH_MS = 600;

/** Duration of a cheer reaction in milliseconds. */
const CHEER_MS = 1600;

/** Duration of a ready-triggered cheer in milliseconds. */
const READY_MS = 500;

/** Walk duration bounds in milliseconds. */
const WALK_MIN_MS = 350;
const WALK_MAX_MS = 2600;
const WALK_MS_PER_MAT = 900;

/** Clamps a number to a range. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Creates a new idle avatar at its own mat's home spot. */
function createAvatar(seat: SeatId, now: number): AvatarState {
  return {
    seat,
    at: seat,
    spot: HOME_SPOT,
    from: null,
    walkStart: 0,
    walkEnd: 0,
    activity: 'idle',
    activityStart: now,
    activityEnd: 0,
    emote: null,
    pointing: null,
    chargeToward: null,
    fallen: false,
  };
}

/** Returns a copy of AvatarState with the given partial changes. */
function updateAvatar(avatar: AvatarState, changes: Partial<AvatarState>): AvatarState {
  return { ...avatar, ...changes };
}

/** Returns a new PresenceState with one avatar replaced. */
function withAvatar(state: PresenceState, seat: SeatId, avatar: AvatarState): PresenceState {
  return { ...state, avatars: { ...state.avatars, [seat]: avatar } };
}

/** Creates the initial presence state: every seat has an idle avatar at home. */
export function createPresence(seats: SeatId[], now: number): PresenceState {
  const avatars: Record<SeatId, AvatarState> = {};
  for (const seat of seats) {
    avatars[seat] = createAvatar(seat, now);
  }
  return { avatars, muted: [] };
}

/** Adds new seats, removes departed seats, and sends home any avatar standing on a removed mat. */
export function syncSeats(state: PresenceState, seats: SeatId[], now: number): PresenceState {
  const newAvatars: Record<SeatId, AvatarState> = {};
  let changed = false;

  for (const seat of seats) {
    const existing = state.avatars[seat];
    if (existing) {
      if (!seats.includes(existing.at)) {
        // The mat it stands on no longer exists: send it home instantly.
        const atHome = updateAvatar(existing, {
          at: seat,
          spot: HOME_SPOT,
          from: null,
          walkStart: 0,
          walkEnd: 0,
          activity: existing.fallen ? 'fall' : 'idle',
          activityStart: now,
          activityEnd: existing.fallen ? Infinity : 0,
          emote: null,
          pointing: null,
          chargeToward: null,
        });
        newAvatars[seat] = atHome;
        changed = true;
      } else {
        newAvatars[seat] = existing;
      }
    } else {
      newAvatars[seat] = createAvatar(seat, now);
      changed = true;
    }
  }

  // Mark changed if any avatar was removed.
  for (const seat in state.avatars) {
    if (!seats.includes(seat)) {
      changed = true;
      break;
    }
  }

  const newMuted = state.muted.filter((m) => seats.includes(m));
  if (newMuted.length !== state.muted.length) {
    changed = true;
  }

  if (!changed) return state;
  return { avatars: newAvatars, muted: newMuted };
}

/** Validates and sanitizes a network presence act; returns null for malformed input. */
export function sanitizeAct(raw: unknown, seat: SeatId, seats: SeatId[]): PresenceAct | null {
  if (!seats.includes(seat)) return null;
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as { kind?: unknown };
  if (typeof obj.kind !== 'string') return null;

  const kind = obj.kind;
  switch (kind) {
    case 'move': {
      const move = raw as { to?: unknown; spot?: unknown };
      if (typeof move.to !== 'string' || move.to.length > 64 || !seats.includes(move.to)) return null;
      let spot: Spot;
      if (move.spot === undefined || move.spot === null) {
        spot = move.to === seat ? HOME_SPOT : VISITING_SPOT;
      } else {
        if (typeof move.spot !== 'object' || move.spot === null) return null;
        const spotRaw = move.spot as { u?: unknown; v?: unknown };
        if (typeof spotRaw.u !== 'number' || !Number.isFinite(spotRaw.u)) return null;
        if (typeof spotRaw.v !== 'number' || !Number.isFinite(spotRaw.v)) return null;
        spot = {
          u: clamp(spotRaw.u, 0, 1),
          v: clamp(spotRaw.v, 0, 1),
        };
      }
      return { kind: 'move', to: move.to, spot };
    }
    case 'home':
      return { kind: 'home' };
    case 'emote': {
      const emote = raw as { id?: unknown };
      if (typeof emote.id !== 'string' || emote.id.length > 64) return null;
      return { kind: 'emote', id: emote.id };
    }
    case 'point': {
      const point = raw as { object?: unknown };
      if (typeof point.object !== 'string' || point.object.length > 64) return null;
      return { kind: 'point', object: point.object };
    }
    case 'knock':
      return { kind: 'knock' };
    default:
      return null;
  }
}

/** Applies a network act to the presence state; ignores muted, unknown, and fallen avatars. */
export function applyEvent(
  state: PresenceState,
  event: PresenceEvent,
  now: number,
  opts?: { walkSpeed?: number; emoteMs?: (id: EmoteId) => number }
): PresenceState {
  const seat = event.seat;
  if (!(seat in state.avatars)) return state;
  if (state.muted.includes(seat)) return state;

  const avatar = state.avatars[seat];
  if (avatar.fallen) return state;

  // Any new act clears previous emote and pointing.
  const clearSocial = { emote: null, pointing: null, chargeToward: null };
  const isWalking = avatar.activity === 'walk' && avatar.from !== null;

  switch (event.act.kind) {
    case 'move': {
      const target = event.act.to;
      // An unsanitised move may lack a spot: home on the own mat, mid-mat when visiting.
      const spot = event.act.spot ?? (target === seat ? HOME_SPOT : { u: 0.5, v: 0.75 });

      // Starting point: current destination if mid-walk, otherwise current place.
      const startAt = avatar.at;
      const startSpot = avatar.spot;

      // No-op if already at the exact spot.
      if (target === avatar.at && spot.u === avatar.spot.u && spot.v === avatar.spot.v) {
        return state;
      }

      let distanceInMats: number;
      if (target === startAt) {
        const du = spot.u - startSpot.u;
        const dv = spot.v - startSpot.v;
        distanceInMats = Math.sqrt(du * du + dv * dv);
      } else {
        distanceInMats = 1;
      }

      const walkMs = clamp(distanceInMats * WALK_MS_PER_MAT, WALK_MIN_MS, WALK_MAX_MS);
      const newAvatar = updateAvatar(avatar, {
        ...clearSocial,
        at: target,
        spot,
        from: { at: startAt, spot: startSpot },
        walkStart: now,
        walkEnd: now + walkMs,
        activity: 'walk',
        activityStart: now,
        activityEnd: now + walkMs,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'home': {
      const target = seat;
      const spot = HOME_SPOT;
      const startAt = avatar.at;
      const startSpot = avatar.spot;

      if (target === avatar.at && spot.u === avatar.spot.u && spot.v === avatar.spot.v) {
        return state;
      }

      let distanceInMats: number;
      if (target === startAt) {
        const du = spot.u - startSpot.u;
        const dv = spot.v - startSpot.v;
        distanceInMats = Math.sqrt(du * du + dv * dv);
      } else {
        distanceInMats = 1;
      }

      const walkMs = clamp(distanceInMats * WALK_MS_PER_MAT, WALK_MIN_MS, WALK_MAX_MS);
      const newAvatar = updateAvatar(avatar, {
        ...clearSocial,
        at: target,
        spot,
        from: { at: startAt, spot: startSpot },
        walkStart: now,
        walkEnd: now + walkMs,
        activity: 'walk',
        activityStart: now,
        activityEnd: now + walkMs,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'emote': {
      const emoteMs = opts?.emoteMs ? opts.emoteMs(event.act.id) : DEFAULT_EMOTE_MS;
      if (isWalking) {
        // Social acts during a walk are carried along without cancelling the walk.
        // The pending act starts when the walk ends; while walking, activityEnd is
        // later than walkEnd, which is how tick can tell a pending social is queued.
        const newAvatar = updateAvatar(avatar, {
          ...clearSocial,
          activity: 'walk',
          activityStart: avatar.walkEnd,
          activityEnd: avatar.walkEnd + emoteMs,
          emote: event.act.id,
        });
        return withAvatar(state, seat, newAvatar);
      }
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...clearSocial,
        ...fromCleared,
        activity: 'emote',
        activityStart: now,
        activityEnd: now + emoteMs,
        emote: event.act.id,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'point': {
      if (isWalking) {
        const newAvatar = updateAvatar(avatar, {
          ...clearSocial,
          activity: 'walk',
          activityStart: avatar.walkEnd,
          activityEnd: avatar.walkEnd + POINT_MS,
          pointing: event.act.object,
        });
        return withAvatar(state, seat, newAvatar);
      }
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...clearSocial,
        ...fromCleared,
        activity: 'point',
        activityStart: now,
        activityEnd: now + POINT_MS,
        pointing: event.act.object,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'knock': {
      if (isWalking) {
        // A pending knock is represented by emote === null, pointing === null,
        // and activityEnd > walkEnd while activity is still 'walk'.
        const newAvatar = updateAvatar(avatar, {
          ...clearSocial,
          activity: 'walk',
          activityStart: avatar.walkEnd,
          activityEnd: avatar.walkEnd + KNOCK_MS,
        });
        return withAvatar(state, seat, newAvatar);
      }
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...clearSocial,
        ...fromCleared,
        activity: 'knock',
        activityStart: now,
        activityEnd: now + KNOCK_MS,
      });
      return withAvatar(state, seat, newAvatar);
    }
    default:
      return state;
  }
}

/** Applies an automatic reaction. Reactions interrupt walks; fall also clears emote/pointing. */
export function applyReaction(state: PresenceState, r: AutoReaction, now: number): PresenceState {
  const seat = r.seat;
  if (!(seat in state.avatars)) return state;
  const avatar = state.avatars[seat];

  switch (r.kind) {
    case 'charge': {
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...fromCleared,
        activity: 'charge',
        activityStart: now,
        activityEnd: now + CHARGE_MS,
        chargeToward: r.toward,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'flinch': {
      if (avatar.fallen) return state;
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...fromCleared,
        activity: 'flinch',
        activityStart: now,
        activityEnd: now + FLINCH_MS,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'cheer': {
      const fromCleared = avatar.from !== null ? { from: null, walkStart: 0, walkEnd: 0 } : {};
      const newAvatar = updateAvatar(avatar, {
        ...fromCleared,
        activity: 'cheer',
        activityStart: now,
        activityEnd: now + CHEER_MS,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'ready': {
      if (avatar.activity !== 'idle' || avatar.fallen) return state;
      const newAvatar = updateAvatar(avatar, {
        activity: 'cheer',
        activityStart: now,
        activityEnd: now + READY_MS,
      });
      return withAvatar(state, seat, newAvatar);
    }
    case 'fall': {
      const newAvatar = updateAvatar(avatar, {
        from: null,
        walkStart: 0,
        walkEnd: 0,
        activity: 'fall',
        activityStart: now,
        activityEnd: Infinity,
        fallen: true,
        emote: null,
        pointing: null,
        chargeToward: null,
      });
      return withAvatar(state, seat, newAvatar);
    }
    default:
      return state;
  }
}

/** Advances time: finishes walks and expires timed activities. Returns the same object if nothing changed. */
export function tick(state: PresenceState, now: number): PresenceState {
  let changed = false;
  const newAvatars: Record<SeatId, AvatarState> = {};

  for (const [seat, avatar] of Object.entries(state.avatars)) {
    let newAvatar = avatar;
    let needsUpdate = false;

    // Finish walk. If a social act was queued during the walk, it starts now
    // instead of leaving the avatar idle.
    if (avatar.from !== null && now >= avatar.walkEnd) {
      const pendingActivity =
        avatar.activityEnd > avatar.walkEnd
          ? avatar.emote !== null
            ? 'emote'
            : avatar.pointing !== null
              ? 'point'
              : 'knock'
          : null;

      if (pendingActivity !== null && avatar.activityEnd > now) {
        newAvatar = updateAvatar(newAvatar, {
          from: null,
          walkStart: 0,
          walkEnd: 0,
          activity: pendingActivity,
          activityStart: avatar.activityStart,
          activityEnd: avatar.activityEnd,
        });
      } else {
        const clearPending = avatar.activityEnd > avatar.walkEnd
          ? { emote: null, pointing: null, chargeToward: null }
          : {};
        newAvatar = updateAvatar(newAvatar, {
          from: null,
          walkStart: 0,
          walkEnd: 0,
          activity: 'idle',
          activityStart: now,
          activityEnd: 0,
          ...clearPending,
        });
      }
      needsUpdate = true;
    }

    // End timed activities (except idle, walk, and fall which has Infinity).
    if (
      newAvatar.activity !== 'idle' &&
      newAvatar.activity !== 'walk' &&
      newAvatar.activity !== 'fall' &&
      now >= newAvatar.activityEnd
    ) {
      newAvatar = updateAvatar(newAvatar, {
        activity: 'idle',
        activityStart: now,
        activityEnd: 0,
        emote: null,
        pointing: null,
        chargeToward: null,
      });
      needsUpdate = true;
    }

    if (needsUpdate) {
      newAvatars[seat] = newAvatar;
      changed = true;
    } else {
      newAvatars[seat] = avatar;
    }
  }

  if (!changed) return state;
  return { ...state, avatars: newAvatars };
}

/** Mutes or unmutes a seat. Muting sends the avatar home instantly and idle. */
export function setMuted(state: PresenceState, seat: SeatId, muted: boolean): PresenceState {
  if (!(seat in state.avatars)) return state;
  const isMuted = state.muted.includes(seat);
  if (muted === isMuted) return state;

  let newAvatars = state.avatars;
  if (muted) {
    const avatar = state.avatars[seat];
    const newAvatar = updateAvatar(avatar, {
      at: seat,
      spot: HOME_SPOT,
      from: null,
      walkStart: 0,
      walkEnd: 0,
      // A fallen avatar stays fallen: muting hides chatter, it does not undo the game.
      activity: avatar.fallen ? 'fall' : 'idle',
      activityStart: 0,
      activityEnd: avatar.fallen ? Infinity : 0,
      emote: null,
      pointing: null,
      chargeToward: null,
    });
    newAvatars = { ...state.avatars, [seat]: newAvatar };
  }

  const newMuted = muted ? [...state.muted, seat] : state.muted.filter((m) => m !== seat);
  return { ...state, avatars: newAvatars, muted: newMuted };
}

/** Returns true if the avatar is busy (walking, acting, reacting, or fallen). */
export function isBusy(state: PresenceState, seat: SeatId, now: number): boolean {
  const avatar = state.avatars[seat];
  if (!avatar) return false;
  if (avatar.fallen) return true;
  if (avatar.from !== null) return true;
  if (avatar.activity !== 'idle' && avatar.activityEnd > now) return true;
  return false;
}
