import { z } from "zod";
import { ColorLevelSchema } from "./ColorLevel";
import { FlexModeSchema } from "./FlexMode";
import { GlobalNumberFormatSchema } from "./NumberFormat";
import { PowerlineConfigSchema } from "./PowerlineConfig";
import { WidgetItemSchema } from "./Widget";
import defaultSettings from "../default-settings.json" with { type: "json" };

export const CURRENT_VERSION = 3;

export const DefaultPaddingSideSchema = z.enum(["both", "left", "right"]);
export type DefaultPaddingSide = z.infer<typeof DefaultPaddingSideSchema>;

const LinesSchema = z.array(z.array(WidgetItemSchema)).min(1).max(3);

export const SettingsSchema = z.object({
  version: z.literal(CURRENT_VERSION).default(CURRENT_VERSION),
  lines: LinesSchema.default(LinesSchema.parse(defaultSettings.lines)),
  flexMode: FlexModeSchema.default("full"),
  compactThreshold: z.number().min(1).max(99).default(60),
  colorLevel: ColorLevelSchema.default(2),
  defaultSeparator: z.string().optional(),
  defaultPadding: z.string().optional(),
  defaultPaddingSide: DefaultPaddingSideSchema.default("both"),
  inheritSeparatorColors: z.boolean().default(false),
  overrideBackgroundColor: z.string().optional(),
  overrideForegroundColor: z.string().optional(),
  globalBold: z.boolean().default(false),
  terminalWidthCacheTtlSeconds: z.number().min(0).max(300).default(5),
  minimalistMode: z.boolean().default(false),
  numberFormat: GlobalNumberFormatSchema.optional(),
  powerline: PowerlineConfigSchema.default({
    enabled: false,
    separators: ["\uE0B0"],
    separatorInvertBackground: [false],
    startCaps: [],
    endCaps: [],
    autoAlign: false,
    continueThemeAcrossLines: false,
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;
/** What a new user sees, and what the website shows: one file for both. */
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse(defaultSettings);
