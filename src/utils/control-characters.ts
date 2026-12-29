/**
 * Control characters as `\uXXXX`: an imported file's text is shown, never sent
 * to the terminal as escape sequences, and hidden characters stay visible.
 */
export function escapeControlCharacters(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
