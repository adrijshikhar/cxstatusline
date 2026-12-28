import { Box, Text } from "ink";
import React from "react";
import type { Settings } from "../../types/Settings";
import { PREVIEW_CONTEXT } from "../../utils/preview-context";
import { renderStatusLines } from "../../utils/renderer";

export interface StatusLinePreviewProps {
  settings: Settings;
  terminalWidth: number;
}

export function StatusLinePreview({ settings, terminalWidth }: StatusLinePreviewProps): React.JSX.Element {
  const rows = renderStatusLines(settings, { ...PREVIEW_CONTEXT, isPreview: true, terminalWidth });
  return <Box flexDirection="column">{rows.map((row, i) => <Text key={i}>{row}</Text>)}</Box>;
}
