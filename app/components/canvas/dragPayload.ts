import type { MetaSpec, Namespace } from '../../types/pointy';

/** Custom MIME so a stray text drop from elsewhere cannot spawn a node. */
export const DRAG_MIME = 'application/x-pointy-event';

export interface PaletteDragPayload {
  name: string;
  namespace: Namespace;
  version?: string;
  meta?: MetaSpec;
  /** A custom event from this file: links the dropped occurrence to its .py. */
  definitionId?: string;
  /** The palette section it was filed under, so the occurrence keeps it. */
  category?: string;
}
