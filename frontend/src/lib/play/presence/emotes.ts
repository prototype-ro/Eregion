import type { EmoteDef, EmoteId } from './types.ts';

/** The catalogue of emotes players can trigger, four per group. */
export const EMOTES: readonly EmoteDef[] = [
  { id: 'goodGame', group: 'greeting', label: { en: 'Good Game', pt: 'Bom Jogo' }, hint: { en: 'Say this after a fun game.', pt: 'Diga isso depois de um jogo divertido.' }, icon: 'handshake', motion: 'bow', durationMs: 1200, cooldownMs: 2400 },
  { id: 'hello', group: 'greeting', label: { en: 'Hello', pt: 'Oi' }, hint: { en: 'Greet the table when you sit down.', pt: 'Cumprimente a mesa quando sentar.' }, icon: 'wavingHand', motion: 'wave', durationMs: 1000, cooldownMs: 1800 },
  { id: 'welcome', group: 'greeting', label: { en: 'Welcome', pt: 'Seja Bem Vindo' }, hint: { en: 'Welcome a friend who just joined.', pt: 'Receba um amigo que acabou de chegar.' }, icon: 'openHands', motion: 'wave', durationMs: 1100, cooldownMs: 1800 },
  { id: 'goodLuck', group: 'greeting', label: { en: 'Good Luck', pt: 'Boa Sorte' }, hint: { en: 'Wish everyone luck before the game starts.', pt: 'Deseje boa sorte antes do jogo começar.' }, icon: 'fourLeafClover', motion: 'hop', durationMs: 1100, cooldownMs: 1800 },
  { id: 'niceTopdeck', group: 'praise', label: { en: 'Nice Topdeck', pt: 'Belo Topdeck' }, hint: { en: 'Praise a lucky draw that changed the game.', pt: 'Elogie uma compra de sorte que mudou o jogo.' }, icon: 'sparkles', motion: 'hop', durationMs: 1300, cooldownMs: 2200 },
  { id: 'wellPlayed', group: 'praise', label: { en: 'Well Played', pt: 'Jogou Bem' }, hint: { en: 'Acknowledge a clever line of play.', pt: 'Reconheça uma jogada inteligente.' }, icon: 'raisedHand', motion: 'hop', durationMs: 1200, cooldownMs: 2000 },
  { id: 'respect', group: 'praise', label: { en: 'Respect', pt: 'Respeito' }, hint: { en: 'Show respect after a bold move.', pt: 'Mostre respeito depois de uma jogada ousada.' }, icon: 'fistBump', motion: 'bow', durationMs: 1300, cooldownMs: 2000 },
  { id: 'thatWasGreat', group: 'praise', label: { en: 'That Was Great', pt: 'Mandou Bem' }, hint: { en: 'Praise a big spell or a huge turn.', pt: 'Elogie uma mágica grande ou um turno enorme.' }, icon: 'thumbsUp', motion: 'hop', durationMs: 1100, cooldownMs: 2000 },
  { id: 'luckyDraw', group: 'taunt', label: { en: 'Lucky Draw', pt: 'Sorte Grande' }, hint: { en: 'Tease a friend whose top card saved them.', pt: 'Tire um sarro do amigo que se salvou com a carta do topo.' }, icon: 'rabbitFoot', motion: 'shake', durationMs: 1500, cooldownMs: 4800 },
  { id: 'takingLong', group: 'taunt', label: { en: 'Taking Long', pt: 'Demorou' }, hint: { en: 'Tease someone who is taking a while.', pt: 'Tire um sarro de quem está demorando.' }, icon: 'hourglass', motion: 'shake', durationMs: 1400, cooldownMs: 4800 },
  { id: 'sureAboutThat', group: 'taunt', label: { en: 'Sure About That', pt: 'Tem Certeza' }, hint: { en: 'Tease a risky play before it resolves.', pt: 'Tire um sarro de uma jogada arriscada antes de resolver.' }, icon: 'raisedEyebrow', motion: 'shake', durationMs: 1600, cooldownMs: 5200 },
  { id: 'ofCourse', group: 'taunt', label: { en: 'Of Course', pt: 'Claro Que Tinha' }, hint: { en: 'Tease a friend who always has the answer.', pt: 'Tire um sarro de quem sempre tem a resposta.' }, icon: 'smirk', motion: 'shake', durationMs: 1500, cooldownMs: 5200 },
  { id: 'thinking', group: 'thinking', label: { en: 'Thinking', pt: 'Pensando' }, hint: { en: 'Let the table know you are planning.', pt: 'Mostre que você está planejando.' }, icon: 'thoughtBubble', motion: 'still', durationMs: 1500, cooldownMs: 2400 },
  { id: 'hmm', group: 'thinking', label: { en: 'Hmm', pt: 'Hmm' }, hint: { en: 'Think about a tricky decision.', pt: 'Pense em uma decisão difícil.' }, icon: 'chinTap', motion: 'still', durationMs: 1200, cooldownMs: 1900 },
  { id: 'mathIsMath', group: 'thinking', label: { en: 'Math Is Math', pt: 'Faz As Contas' }, hint: { en: 'Ask the table to double check the damage.', pt: 'Peça para a mesa conferir o dano.' }, icon: 'abacus', motion: 'still', durationMs: 1400, cooldownMs: 2200 },
  { id: 'letMeRead', group: 'thinking', label: { en: 'Let Me Read', pt: 'Deixa Eu Ler' }, hint: { en: 'Buy a moment to read an unfamiliar card.', pt: 'Ganhe um momento para ler uma carta desconhecida.' }, icon: 'openBook', motion: 'still', durationMs: 1600, cooldownMs: 2200 },
  { id: 'yourMove', group: 'hurry', label: { en: 'Your Move', pt: 'Sua Vez' }, hint: { en: 'Nudge the active player politely.', pt: 'Avise o jogador da vez com educação.' }, icon: 'footTap', motion: 'stomp', durationMs: 1200, cooldownMs: 4500 },
  { id: 'waiting', group: 'hurry', label: { en: 'Still Waiting', pt: 'Esperando' }, hint: { en: 'Show you are waiting for a decision.', pt: 'Mostre que você está esperando uma decisão.' }, icon: 'clock', motion: 'still', durationMs: 1200, cooldownMs: 4500 },
  { id: 'speedUp', group: 'hurry', label: { en: 'Speed It Up', pt: 'Anda Logo' }, hint: { en: 'Hurry a friend along in good fun.', pt: 'Apresse um amigo na brincadeira.' }, icon: 'cyclone', motion: 'spin', durationMs: 1300, cooldownMs: 5200 },
  { id: 'anyTimeNow', group: 'hurry', label: { en: 'Any Time Now', pt: 'Pode Ir' }, hint: { en: 'Gently tell someone the table is waiting.', pt: 'Avise com jeito que a mesa está esperando.' }, icon: 'pendulum', motion: 'stomp', durationMs: 1200, cooldownMs: 5200 },
  { id: 'sorry', group: 'sorry', label: { en: 'Sorry', pt: 'Desculpa' }, hint: { en: 'Apologize for a harsh but legal play.', pt: 'Peça desculpa por uma jogada dura mas válida.' }, icon: 'sadFace', motion: 'bow', durationMs: 1100, cooldownMs: 2000 },
  { id: 'myBad', group: 'sorry', label: { en: 'My Bad', pt: 'Foi Mal' }, hint: { en: 'Own a small mistake at the table.', pt: 'Assuma um erro pequeno na mesa.' }, icon: 'shrug', motion: 'bow', durationMs: 1100, cooldownMs: 1800 },
  { id: 'oops', group: 'sorry', label: { en: 'Oops', pt: 'Ops' }, hint: { en: 'React to an accidental misclick.', pt: 'Reaja a um clique acidental.' }, icon: 'spilledCards', motion: 'shake', durationMs: 1000, cooldownMs: 1800 },
  { id: 'excuseMe', group: 'sorry', label: { en: 'Excuse Me', pt: 'Com Licença' }, hint: { en: 'Pause the game for a quick moment.', pt: 'Pare o jogo por um instante.' }, icon: 'pauseHand', motion: 'bow', durationMs: 1200, cooldownMs: 1900 },
];

/** Lookup map from emote id to its definition. */
export const EMOTE_BY_ID: ReadonlyMap<EmoteId, EmoteDef> = new Map(
  EMOTES.map((emote): [EmoteId, EmoteDef] => [emote.id, emote]),
);

/** Returns how long an emote lasts in milliseconds, or 1800 for unknown ids. */
export function emoteDuration(id: EmoteId): number {
  return EMOTE_BY_ID.get(id)?.durationMs ?? 1800;
}

/** Returns the motion for an emote, or hop for unknown ids. */
export function emoteMotion(id: EmoteId): EmoteDef['motion'] {
  return EMOTE_BY_ID.get(id)?.motion ?? 'hop';
}

/** Returns the emotes that belong to one group in catalogue order. */
export function emotesInGroup(group: EmoteDef['group']): readonly EmoteDef[] {
  return EMOTES.filter((emote) => emote.group === group);
}

/** Tracks when each emote was last sent and the recent emote send times. */
export interface Cooldowns {
  last: Record<EmoteId, number>;
  recent: number[];
}

/** Returns an empty cooldown state. */
export function emptyCooldowns(): Cooldowns {
  return { last: {}, recent: [] };
}

const COOLDOWN_WINDOW_MS = 10_000;
const COOLDOWN_WINDOW_LIMIT = 4;

/** Checks whether an emote may be sent now, returning a wait time in milliseconds when it may not. */
export function canEmote(c: Cooldowns, id: EmoteId, now: number): { ok: true } | { ok: false; waitMs: number } {
  let waitMs = 0;
  const def = EMOTE_BY_ID.get(id);
  const cooldownMs = def?.cooldownMs ?? 0;
  const lastUsed = c.last[id];
  if (cooldownMs > 0 && lastUsed !== undefined) {
    const remaining = cooldownMs - (now - lastUsed);
    if (remaining > 0) {
      waitMs = Math.max(waitMs, remaining);
    }
  }
  const recent = c.recent.filter((t) => now - t < COOLDOWN_WINDOW_MS);
  if (recent.length >= COOLDOWN_WINDOW_LIMIT) {
    const oldest = recent.reduce((min, t) => Math.min(min, t));
    waitMs = Math.max(waitMs, Math.max(0, oldest + COOLDOWN_WINDOW_MS - now));
  }
  return waitMs > 0 ? { ok: false, waitMs } : { ok: true };
}

/** Returns a new cooldown state that records an emote send and prunes old recent times. */
export function noteEmote(c: Cooldowns, id: EmoteId, now: number): Cooldowns {
  return {
    last: { ...c.last, [id]: now },
    recent: [...c.recent, now].filter((t) => now - t < COOLDOWN_WINDOW_MS),
  };
}

/** The minimum gap in milliseconds between accepted avatar move commands. */
export const MOVE_MIN_GAP_MS = 250;

/** Returns true when enough time has passed since the last accepted avatar move. */
export function canMove(lastMoveAt: number | null, now: number): boolean {
  return lastMoveAt === null || now - lastMoveAt >= MOVE_MIN_GAP_MS;
}
