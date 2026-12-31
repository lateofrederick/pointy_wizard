import { cookies } from 'next/headers';
import type { PointyDocument } from '../../types/pointy';
import { tryParse } from '../pointy/parse';
import { reconcileLayout } from '../pointy/document';
import { read } from './db';

/**
 * Load one pipeline as a document.
 *
 * Shared by the route handler and the editor page so there is exactly one
 * place that turns stored `.pointy` source back into a `PointyDocument`. When
 * `POINTY_API_URL` is configured, reads from the Go backend instead of the
 * local `.data/pointy.json` file.
 */
export type LoadResult =
  | { ok: true; id: string; updatedAt: string; document: PointyDocument }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'unparseable'; error: string };

export async function loadPipeline(userId: string, id: string): Promise<LoadResult> {
  const apiUrl = process.env.POINTY_API_URL?.replace(/\/+$/, '');
  if (apiUrl) {
    const jar = await cookies();
    const token = jar.get('pw_session')?.value;
    if (!token) return { ok: false, reason: 'not-found' };

    const res = await fetch(`${apiUrl}/api/v1/pipelines/${encodeURIComponent(id)}`, {
      headers: { cookie: `pw_session=${token}` },
      cache: 'no-store',
    }).catch(() => null);

    if (!res || !res.ok) return { ok: false, reason: 'not-found' };

    const body = (await res.json()) as {
      pipeline?: {
        id: string;
        name: string;
        source: string;
        layout?: PointyDocument['layout'];
        definitions?: PointyDocument['definitions'];
        sources?: PointyDocument['sources'];
        updatedAt: string;
      };
    };
    const stored = body.pipeline;
    if (!stored) return { ok: false, reason: 'not-found' };

    const parsed = tryParse(stored.source, stored.name);
    if (!parsed.ok) return { ok: false, reason: 'unparseable', error: parsed.error };

    return {
      ok: true,
      id: stored.id,
      updatedAt: stored.updatedAt,
      document: reconcileLayout({
        ...parsed.doc,
        name: stored.name,
        layout: stored.layout ?? {},
        definitions: stored.definitions ?? {},
        sources: stored.sources ?? [],
      }),
    };
  }

  const stored = await read((db) => db.pipelines.find((p) => p.id === id));

  // Missing and not-yours answer the same, so ids cannot be probed.
  if (!stored || stored.ownerId !== userId) return { ok: false, reason: 'not-found' };

  const parsed = tryParse(stored.source, stored.name);
  if (!parsed.ok) return { ok: false, reason: 'unparseable', error: parsed.error };

  return {
    ok: true,
    id: stored.id,
    updatedAt: stored.updatedAt,
    document: reconcileLayout({
      ...parsed.doc,
      name: stored.name,
      layout: stored.layout,
      definitions: stored.definitions,
      sources: stored.sources,
    }),
  };
}
