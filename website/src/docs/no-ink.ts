/** Stands in for Ink while pages are built. They need what a widget writes, never the fields it draws in a terminal. */
const nothing = () => undefined;
export { nothing as Box, nothing as Newline, nothing as Spacer, nothing as Static, nothing as Text, nothing as Transform };
export { nothing as render, nothing as useApp, nothing as useFocus, nothing as useInput, nothing as useStdin, nothing as useStdout };
