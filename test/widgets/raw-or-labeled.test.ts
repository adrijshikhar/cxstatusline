import { describe, expect, it } from 'bun:test';
import type { WidgetItem } from '../../src/types/Widget';
import {
    clearLabel,
    formatRawOrLabeledValue,
    getLabelModifierText,
    setLabel
} from '../../src/widgets/shared/raw-or-labeled';

function makeItem(overrides: Partial<WidgetItem> = {}): WidgetItem {
    return { id: '1', type: 'model', ...overrides };
}

describe('formatRawOrLabeledValue', () => {
    it('prepends the default label', () => {
        expect(formatRawOrLabeledValue(makeItem(), 'Model: ', 'Opus')).toBe('Model: Opus');
    });

    it('prepends the label override verbatim', () => {
        expect(formatRawOrLabeledValue(makeItem({ metadata: { label: 'M ' } }), 'Model: ', 'Opus')).toBe('M Opus');
    });

    it('treats an empty override as no label', () => {
        expect(formatRawOrLabeledValue(makeItem({ metadata: { label: '' } }), 'Model: ', 'Opus')).toBe('Opus');
    });

    it('ignores the override in raw value mode', () => {
        expect(formatRawOrLabeledValue(makeItem({ rawValue: true, metadata: { label: 'M ' } }), 'Model: ', 'Opus')).toBe('Opus');
    });
});

describe('setLabel and clearLabel', () => {
    it('store any override, an empty one too, and take it away again', () => {
        const other = makeItem({ metadata: { hide: 'zero' } });
        expect(setLabel(other, 'M ').metadata).toEqual({ hide: 'zero', label: 'M ' });
        expect(setLabel(makeItem(), '').metadata).toEqual({ label: '' });
        expect(clearLabel(setLabel(other, 'M '))).toEqual(other);
        expect(clearLabel(setLabel(makeItem(), 'M ')).metadata).toBeUndefined();
    });
});

describe('getLabelModifierText', () => {
    it('quotes an override so trailing spaces are visible', () => {
        expect(getLabelModifierText(makeItem({ metadata: { label: 'M ' } }))).toBe('(label: "M ")');
        expect(getLabelModifierText(makeItem())).toBeUndefined();
    });

    it('escapes quotes inside the override', () => {
        expect(getLabelModifierText(makeItem({ metadata: { label: 'a" b' } }))).toBe('(label: "a\\" b")');
    });
});
