// Presence: avatars and social signals at the table. Never touches game state.
// The avatar's look (model, standee, sprite) is not decided here: everything in this folder
// is pure logic that a renderer consumes through `AvatarPose`.

import type { ObjectId, SeatId } from "../protocol.ts";

export type { ObjectId, SeatId };

export interface Vec2 {
  x: number;
  y: number;
}

/** A seat's playmat in table space (any unit; y grows away from the viewer). */
export interface MatBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A point inside a mat, 0..1 on both axes. */
export interface Spot {
  u: number;
  v: number;
}

export type EmoteId = string;

/** What a player asks their avatar to do. Sent as `{ t: "presence", act }`. */
export type PresenceAct =
  | { kind: "move"; to: SeatId; spot?: Spot } // walk onto a seat's mat (own seat included)
  | { kind: "home" } // walk back to the own mat's home spot
  | { kind: "emote"; id: EmoteId } // play an emote where the avatar stands
  | { kind: "point"; object: ObjectId } // point at a card; cleared by the next act or after a while
  | { kind: "knock" }; // knock on the mat the avatar stands on ("your move")

/** What everyone receives. `at` is the sender's adapter time in milliseconds. */
export interface PresenceEvent {
  seat: SeatId;
  act: PresenceAct;
  at: number;
}

/** Things the avatar does by itself because of the game, never sent over the wire. */
export type AutoReaction =
  | { kind: "charge"; seat: SeatId; toward: SeatId } // attacked that player
  | { kind: "flinch"; seat: SeatId; amount: number } // lost life
  | { kind: "cheer"; seat: SeatId } // gained a lot of life, or won
  | { kind: "fall"; seat: SeatId } // lost the game
  | { kind: "ready"; seat: SeatId }; // their turn began

export type Activity = "idle" | "walk" | "emote" | "point" | "knock" | "charge" | "flinch" | "cheer" | "fall";

/** Logical state of one avatar. */
export interface AvatarState {
  seat: SeatId; // whose avatar
  at: SeatId; // the mat it stands on or walks to
  spot: Spot; // where on that mat
  from: { at: SeatId; spot: Spot } | null; // where the current walk started, null when not walking
  walkStart: number; // ms, valid when from is set
  walkEnd: number;
  activity: Activity;
  activityStart: number;
  activityEnd: number; // ms; Infinity for fall
  emote: EmoteId | null;
  pointing: ObjectId | null;
  chargeToward: SeatId | null;
  fallen: boolean; // stays down until the game ends
}

/** Every avatar at a table, plus the seats this viewer muted. */
export interface PresenceState {
  avatars: Record<SeatId, AvatarState>;
  muted: SeatId[];
}

/** What a renderer draws for one avatar at one instant. */
export interface AvatarPose {
  seat: SeatId;
  position: Vec2; // table space
  heading: number; // radians, 0 = +x, counter-clockwise
  lift: number; // height above the table, table units (hops)
  tilt: number; // radians, forward lean (+) or backward (-); PI/2 = lying down
  squash: number; // 1 = normal; <1 squashed, >1 stretched
  stride: number; // 0..1 walk cycle phase, 0 when standing
  activity: Activity;
  emote: EmoteId | null;
  pointing: ObjectId | null;
}

export interface EmoteDef {
  id: EmoteId;
  label: { en: string; pt: string };
  hint: { en: string; pt: string };
  icon: string; // name of an icon to draw later, lowerCamelCase
  motion: "hop" | "spin" | "shake" | "bow" | "wave" | "stomp" | "still";
  durationMs: number;
  cooldownMs: number;
  group: "greeting" | "praise" | "taunt" | "thinking" | "hurry" | "sorry";
}
