import {
  Box,
  Text,
  useInput,
} from "ink";
import React, { useState } from "react";

import type { FlexMode } from "../../types/FlexMode";
import {
  DEFAULT_SETTINGS,
  type Settings,
} from "../../types/Settings";
import { useTextDraft } from "../../widgets/shared/text-cursor";
import { shouldInsertInput } from "../../utils/input-guards";

import {
  List,
  type ListEntry,
} from "./List";

export const TERMINAL_WIDTH_OPTIONS: FlexMode[] = ["full", "full-minus-40", "full-until-compact"];

export function getTerminalWidthSelectionIndex(selectedOption: FlexMode): number {
  const selectedIndex = TERMINAL_WIDTH_OPTIONS.indexOf(selectedOption);

  return selectedIndex >= 0 ? selectedIndex : 0;
}

export function validateCompactThresholdInput(value: string): string | null {
  const parsedValue = Number.parseInt(value, 10);

  if (Number.isNaN(parsedValue)) {
    return "Please enter a valid number";
  }

  if (parsedValue < 1 || parsedValue > 99) {
    return `Value must be between 1 and 99 (you entered ${parsedValue})`;
  }

  return null;
}

export function buildTerminalWidthItems(
  selectedOption: FlexMode,
  compactThreshold: number
): ListEntry<FlexMode>[] {
  const getSublabel = (option: FlexMode): string | undefined => {
    if (option === selectedOption) {
      return "(active)";
    }
    return option === DEFAULT_SETTINGS.flexMode ? "(default)" : undefined;
  };

  return [
    {
      value: "full",
      label: "Full width always",
      sublabel: getSublabel("full"),
      description: "Uses the whole row. With the Terminal Width widget in the layout, long rows are cut 6 columns early.",
    },
    {
      value: "full-minus-40",
      label: "Full width minus 40",
      sublabel: getSublabel("full-minus-40"),
      description: "Leaves 40 columns free on the right.",
    },
    {
      value: "full-until-compact",
      label: "Full width until compact",
      sublabel: selectedOption === "full-until-compact"
        ? `(threshold ${compactThreshold}%, active)`
        : DEFAULT_SETTINGS.flexMode === "full-until-compact"
          ? `(threshold ${compactThreshold}%, default)`
          : `(threshold ${compactThreshold}%)`,
      description: `Uses the row up to its last 6 columns, and leaves 40 columns free once ${compactThreshold}% of the context is used.`,
    },
  ];
}

export interface TerminalWidthMenuProps {
  settings: Settings;
  onUpdate: (settings: Settings) => void;
  onBack: () => void;
}

export const TerminalWidthMenu: React.FC<TerminalWidthMenuProps> = ({
  settings,
  onUpdate,
  onBack,
}) => {
  const [selectedOption, setSelectedOption] = useState<FlexMode>(settings.flexMode);
  const [compactThreshold, setCompactThreshold] = useState(settings.compactThreshold);
  const [editingThreshold, setEditingThreshold] = useState(false);
  const [thresholdInput, setThresholdInput] = useState(String(settings.compactThreshold));
  useTextDraft(editingThreshold && thresholdInput !== String(compactThreshold));
  const [validationError, setValidationError] = useState<string | null>(null);

  useInput((input, key) => {
    if (editingThreshold) {
      if (key.return) {
        const error = validateCompactThresholdInput(thresholdInput);

        if (error) {
          setValidationError(error);
        } else {
          const value = Number(thresholdInput);
          setSelectedOption("full-until-compact");
          setCompactThreshold(value);

          const updatedSettings = {
            ...settings,
            flexMode: "full-until-compact" as const,
            compactThreshold: value,
          };
          onUpdate(updatedSettings);
          setEditingThreshold(false);
          setValidationError(null);
        }
      } else if (key.escape) {
        setThresholdInput(String(compactThreshold));
        setEditingThreshold(false);
        setValidationError(null);
      } else if (key.backspace) {
        setThresholdInput(thresholdInput.slice(0, -1));
        setValidationError(null);
      } else if (key.delete) {
        // For simple number inputs, forward delete does nothing since there's no cursor position
      } else if (shouldInsertInput(input, key) && /^\d+$/.test(input)) {
        const newValue = thresholdInput + input;
        if (newValue.length <= 2) {
          setThresholdInput(newValue);
          setValidationError(null);
        }
      }
      return;
    }

    if (key.escape) {
      onBack();
    }
  });

  return (
    <Box flexDirection="column">
      <Text bold>Terminal Width</Text>
      <Text>Where long rows are cut, and how far flex separators push widgets to the right.</Text>
      <Text dimColor wrap="wrap">Codex does not tell the footer how wide it is. The last two modes look it up from your codex process; when that finds nothing, the whole row is used.</Text>

      {editingThreshold ? (
        <Box marginTop={1} flexDirection="column">
          <Text>
            Enter compact threshold (1-99):
            {" "}
            {thresholdInput}
            %
          </Text>
          {validationError ? (
            <Text color="red">{validationError}</Text>
          ) : (
            <Text dimColor>Press Enter to confirm, ESC to cancel</Text>
          )}
        </Box>
      ) : (
        <List
          marginTop={1}
          items={buildTerminalWidthItems(selectedOption, compactThreshold)}
          initialSelection={getTerminalWidthSelectionIndex(selectedOption)}
          onSelect={(value) => {
            if (value === "back") {
              onBack();
              return;
            }

            // Takes effect once its threshold is confirmed.
            if (value === "full-until-compact") {
              setEditingThreshold(true);
              return;
            }

            setSelectedOption(value);

            const updatedSettings = {
              ...settings,
              flexMode: value,
              compactThreshold,
            };
            onUpdate(updatedSettings);
          }}
          showBackButton={true}
        />
      )}
    </Box>
  );
};
