/** Names that are two words, though the theme's key is one. */
const OWN: Record<string, string> = { onedark: "One Dark", tokyonight: "Tokyo Night" };

export const themeName = (theme: string): string => OWN[theme] ?? theme.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) => (dash ? " " : "") + letter.toUpperCase());
