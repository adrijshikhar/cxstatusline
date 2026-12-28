import { Combobox } from "@base-ui/react/combobox";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { useState, type ReactNode } from "react";

export interface Choice {
  value: string;
  label: string;
  /** Shown next to the name. */
  sample?: ReactNode;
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

/** One of many, found by typing. Without a `value` it is a list to add from. */
export function PickFrom({ label, value, groups, defaultOpen, nothing = "Nothing found.", onChoose }: { label: string; value?: string; groups: readonly ChoiceGroup[]; defaultOpen?: boolean; nothing?: string; onChoose(value: string): void }): ReactNode {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const [typed, setTyped] = useState("");
  const chosen = groups.flatMap(({ items }) => items).find((choice) => choice.value === value) ?? null;
  return (
    <Combobox.Root items={groups} autoHighlight value={chosen} open={open} onOpenChange={setOpen} inputValue={typed} onInputValueChange={setTyped} onValueChange={(next) => next && onChoose(next.value)} isItemEqualToValue={(a: Choice, b: Choice) => a.value === b.value}>
      <Combobox.Trigger className={value === undefined ? "pk-trigger pk-add" : "pk-trigger"} aria-label={chosen ? `${label}: ${chosen.label}` : label}
        onKeyDown={(event) => {
          // The search field gets the focus a moment after the list opens. Until then its keys arrive here.
          if (event.key === "Backspace") setTyped((before) => before.slice(0, -1));
          // On its own, a letter would choose the first match at once. Here it starts the search.
          if (event.key.length !== 1 || event.key === " " || event.metaKey || event.ctrlKey || event.altKey) return;
          event.preventBaseUIHandler();
          event.preventDefault();
          setOpen(true);
          setTyped((before) => before + event.key);
        }}>
        {value === undefined && <Plus size={16} aria-hidden />}<Combobox.Value placeholder={label} />{value !== undefined && <Combobox.Icon><ChevronDown size={16} aria-hidden /></Combobox.Icon>}
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner className="pk-positioner" align="start" sideOffset={6}>
          <Combobox.Popup className="pk-popup pk-wide" aria-label={label}>
            <div className="pk-search"><Search size={15} aria-hidden /><Combobox.Input placeholder="Search" aria-label={`Search: ${label}`} /></div>
            <Combobox.Empty className="pk-empty">{nothing}</Combobox.Empty>
            <Combobox.List className="pk-list">
              {(group: ChoiceGroup) => (
                <Combobox.Group key={group.label} items={[...group.items]}>
                  {group.label && <Combobox.GroupLabel className="pk-group">{group.label}</Combobox.GroupLabel>}
                  <Combobox.Collection>
                    {(choice: Choice) => (
                      <Combobox.Item key={choice.value} value={choice} className="pk-item">
                        {value !== undefined && <Combobox.ItemIndicator className="pk-check"><Check size={15} aria-hidden /></Combobox.ItemIndicator>}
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
