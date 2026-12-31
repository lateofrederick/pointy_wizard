/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { ReactFlowProvider } from 'reactflow';
import { useDocumentHistory } from '../useDocumentHistory';
import { usePointyDocument, type PointyDocumentStore } from '../usePointyDocument';
import { canvasClipboard, isTypingTarget } from '../../components/canvas/clipboard';
import { Canvas } from '../../components/canvas/Canvas';
import type { EventRef, PointyDocument } from '../../types/pointy';

const emptyDoc: PointyDocument = {
  name: 'test-doc',
  directives: { version: '1.2.0' },
  variables: [],
  chain: null,
  staged: [],
  layout: {},
  definitions: {},
  sources: [],
};

const sampleEvent: EventRef = {
  id: 'evt-1',
  name: 'FetchUser',
  namespace: 'local',
  attributes: [{ name: 'timeout', value: { kind: 'literal', value: 30 } }],
  retry: 2,
};

const docWithEvent: PointyDocument = {
  name: 'pipeline-with-event',
  directives: { version: '1.2.0' },
  variables: [],
  chain: {
    kind: 'event',
    ref: sampleEvent,
  },
  staged: [],
  layout: { 'evt-1': { x: 100, y: 150 } },
  definitions: {},
  sources: [],
};

describe('useDocumentHistory', () => {
  it('initializes with present, empty past, and empty future', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    expect(result.current.present).toBe('step-0');
    expect(result.current.past).toEqual([]);
    expect(result.current.future).toEqual([]);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it('pushes snapshot on meaningful set() and enables canUndo', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
    });

    expect(result.current.present).toBe('step-1');
    expect(result.current.past).toEqual(['step-0']);
    expect(result.current.future).toEqual([]);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it('supports functional updater in set()', () => {
    const { result } = renderHook(() => useDocumentHistory(10));

    act(() => {
      result.current.set((n) => n + 5);
    });

    expect(result.current.present).toBe(15);
    expect(result.current.past).toEqual([10]);
  });

  it('ignores identical state updates (no-op gestures)', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-0');
    });

    expect(result.current.present).toBe('step-0');
    expect(result.current.past).toEqual([]);
    expect(result.current.canUndo).toBe(false);
  });

  it('limits history stack depth to maxDepth', () => {
    const { result } = renderHook(() => useDocumentHistory(0, { maxDepth: 3 }));

    act(() => {
      result.current.set(1);
    });
    act(() => {
      result.current.set(2);
    });
    act(() => {
      result.current.set(3);
    });
    act(() => {
      result.current.set(4);
    });

    expect(result.current.present).toBe(4);
    // Depth capped at 3 past states
    expect(result.current.past).toEqual([1, 2, 3]);
  });

  it('updates present quietly without pushing to past or clearing future', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
    });
    act(() => {
      result.current.undo();
    });

    expect(result.current.present).toBe('step-0');
    expect(result.current.future).toEqual(['step-1']);

    act(() => {
      result.current.setQuietly('step-0-dragged');
    });

    expect(result.current.present).toBe('step-0-dragged');
    expect(result.current.past).toEqual([]);
    expect(result.current.future).toEqual(['step-1']);
  });

  it('undoes back to previous states and moves present to future', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
      result.current.set('step-2');
    });

    expect(result.current.present).toBe('step-2');
    expect(result.current.past).toEqual(['step-0', 'step-1']);

    act(() => {
      result.current.undo();
    });

    expect(result.current.present).toBe('step-1');
    expect(result.current.past).toEqual(['step-0']);
    expect(result.current.future).toEqual(['step-2']);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.undo();
    });

    expect(result.current.present).toBe('step-0');
    expect(result.current.past).toEqual([]);
    expect(result.current.future).toEqual(['step-1', 'step-2']);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
  });

  it('no-ops when undo() called on empty past', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.undo();
    });

    expect(result.current.present).toBe('step-0');
    expect(result.current.past).toEqual([]);
    expect(result.current.future).toEqual([]);
  });

  it('redoes forward into future states', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
      result.current.set('step-2');
      result.current.undo();
      result.current.undo();
    });

    expect(result.current.present).toBe('step-0');

    act(() => {
      result.current.redo();
    });

    expect(result.current.present).toBe('step-1');
    expect(result.current.past).toEqual(['step-0']);
    expect(result.current.future).toEqual(['step-2']);

    act(() => {
      result.current.redo();
    });

    expect(result.current.present).toBe('step-2');
    expect(result.current.past).toEqual(['step-0', 'step-1']);
    expect(result.current.future).toEqual([]);
    expect(result.current.canRedo).toBe(false);
  });

  it('no-ops when redo() called on empty future', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.redo();
    });

    expect(result.current.present).toBe('step-0');
  });

  it('truncates future when set() called after undo()', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
      result.current.set('step-2');
      result.current.undo(); // back to step-1, future has ['step-2']
    });

    expect(result.current.future).toEqual(['step-2']);

    act(() => {
      result.current.set('step-1-fork');
    });

    expect(result.current.present).toBe('step-1-fork');
    expect(result.current.past).toEqual(['step-0', 'step-1']);
    expect(result.current.future).toEqual([]);
    expect(result.current.canRedo).toBe(false);
  });

  it('reset() clears past and future and sets present', () => {
    const { result } = renderHook(() => useDocumentHistory('step-0'));

    act(() => {
      result.current.set('step-1');
      result.current.undo();
      result.current.reset('fresh-start');
    });

    expect(result.current.present).toBe('fresh-start');
    expect(result.current.past).toEqual([]);
    expect(result.current.future).toEqual([]);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });
});

describe('usePointyDocument undo / redo integration', () => {
  it('tracks operations as undo steps', () => {
    const { result } = renderHook(() => usePointyDocument(docWithEvent));

    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);

    // Stage an event onto the existing pipeline
    act(() => {
      result.current.stage(
        {
          name: 'StageMe',
          namespace: 'local',
          attributes: [],
        },
        { x: 50, y: 50 },
      );
    });

    expect(result.current.doc.staged).toHaveLength(1);
    expect(result.current.canUndo).toBe(true);

    // Undo the staging
    act(() => {
      result.current.undo();
    });

    expect(result.current.doc.staged).toHaveLength(0);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    // Redo the staging
    act(() => {
      result.current.redo();
    });

    expect(result.current.doc.staged).toHaveLength(1);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it('moveNode writes layout quietly without creating an undo step', () => {
    const { result } = renderHook(() => usePointyDocument(docWithEvent));

    expect(result.current.canUndo).toBe(false);

    act(() => {
      result.current.moveNode('evt-1', { x: 300, y: 400 });
    });

    expect(result.current.doc.layout['evt-1']).toEqual({ x: 300, y: 400 });
    // Quiet update does not create an undo step
    expect(result.current.canUndo).toBe(false);
  });

  it('renames document with undo support', () => {
    const { result } = renderHook(() => usePointyDocument(emptyDoc));

    act(() => {
      result.current.rename('my-renamed-pipeline');
    });

    expect(result.current.doc.name).toBe('my-renamed-pipeline');
    expect(result.current.canUndo).toBe(true);

    act(() => {
      result.current.undo();
    });

    expect(result.current.doc.name).toBe('test-doc');
  });
});

describe('canvasClipboard', () => {
  beforeEach(() => {
    canvasClipboard.clear();
  });

  it('copies an EventRef without id or definitionId', () => {
    canvasClipboard.copy(sampleEvent, { x: 100, y: 150 });

    expect(canvasClipboard.hasContent()).toBe(true);
    const item = canvasClipboard.paste();
    expect(item).toBeDefined();
    expect(item?.name).toBe('FetchUser');
    expect(item?.namespace).toBe('local');
    expect(item?.retry).toBe(2);
    expect(item?.attributes).toEqual([{ name: 'timeout', value: { kind: 'literal', value: 30 } }]);
    // Strips id and definitionId
    expect((item as unknown as { id?: string }).id).toBeUndefined();
    expect((item as unknown as { definitionId?: string }).definitionId).toBeUndefined();
    expect(item?.originalId).toBe('evt-1');
    expect(item?.originalPosition).toEqual({ x: 100, y: 150 });
  });

  it('returns deep cloned copies on subsequent pastes without mutating clipboard', () => {
    canvasClipboard.copy(sampleEvent);

    const paste1 = canvasClipboard.paste();
    const paste2 = canvasClipboard.paste();

    expect(paste1).not.toBe(paste2);
    expect(paste1?.attributes).not.toBe(paste2?.attributes);

    // Mutate paste1
    paste1?.attributes.push({ name: 'extra', value: { kind: 'literal', value: true } });

    // paste2 should be pristine
    expect(paste2?.attributes).toHaveLength(1);
  });

  it('returns null and false when clipboard is empty', () => {
    expect(canvasClipboard.hasContent()).toBe(false);
    expect(canvasClipboard.paste()).toBeNull();
  });

  it('clear() empties clipboard', () => {
    canvasClipboard.copy(sampleEvent);
    expect(canvasClipboard.hasContent()).toBe(true);

    canvasClipboard.clear();
    expect(canvasClipboard.hasContent()).toBe(false);
    expect(canvasClipboard.paste()).toBeNull();
  });
});

describe('isTypingTarget', () => {
  it('returns true for HTMLInputElement', () => {
    const input = document.createElement('input');
    expect(isTypingTarget(input)).toBe(true);
  });

  it('returns true for HTMLTextAreaElement', () => {
    const textarea = document.createElement('textarea');
    expect(isTypingTarget(textarea)).toBe(true);
  });

  it('returns true for contentEditable element', () => {
    const div = document.createElement('div');
    div.contentEditable = 'true';
    expect(isTypingTarget(div)).toBe(true);
  });

  it('returns true for element inside .monaco-editor', () => {
    const monaco = document.createElement('div');
    monaco.className = 'monaco-editor';
    const inner = document.createElement('div');
    monaco.appendChild(inner);
    expect(isTypingTarget(inner)).toBe(true);
  });

  it('returns false for canvas elements or buttons', () => {
    const canvas = document.createElement('div');
    canvas.className = 'react-flow';
    const button = document.createElement('button');
    expect(isTypingTarget(canvas)).toBe(false);
    expect(isTypingTarget(button)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('Canvas keyboard shortcuts', () => {
  let currentStore: PointyDocumentStore | null = null;

  beforeEach(() => {
    canvasClipboard.clear();
    currentStore = null;
  });

  afterEach(() => {
    cleanup();
  });

  function TestCanvasWithStore({ initialDoc }: { initialDoc: PointyDocument }) {
    const store = usePointyDocument(initialDoc);
    currentStore = store;
    return (
      <ReactFlowProvider>
        <Canvas store={store} />
      </ReactFlowProvider>
    );
  }

  it('triggers Undo with ⌘Z and Redo with ⌘⇧Z or ⌘Y', () => {
    render(<TestCanvasWithStore initialDoc={docWithEvent} />);

    // Select the event node
    act(() => {
      currentStore!.selectEvent('evt-1');
    });

    const undoBtn = screen.getByTitle('Undo (⌘Z)') as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);

    // Press ⌘D to duplicate the selected event
    fireEvent.keyDown(window, { key: 'd', metaKey: true });

    // Now canUndo should be enabled
    expect(undoBtn.disabled).toBe(false);

    // Press ⌘Z to undo
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(undoBtn.disabled).toBe(true);

    // Press ⌘⇧Z to redo
    const redoBtn = screen.getByTitle('Redo (⌘⇧Z)') as HTMLButtonElement;
    expect(redoBtn.disabled).toBe(false);
    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true });
    expect(redoBtn.disabled).toBe(true);
    expect(undoBtn.disabled).toBe(false);

    // Undo again, then test ⌘Y for redo
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(redoBtn.disabled).toBe(false);
    fireEvent.keyDown(window, { key: 'y', metaKey: true });
    expect(redoBtn.disabled).toBe(true);
    expect(undoBtn.disabled).toBe(false);
  });

  it('copies selected event with ⌘C and pastes with ⌘V', () => {
    render(<TestCanvasWithStore initialDoc={docWithEvent} />);

    // Select the event node
    act(() => {
      currentStore!.selectEvent('evt-1');
    });

    // Press ⌘C to copy
    fireEvent.keyDown(window, { key: 'c', metaKey: true });
    expect(canvasClipboard.hasContent()).toBe(true);

    // Press ⌘V to paste onto canvas
    fireEvent.keyDown(window, { key: 'v', metaKey: true });

    // The newly pasted staged node appears in draft mode with an editable name input
    const stagedInput = screen.getByLabelText('Event name') as HTMLInputElement;
    expect(stagedInput.value).toBe('FetchUser');

    // Undo reverts the paste
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(screen.queryByLabelText('Event name')).toBeNull();
  });

  it('ignores shortcuts when typing in an input element', () => {
    render(<TestCanvasWithStore initialDoc={docWithEvent} />);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    // Select the event first
    act(() => {
      currentStore!.selectEvent('evt-1');
    });

    // Press ⌘C inside the input
    fireEvent.keyDown(input, { key: 'c', metaKey: true });
    expect(canvasClipboard.hasContent()).toBe(false);

    document.body.removeChild(input);
  });

  it('supports ToolPill undo and redo click interactions', () => {
    render(<TestCanvasWithStore initialDoc={docWithEvent} />);

    const undoBtn = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    const redoBtn = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement;

    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(true);

    // Select and duplicate
    act(() => {
      currentStore!.selectEvent('evt-1');
    });
    fireEvent.keyDown(window, { key: 'd', metaKey: true });

    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);

    // Click Undo button
    fireEvent.click(undoBtn);
    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(false);

    // Click Redo button
    fireEvent.click(redoBtn);
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);
  });
});
