import type { EventRef } from '../../types/pointy';

/**
 * Payload stored in the in-memory clipboard when an event node is copied.
 * Excludes `id` and `definitionId` to ensure the pasted node receives
 * its own unique ID and doesn't share/clobber definition files.
 */
export interface EventClipboardPayload {
  name: string;
  namespace: EventRef['namespace'];
  version?: string;
  attributes: EventRef['attributes'];
  retry?: EventRef['retry'];
  meta?: EventRef['meta'];
  category?: string;
  originalId?: string;
  originalPosition?: { x: number; y: number };
}

let inMemoryClipboard: EventClipboardPayload | null = null;

export const canvasClipboard = {
  /**
   * Copy an event node's configuration to the in-memory clipboard.
   */
  copy(event: EventRef, position?: { x: number; y: number }): void {
    const { attributes, meta } = event;
    inMemoryClipboard = {
      name: event.name,
      namespace: event.namespace,
      version: event.version,
      retry: event.retry,
      category: event.category,
      attributes: JSON.parse(JSON.stringify(attributes ?? [])),
      meta: meta ? JSON.parse(JSON.stringify(meta)) : undefined,
      originalId: event.id,
      originalPosition: position ? { ...position } : undefined,
    };
  },

  /**
   * Retrieve the current payload from clipboard, returning a deep-cloned copy.
   */
  paste(): EventClipboardPayload | null {
    if (!inMemoryClipboard) return null;
    return {
      ...inMemoryClipboard,
      attributes: JSON.parse(JSON.stringify(inMemoryClipboard.attributes ?? [])),
      meta: inMemoryClipboard.meta ? JSON.parse(JSON.stringify(inMemoryClipboard.meta)) : undefined,
    };
  },

  /**
   * Whether the clipboard currently holds an event.
   */
  hasContent(): boolean {
    return inMemoryClipboard !== null;
  },

  /**
   * Clear the in-memory clipboard.
   */
  clear(): void {
    inMemoryClipboard = null;
  },

  /**
   * Inspect current clipboard contents without side-effects.
   */
  get(): EventClipboardPayload | null {
    return inMemoryClipboard;
  },
};

/**
 * Checks whether an event target is an active typing context:
 * - HTMLInputElement
 * - HTMLTextAreaElement
 * - HTMLSelectElement or isContentEditable
 * - Inside Monaco Editor (.monaco-editor)
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;

  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable ||
    target.getAttribute('contenteditable') === 'true' ||
    target.contentEditable === 'true' ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    Boolean(target.closest('.monaco-editor'))
  ) {
    return true;
  }

  return false;
}
