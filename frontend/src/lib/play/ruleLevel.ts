/** The table's rule level for actions by hand (manual mode), as the lobby carries it. Pure, for the tests. */
export type RuleLevel = "strict" | "relaxed" | "free";
export const RULE_LEVELS: readonly RuleLevel[] = ["strict", "relaxed", "free"];
/** What a new lobby plays by. */
export const DEFAULT_RULE_LEVEL: RuleLevel = "relaxed";
/** A lobby from an API older than the rule level (or a value this build does not know) plays strict, as the bridge does. */
export const ruleLevelOf = (lobby: { ruleLevel?: RuleLevel }): RuleLevel => (lobby.ruleLevel && RULE_LEVELS.includes(lobby.ruleLevel) ? lobby.ruleLevel : "strict");
