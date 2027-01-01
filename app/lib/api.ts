'use client';

import type { PointyDocument } from '../types/pointy';
import type { PipelineSummary } from '../api/pipelines/route';
import type { GrantView } from '../api/grants/route';
import type { GrantScope } from './constants';

/** Typed client for the route handlers. Every call goes through `request`. */

export interface EventHubPackage {
  coordinate: string;
  name: string;
  scope?: string;
  version: string;
  summary?: string;
  category: string;
  visibility: string;
  namespace: 'hub';
  tags?: string[];
  downloads?: number;
}

export interface EventHubConnection {
  connected: boolean;
  userId?: string;
  username?: string;
  email?: string;
  scopes?: string[];
  connectedAt?: string;
  expiresAt?: string;
}

export interface EventHubAuthStart {
  sessionId: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresIn: number;
  scopes: string[];
}

export interface EventHubAuthPoll {
  status: 'pending' | 'approved' | 'denied' | 'expired' | string;
  connection?: EventHubConnection;
}

export interface EventHubOrganization {
  id: string;
  slug: string;
  name: string;
  description?: string;
  role?: string;
}

export interface EventHubPublishInput {
  name: string;
  scope?: string;
  version: string;
  summary: string;
  license: string;
  kind: string;
  source: string;
  definitions?: Record<string, { filename: string; source: string }>;
}

export interface EventHubPublishResult {
  coordinate: string;
  version: string;
  checksum: string;
  archiveBytes: number;
  fileCount: number;
  upstream?: unknown;
}

export type RunStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'oom_killed'
  | 'aborted';

export interface RunArtifact {
  name: string;
  bytes: number;
}

export interface RunRecord {
  id: string;
  pipelineId?: string;
  ownerId: string;
  pipelineName: string;
  status: RunStatus;
  exitCode: number;
  durationMs: number;
  outputPreview?: unknown;
  errorType?: string;
  errorMessage?: string;
  traceback?: string;
  artifacts?: RunArtifact[];
  truncated?: boolean;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
}

export interface RunEventRecord {
  seq: number;
  type: string;
  event?: string;
  stream?: string;
  line?: string;
  descriptor?: number;
  durationMs?: number;
  output?: unknown;
  phase?: string;
  errorType?: string;
  error?: string;
  traceback?: string;
  ts: string;
}

export interface StartRunInput {
  pipelineId?: string;
  pipelineName: string;
  source: string;
  definitions?: Record<string, { filename: string; source: string }>;
  sources?: PointyDocument['sources'];
  input?: unknown;
  env?: Record<string, string>;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  if (!response.ok) {
    throw new ApiError(
      typeof body.error === 'string' ? body.error : 'Something went wrong.',
      response.status,
    );
  }

  return body as T;
}

export const api = {
  session: () => request<{ user: SessionUser | null }>('/api/auth/session'),

  signIn: (email: string, password: string) =>
    request<{ user: SessionUser }>('/api/auth/signin', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  signUp: (email: string, password: string, name?: string) =>
    request<{ user: SessionUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),

  signOut: () => request<{ ok: true }>('/api/auth/session', { method: 'DELETE' }),

  listPipelines: () => request<{ pipelines: PipelineSummary[] }>('/api/pipelines'),

  createPipeline: (
    nameOrPayload:
      | string
      | {
          name: string;
          source?: string;
          layout?: PointyDocument['layout'];
          definitions?: PointyDocument['definitions'];
          sources?: PointyDocument['sources'];
        },
    source?: string,
  ) => {
    const body =
      typeof nameOrPayload === 'string'
        ? { name: nameOrPayload, source }
        : nameOrPayload;
    return request<{ pipeline: PipelineSummary }>('/api/pipelines', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getPipeline: (id: string) =>
    request<{ pipeline: { id: string; updatedAt: string; document: PointyDocument } }>(
      `/api/pipelines/${id}`,
    ),

  savePipeline: (
    id: string,
    payload: {
      name: string;
      source: string;
      layout: PointyDocument['layout'];
      definitions: PointyDocument['definitions'];
      sources: PointyDocument['sources'];
    },
  ) =>
    request<{ ok: true; updatedAt: string }>(`/api/pipelines/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deletePipeline: (id: string) =>
    request<{ ok: true }>(`/api/pipelines/${id}`, { method: 'DELETE' }),

  listGrants: () => request<{ grants: GrantView[] }>('/api/grants'),

  authorise: (packageName: string, scopes: GrantScope[]) =>
    request<{ grant: GrantView }>('/api/grants', {
      method: 'POST',
      body: JSON.stringify({ package: packageName, scopes }),
    }),

  revokeGrant: (packageName: string) =>
    request<{ ok: true }>(`/api/grants?package=${encodeURIComponent(packageName)}`, {
      method: 'DELETE',
    }),

  eventHubPackages: (params?: { q?: string; category?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category) qs.set('category', params.category);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ packages: EventHubPackage[] }>(`/api/eventhub/packages${suffix}`);
  },

  eventHubConnection: () =>
    request<{ connection: EventHubConnection }>('/api/eventhub/connection'),

  eventHubAuthStart: (scopes?: string[]) =>
    request<EventHubAuthStart>('/api/eventhub/auth/start', {
      method: 'POST',
      body: JSON.stringify({ scopes }),
    }),

  eventHubAuthPoll: (sessionId: string) =>
    request<EventHubAuthPoll>('/api/eventhub/auth/poll', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  eventHubDisconnect: () =>
    request<{ ok: true }>('/api/eventhub/connection', { method: 'DELETE' }),

  eventHubOrganizations: () =>
    request<{ organizations: EventHubOrganization[] }>('/api/eventhub/organizations'),

  eventHubPublishPreview: (payload: EventHubPublishInput) =>
    request<EventHubPublishResult>('/api/eventhub/publish/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  eventHubPublish: (payload: EventHubPublishInput) =>
    request<EventHubPublishResult>('/api/eventhub/publish', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startRun: async (payload: StartRunInput, files?: File[]) => {
    if (files && files.length > 0) {
      const form = new FormData();
      form.append('payload', JSON.stringify(payload));
      for (const f of files) {
        form.append('files', f, f.name);
      }
      const res = await fetch('/api/runs', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      });
      const text = await res.text();
      const body = text ? (JSON.parse(text) as { error?: string; run?: RunRecord }) : {};
      if (!res.ok) {
        throw new ApiError(body.error ?? res.statusText, res.status);
      }
      return body as { run: RunRecord };
    }
    return request<{ run: RunRecord }>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listRuns: (params?: { pipelineId?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.pipelineId) qs.set('pipelineId', params.pipelineId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ runs: RunRecord[] }>(`/api/runs${suffix}`);
  },

  getRun: (runId: string, afterSeq?: number) => {
    const suffix = afterSeq ? `?after_seq=${afterSeq}` : '';
    return request<{ run: RunRecord; events: RunEventRecord[] }>(`/api/runs/${runId}${suffix}`);
  },

  cancelRun: (runId: string) =>
    request<{ ok: true }>(`/api/runs/${runId}/cancel`, { method: 'POST' }),

  runStreamURL: (runId: string, afterSeq?: number) =>
    `/api/runs/${runId}/stream${afterSeq ? `?after_seq=${afterSeq}` : ''}`,

  runArtifactURL: (runId: string, name: string) =>
    `/api/runs/${encodeURIComponent(runId)}/artifacts/${name
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`,
};

export type { PipelineSummary, GrantView, GrantScope };
