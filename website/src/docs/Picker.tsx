import { Combobox } from "@base-ui/react/combobox";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

export interface Choice {
  value: string;
  label: string;
  /** Shown next to the name. */
  sample?: ReactNode;
  /** It is also found by these, which are not shown. Asked for when the list is opened. */
  words?(): string;
}
export interface ChoiceGroup { label: string; items: readonly Choice[] }

/** One of a few. */
export function PickOne({ label, value, choices, onChoose }: { label: string; value: string; choices: readonly Choice[]; onChoose(value: string): void }): ReactNode {
  return (
    <Select.Root items={choices} value={value} onValueChange={(next) => next !== null && onChoose(next)}>
      <span className="pk">
        <Select.Label className="pk-label">{label}</Select.Label>
        <Select.Trigger className="pk-trigger"><Select.Value /><Select.Icon><ChevronDown size={16} aria-hidden /></Select.Icon></Select.Trigger>
      </span>
      <Select.Portal>
        <Select.Positioner className="pk-positioner" alignItemWithTrigger={false} align="start" sideOffset={6}>
          <Select.Popup className="pk-popup">
            <Select.List className="pk-list">
              {choices.map((choice) => (
                <Select.Item key={choice.value} value={choice.value} className="pk-item">
                  <Select.ItemIndicator className="pk-check"><Check size={15} aria-hidden /></Select.ItemIndicator>
                  <Select.ItemText className="pk-name">{choice.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/** The header stays at the top of the page and covers this much of it. */
export const HEADER_PX = 80;
/** Below its button, a list needs this much for its search field and a few entries. */
const ROOM_PX = 280;

/** One of many, found by typing. */
export function PickFrom({ label, value, groups, defaultOpen, nothing = "Nothing found.", onChoose }: { label: string; value: string; groups: readonly ChoiceGroup[]; defaultOpen?: boolean; nothing?: string; onChoose(value: string): void }): ReactNode {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const field = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // It opens downwards, so that it does not cover what it changes. With too little room, the page moves up.
  useEffect(() => {
    if (!open) return;
    const { top, bottom } = trigger.current!.getBoundingClientRect();
    // Never so far that the button goes behind the header.
    const missing = Math.min(ROOM_PX - (innerHeight - bottom), top - HEADER_PX);
    if (missing > 0) scrollBy({ top: missing, behavior: "instant" });
  }, [open]);
  const chosen = groups.flatMap(({ items }) => items).find((choice) => choice.value === value) ?? null;
  const [query, setQuery] = useState("");
  const typed = query.trim().toLowerCase();
  // Only a list with words of its own is searched here. Whole words come first, those of the name before the others:
  // "india" means India before it means Indiana. Then parts of words, again the name first.
  const byWords = groups.some(({ items }) => items.some((choice) => choice.words));
  /** Lower comes first. Five is not found. */
  const rank = (choice: Choice): number => {
    const [name, more] = [choice.label, choice.words?.() ?? ""].map((text) => ` ${text.toLowerCase().replace(/[/_]+/g, " ")} `) as [string, string];
    const found = [name.includes(` ${typed} `), more.includes(` ${typed} `), name.includes(typed) || choice.label.toLowerCase().includes(typed), more.includes(typed)].indexOf(true);
    return found < 0 ? 5 : found;
  };
  // Once when it opens, so that typing does not wait for them.
  useEffect(() => { if (open) for (const { items } of groups) for (const choice of items) choice.words?.(); }, [open]);
  const listed = byWords && typed ? groups.map((group) => ({ ...group, items: [...group.items].sort((a, b) => rank(a) - rank(b)) })) : groups;
  return (
    <Combobox.Root items={listed} {...(byWords && { onInputValueChange: setQuery, filter: (choice: Choice) => rank(choice) < 5 })} autoHighlight value={chosen} open={open} onOpenChange={setOpen} onValueChange={(next) => next && onChoose(next.value)} isItemEqualToValue={(a: Choice, b: Choice) => a.value === b.value}>
      <Combobox.Trigger ref={trigger} className="pk-trigger" aria-label={chosen ? `${label}: ${chosen.label}` : label}
        onKeyDown={(event) => {
          // On its own, a letter would choose the first match at once. Here it starts the search: the field has the
          // focus before the browser writes the letter, so this one and all that follow arrive there.
          if (event.key.length !== 1 || event.key === " " || event.metaKey || event.ctrlKey || event.altKey) return;
          event.preventBaseUIHandler();
          flushSync(() => setOpen(true));
          field.current?.focus();
        }}>
        <Combobox.Value placeholder={label} /><Combobox.Icon><ChevronDown size={16} aria-hidden /></Combobox.Icon>
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner className="pk-positioner" align="start" sideOffset={6} collisionAvoidance={{ side: "none", align: "shift", fallbackAxisSide: "none" }}>
          <Combobox.Popup className="pk-popup pk-wide" aria-label={label}>
            <div className="pk-search"><Search size={15} aria-hidden /><Combobox.Input ref={field} placeholder="Search" aria-label={`Search: ${label}`} /></div>
            <Combobox.Empty className="pk-empty">{nothing}</Combobox.Empty>
            <Combobox.List className="pk-list">
              {(group: ChoiceGroup) => (
                <Combobox.Group key={group.label} items={[...group.items]}>
                  {group.label && <Combobox.GroupLabel className="pk-group">{group.label}</Combobox.GroupLabel>}
                  <Combobox.Collection>
                    {(choice: Choice) => (
                      <Combobox.Item key={choice.value} value={choice} className="pk-item">
                        <Combobox.ItemIndicator className="pk-check"><Check size={15} aria-hidden /></Combobox.ItemIndicator>
                        <span className="pk-name">{choice.label}</span>
                        {choice.sample && <span className="pk-sample" aria-hidden>{choice.sample}</span>}
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
