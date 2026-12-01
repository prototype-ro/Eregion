"use client";

import { CHARACTER_NOTES, characterGroups } from "@/lib/lotrCharacters";
import type { ProxyLibraryCharacter } from "@/lib/types";

const LIBRARY = "Deck library (locked designs)";

interface Props {
  race: string;
  character: string;
  library: ProxyLibraryCharacter[];
  onChange: (race: string, character: string) => void;
}

const select =
  "min-h-9 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink disabled:opacity-50 [@media(pointer:coarse)]:min-h-11";

/** Pick a race, then a character of that race, for the card to show. The deck's library comes first: those have a locked design. */
export function CharacterPicker({ race, character, library, onChange }: Props) {
  const groups = characterGroups(library);
  const current = groups.find((group) => group.race === race);
  const note = character ? CHARACTER_NOTES[character] : undefined;
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Race</span>
        <select value={race} onChange={(event) => onChange(event.target.value, "")} className={select}>
          <option value="">Let the deck decide</option>
          {groups.map((group) => (
            <option key={group.race} value={group.race}>
              {group.race}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Character</span>
        <select value={character} disabled={!current} onChange={(event) => onChange(race, event.target.value)} className={select}>
          <option value="">{current ? "Any of them" : "Pick a race first"}</option>
          {current?.characters.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {note && <p className="col-span-2 -mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** The race to send for a pick: a library pick sends the race saved with it, not the library group's name. */
export function raceFor(race: string, character: string, library: ProxyLibraryCharacter[]): string | undefined {
  if (race !== LIBRARY) return race || undefined;
  return library.find((entry) => entry.name === character)?.race ?? undefined;
}
