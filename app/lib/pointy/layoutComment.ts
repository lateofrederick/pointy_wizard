import type { PointyDocument } from '../../types/pointy';
import { emit } from './emit';
import { reconcileLayout } from './document';
import { events } from './walk';

/**
 * Embedded canvas layout comment inside `.pointy` files.
 *
 * Format:
 *   # @pointy-layout: {"occ_local__A_0":[70,130],"occ_local__B_0":[380,130]}
 *
 * Because the line starts with `#`, the Pointy parser and Volnux CLI treat it
 * as an ordinary comment — zero grammar change, 100% valid `.pointy` — while
 * Pointy Wizard can restore the user's exact node coordinates on re-import
 * without requiring a backend database.
 */
const LAYOUT_COMMENT_PREFIX = '# @pointy-layout:';
const LAYOUT_COMMENT_RE = /^#\s*@pointy-layout:\s*(\{.*\})\s*$/m;

export function emitWithLayout(
  doc: PointyDocument,
  options: { includeLayout?: boolean; filenameOverride?: string } = {},
): string {
  const { includeLayout = true, filenameOverride } = options;
  const targetDoc =
    filenameOverride && filenameOverride.trim()
      ? { ...doc, name: filenameOverride.trim().replace(/\.(pointy|pty)$/i, '') }
      : doc;

  const base = emit(targetDoc);
  if (!includeLayout) return base;

  const reconciled = reconcileLayout(targetDoc);
  const refs = events(reconciled.chain);
  const compact: Record<string, [number, number]> = {};
  const counts = new Map<string, number>();

  for (const ref of refs) {
    const key = `${ref.namespace}::${ref.name}`;
    const idx = counts.get(key) ?? 0;
    counts.set(key, idx + 1);
    const occKey = `occ_${ref.namespace}__${ref.name}_${idx}`;
    const pos = reconciled.layout[ref.id] ?? reconciled.layout[occKey];
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      compact[occKey] = [Math.round(pos.x), Math.round(pos.y)];
    }
  }

  if (Object.keys(compact).length === 0) return base;
  return `${base}${LAYOUT_COMMENT_PREFIX} ${JSON.stringify(compact)}\n`;
}

/**
 * Extract `# @pointy-layout: {...}` coordinates from a `.pointy` source string.
 * Returns `{}` if no comment is present or if the payload is malformed.
 */
export function extractLayoutComment(source: string): PointyDocument['layout'] {
  const match = LAYOUT_COMMENT_RE.exec(source);
  if (!match?.[1]) return {};

  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const layout: PointyDocument['layout'] = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        Array.isArray(v) &&
        v.length === 2 &&
        typeof v[0] === 'number' &&
        Number.isFinite(v[0]) &&
        typeof v[1] === 'number' &&
        Number.isFinite(v[1])
      ) {
        layout[k] = { x: v[0], y: v[1] };
      } else if (
        v &&
        typeof v === 'object' &&
        typeof (v as { x?: unknown }).x === 'number' &&
        Number.isFinite((v as { x: number }).x) &&
        typeof (v as { y?: unknown }).y === 'number' &&
        Number.isFinite((v as { y: number }).y)
      ) {
        layout[k] = { x: (v as { x: number }).x, y: (v as { y: number }).y };
      }
    }
    return layout;
  } catch {
    return {};
  }
}
