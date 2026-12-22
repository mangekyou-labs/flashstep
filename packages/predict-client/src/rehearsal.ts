/**
 * How a rehearsal market says what it is, shared by the keeper that names it and the browser that reads it.
 * The market's name on chain carries a marker, so the label holds when the Streamer service is down or out of date.
 */

/** Starts a rehearsal market's name on chain. No ticker can hold a colon or a space, so no ordinary name starts with it. */
const REHEARSAL_MARKER = "Rehearsal: ";

/** Predict takes 1 to 64 bytes; the longest name here is 41 (a 17 character ticker, 15 min, with the marker). */
export const upOrDownName = (a: { coin: string; windowMin: number; rehearsal?: boolean }): string =>
  `${a.rehearsal ? REHEARSAL_MARKER : ""}${a.coin} Up in ${a.windowMin} min`;
export const isRehearsalName = (name: string): boolean => name.startsWith(REHEARSAL_MARKER);
/** The name to show next to the rehearsal label, which already says what the marker does. */
export const withoutRehearsalMarker = (name: string): string => isRehearsalName(name) ? name.slice(REHEARSAL_MARKER.length) : name;

const SYNTHETIC_PREFIX = "synthetic-";
/** A synthetic Streamer's id: one for each coin. No Stream's id starts this way. */
export const syntheticId = (mint: string): string => `${SYNTHETIC_PREFIX}${mint}`;
export const isSyntheticId = (id: string): boolean => id.startsWith(SYNTHETIC_PREFIX);
export const syntheticIdMint = (id: string): string => id.slice(SYNTHETIC_PREFIX.length);
