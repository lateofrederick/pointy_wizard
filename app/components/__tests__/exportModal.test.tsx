/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ExportModal } from '../shell/ExportModal';
import { emitWithLayout, extractLayoutComment, parse, setNodePosition, events } from '../../lib/pointy';
import { sampleDocument } from '../../lib/sampleDocument';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('layoutComment round-trip', () => {
  it('embeds canonical node coordinates in # @pointy-layout and restores them on parse()', () => {
    const initial = parse('# demo.pointy\nExtract -> Transform -> Load\n');
    const [e1, e2, e3] = events(initial.chain);
    let positioned = setNodePosition(initial, e1.id, { x: 42, y: 110 });
    positioned = setNodePosition(positioned, e2.id, { x: 355, y: 240 });
    positioned = setNodePosition(positioned, e3.id, { x: 680, y: 110 });

    const exported = emitWithLayout(positioned, { includeLayout: true });
    expect(exported).toContain('# @pointy-layout:');

    // Re-parsing restores the exact layout automatically
    const reparsed = parse(exported);
    expect(reparsed.layout[e1.id]).toEqual({ x: 42, y: 110 });
    expect(reparsed.layout[e2.id]).toEqual({ x: 355, y: 240 });
    expect(reparsed.layout[e3.id]).toEqual({ x: 680, y: 110 });
  });

  it('omits # @pointy-layout when includeLayout is false', () => {
    const exported = emitWithLayout(sampleDocument, { includeLayout: false });
    expect(exported).not.toContain('@pointy-layout');
    expect(extractLayoutComment(exported)).toEqual({});
  });

  it('safely ignores malformed @pointy-layout comments', () => {
    expect(extractLayoutComment('# @pointy-layout: {not-valid-json\nA -> B\n')).toEqual({});
  });
});

describe('ExportModal', () => {
  it('renders live .pointy preview, toggles layout comment, and downloads cleanly', () => {
    const onClose = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:mock-pointy');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, writable: true });

    // Prevent jsdom navigation warning from programmatic anchor click
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<ExportModal doc={sampleDocument} diagnostics={[]} onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Export .pointy pipeline' });
    expect(within(dialog).getByText('my-etl-pipeline.pointy')).toBeDefined();
    expect(dialog.textContent).toContain('@pointy-layout');

    // Toggle layout comment off -> preview updates immediately
    const checkbox = within(dialog).getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(dialog.textContent).not.toContain('occ_hub__RestApiExtract_0');

    // Trigger download
    fireEvent.click(within(dialog).getByRole('button', { name: /Download \.pointy/ }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-pointy');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
