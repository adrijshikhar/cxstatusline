import { Box, Text, useInput } from "ink";
import React, { useEffect, useState } from "react";
import type { PowerlineConfig } from "../../types/PowerlineConfig";
import type { Settings } from "../../types/Settings";
import { checkPowerlineFonts, checkPowerlineFontsAsync, getPowerlineStatusMessage, installPowerlineFonts, type PowerlineFontStatus } from "../../utils/powerline";
import { buildEnabledPowerlineSettings } from "../../utils/powerline-settings";
import { getPlainInput } from "../../utils/input-guards";
import { ConfirmDialog } from "./ConfirmDialog";
import { List, type ListEntry } from "./List";
import { PowerlineSeparatorEditor, type PowerlineEditorMode } from "./PowerlineSeparatorEditor";
import { PowerlineThemeSelector } from "./PowerlineThemeSelector";

type PowerlineMenuValue = PowerlineEditorMode | "themes";
type Screen = "menu" | PowerlineMenuValue;

const SEPARATORS = [
  { char: "\uE0B0", name: "Triangle Right" }, { char: "\uE0B2", name: "Triangle Left" },
  { char: "\uE0B4", name: "Round Right" }, { char: "\uE0B6", name: "Round Left" },
];
const CAPS = {
  start: [
    { char: "\uE0B2", name: "Triangle" }, { char: "\uE0B6", name: "Round" },
    { char: "\uE0BA", name: "Lower Triangle" }, { char: "\uE0BE", name: "Diagonal" },
  ],
  end: [
    { char: "\uE0B0", name: "Triangle" }, { char: "\uE0B4", name: "Round" },
    { char: "\uE0B8", name: "Lower Triangle" }, { char: "\uE0BC", name: "Diagonal" },
  ],
};

function display(chars: readonly string[], presets: readonly { char: string; name: string }[]): string {
  if (!chars.length) return "none";
  if (chars.length > 1) return "multiple";
  const char = chars[0] ?? "";
  const preset = presets.find((entry) => entry.char === char);
  return preset ? `${char} - ${preset.name}` : `${char} - Custom`;
}

export function getSeparatorDisplay(powerline: PowerlineConfig): string {
  return display(powerline.separators, SEPARATORS);
}

export function getCapDisplay(powerline: PowerlineConfig, side: "start" | "end"): string {
  return display(side === "start" ? powerline.startCaps : powerline.endCaps, CAPS[side]);
}

export function getThemeDisplay(powerline: PowerlineConfig): string {
  const theme = powerline.theme;
  return !theme || theme === "custom" ? "Custom" : theme.charAt(0).toUpperCase() + theme.slice(1);
}

export function buildPowerlineSetupMenuItems(powerline: PowerlineConfig): ListEntry<PowerlineMenuValue>[] {
  const disabled = !powerline.enabled;
  return [
    { label: "Separator", sublabel: `(${getSeparatorDisplay(powerline)})`, value: "separator", disabled, description: "Choose the glyph between Powerline segments." },
    { label: "Start Cap", sublabel: `(${getCapDisplay(powerline, "start")})`, value: "startCap", disabled, description: "Configure the glyph at the start of each row." },
    { label: "End Cap", sublabel: `(${getCapDisplay(powerline, "end")})`, value: "endCap", disabled, description: "Configure the glyph at the end of each row." },
    { label: "Themes", sublabel: `(${getThemeDisplay(powerline)})`, value: "themes", disabled, description: "Preview built-in Powerline themes." },
  ];
}

export interface PowerlineSetupProps {
  settings: Settings;
  onUpdate: (settings: Settings) => void;
  onBack: () => void;
}

/** Adapted from ccstatusline. */
export function PowerlineSetup({ settings, onUpdate, onBack }: PowerlineSetupProps): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>("menu");
  const [selected, setSelected] = useState(0);
  const [confirmEnable, setConfirmEnable] = useState(false);
  const browserRuntime = process.env.CXSTATUSLINE_WEB === "1";
  const [font, setFont] = useState<PowerlineFontStatus>(() => browserRuntime ? { installed: false } : checkPowerlineFonts());
  const [fontInstall, setFontInstall] = useState<"ask" | "running" | { success: boolean; message: string } | null>(null);
  const powerline = settings.powerline;
  const manualSeparators = settings.lines.some((line) => line.some((item) => item.type === "separator"));

  useEffect(() => {
    let current = true;
    if (!browserRuntime) void checkPowerlineFontsAsync().then((status) => { if (current) setFont(status); });
    return () => { current = false; };
  }, [browserRuntime, fontInstall]);

  useEffect(() => {
    if (fontInstall !== "running") return;
    // The installation blocks, so the screen has to say so first.
    const timer = setTimeout(() => void installPowerlineFonts().then(setFontInstall), 50);
    return () => clearTimeout(timer);
  }, [fontInstall]);

  useInput((input, key) => {
    if (fontInstall) {
      if (typeof fontInstall === "object") setFontInstall(null);
      return;
    }
    if (confirmEnable || screen !== "menu") return;
    const shortcut = getPlainInput(input, key);
    if (key.escape) onBack();
    else if (shortcut.toLowerCase() === "i" && !browserRuntime) setFontInstall("ask");
    else if (shortcut.toLowerCase() === "t") {
      if (powerline.enabled) onUpdate({ ...settings, powerline: { ...powerline, enabled: false } });
      else if (manualSeparators) setConfirmEnable(true);
      else onUpdate(buildEnabledPowerlineSettings(settings));
    } else if (shortcut.toLowerCase() === "a" && powerline.enabled) {
      onUpdate({ ...settings, powerline: { ...powerline, autoAlign: !powerline.autoAlign } });
    } else if (shortcut.toLowerCase() === "c" && powerline.enabled) {
      onUpdate({ ...settings, powerline: { ...powerline, continueThemeAcrossLines: !powerline.continueThemeAcrossLines } });
    }
  });

  if (screen === "separator" || screen === "startCap" || screen === "endCap") {
    return <PowerlineSeparatorEditor settings={settings} mode={screen} onUpdate={onUpdate} onBack={() => setScreen("menu")} />;
  }
  if (screen === "themes") return <PowerlineThemeSelector settings={settings} onUpdate={onUpdate} onBack={() => setScreen("menu")} />;
  if (confirmEnable) {
    return (
      <Box flexDirection="column">
        <Text color="yellow">Powerline mode uses its own separator system.</Text>
        <Text dimColor>Your existing manual separators will stay in this configuration but won't be shown while Powerline is enabled.</Text>
        <Text>Continue?</Text>
        <ConfirmDialog inline onConfirm={() => { onUpdate(buildEnabledPowerlineSettings(settings)); setConfirmEnable(false); }} onCancel={() => setConfirmEnable(false)} />
      </Box>
    );
  }

  if (fontInstall === "ask") {
    return (
      <Box flexDirection="column">
        <Text bold>Install Powerline fonts?</Text>
        <Text>Downloads the 136 font files of https://github.com/powerline/fonts with Git (28 MB), and runs its install.sh. That copies them to your own font folder.</Text>
        <Text dimColor>Afterwards, restart your terminal and choose one of them in its settings, such as "Meslo LG S for Powerline".</Text>
        <Text dimColor>They have the triangle shapes. Round and diagonal ones need a Nerd Font: https://www.nerdfonts.com</Text>
        <ConfirmDialog inline onConfirm={() => setFontInstall("running")} onCancel={() => setFontInstall(null)} />
      </Box>
    );
  }
  if (fontInstall === "running") return <Text color="yellow">Installing Powerline fonts. This can take a minute.</Text>;
  if (fontInstall) {
    return (
      <Box flexDirection="column">
        <Text color={fontInstall.success ? "green" : "red"}>{fontInstall.message}</Text>
        <Text dimColor>Press any key to continue.</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Text bold>Powerline Setup</Text>
      {browserRuntime
        ? <Text dimColor>Font detection: unavailable in browser (the browser terminal decides glyph rendering)</Text>
        : <Text color={font.installed ? "green" : "yellow"}>{getPowerlineStatusMessage(font)}<Text dimColor> — press (i) to install{font.installed ? " more" : ""}; choose the font in your terminal's settings</Text></Text>}
      <Text>Powerline Mode: <Text color={powerline.enabled ? "green" : "red"}>{powerline.enabled ? "Enabled" : "Disabled"}</Text><Text dimColor> — press (t) to toggle</Text></Text>
      {powerline.enabled && <>
        <Text>Align Widgets: <Text color={powerline.autoAlign ? "green" : "red"}>{powerline.autoAlign ? "Enabled" : "Disabled"}</Text><Text dimColor> — press (a) to toggle</Text></Text>
        <Text>Continue Theme: <Text color={powerline.continueThemeAcrossLines ? "green" : "red"}>{powerline.continueThemeAcrossLines ? "Enabled" : "Disabled"}</Text><Text dimColor> — press (c) to toggle</Text></Text>
      </>}
      {!powerline.enabled && <Text dimColor>Enable Powerline mode to configure separators, caps, and themes.</Text>}
      <List
        marginTop={1}
        items={buildPowerlineSetupMenuItems(powerline)}
        initialSelection={selected}
        onSelectionChange={(_, index) => setSelected(index)}
        onSelect={(value) => { if (value === "back") onBack(); else setScreen(value); }}
        showBackButton
      />
    </Box>
  );
}
