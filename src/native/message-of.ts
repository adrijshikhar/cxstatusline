/**
 * An error's message and nothing else: any other thrown value could hold what Codex sent or what
 * is in the environment, so only its type is named. It must not throw: it serves those who report.
 */
export function messageOf(error: unknown): string {
  try {
    return error instanceof Error ? String(error.message) : `non-Error ${typeof error}`;
  } catch {
    return "error with an unreadable message";
  }
}
