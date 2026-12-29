export function fakeRequests(
  userFile: string,
  save: (state: object) => void,
  interrupt: () => void,
): Record<string, (state: object, params: object) => unknown>;
