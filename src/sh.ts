/** Single-quote a string for POSIX `sh`. */
export const sq = (s: string): string => `'${s.replace(/'/g, `'"'"'`)}'`;

/** A path as part of a command the user can paste. */
export const word = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : sq(path));
