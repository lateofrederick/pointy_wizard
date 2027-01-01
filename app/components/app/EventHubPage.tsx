'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  api,
  ApiError,
  type EventHubAuthStart,
  type EventHubConnection,
  type EventHubOrganization,
  type GrantView,
  type SessionUser,
} from '../../lib/api';
import { Button, Callout, Chip, SectionHeader } from '../ui';
import { AccountBar, Rail } from './Chrome';

export function EventHubPage({ user }: { user: SessionUser }) {
  const [connection, setConnection] = useState<EventHubConnection | null>(null);
  const [orgs, setOrgs] = useState<EventHubOrganization[]>([]);
  const [grants, setGrants] = useState<GrantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deviceAuth, setDeviceAuth] = useState<EventHubAuthStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ connection: conn }, { grants: g }] = await Promise.all([
        api.eventHubConnection(),
        api.listGrants().catch(() => ({ grants: [] as GrantView[] })),
      ]);
      setConnection(conn);
      setGrants(g ?? []);
      if (conn.connected) {
        const { organizations } = await api.eventHubOrganizations().catch(() => ({ organizations: [] }));
        setOrgs(organizations ?? []);
      } else {
        setOrgs([]);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load EventHub connection status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (!deviceAuth) return;
    let active = true;
    const ms = Math.max(2000, (deviceAuth.interval || 3) * 1000);
    const id = window.setInterval(async () => {
      try {
        const res = await api.eventHubAuthPoll(deviceAuth.sessionId);
        if (!active) return;
        if (res.status === 'approved' && res.connection) {
          setConnection(res.connection);
          setDeviceAuth(null);
          setNotice(`Connected to EventHub as ${res.connection.username || res.connection.email}.`);
          const { organizations } = await api.eventHubOrganizations().catch(() => ({ organizations: [] }));
          if (active) setOrgs(organizations ?? []);
        } else if (res.status === 'denied' || res.status === 'expired') {
          setDeviceAuth(null);
          setError(
            res.status === 'denied'
              ? 'Authorization was denied in EventHub.'
              : 'Authorization code expired — start again.',
          );
        }
      } catch (e) {
        if (!active) return;
        setDeviceAuth(null);
        setError(e instanceof ApiError ? e.message : 'Could not poll EventHub authorization.');
      }
    }, ms);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [deviceAuth]);

  async function startConnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const started = await api.eventHubAuthStart(['read', 'publish']);
      setDeviceAuth(started);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start EventHub authorization.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.eventHubDisconnect();
      setConnection({ connected: false });
      setOrgs([]);
      setNotice('Disconnected from EventHub.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not disconnect EventHub.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeGrant(pkg: string) {
    try {
      await api.revokeGrant(pkg);
      setGrants((cur) => cur.filter((g) => g.package !== pkg));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not revoke grant.');
    }
  }

  return (
    <div className="flex h-screen flex-col bg-bg-canvas">
      <AccountBar user={user} query="" onQueryChange={() => {}} />
      <div className="flex min-h-0 flex-1">
        <Rail user={user} active="eventhub" />
        <main className="flex-1 overflow-y-auto px-8 py-7">
          <div className="mx-auto max-w-[780px] space-y-6">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-sans text-[18px] font-medium text-primary">EventHub</h1>
                <p className="mt-1 font-sans text-[12px] text-tertiary">
                  Link your EventHub registry account to publish pipelines and browse private organization packages.
                </p>
              </div>
              <Link
                href="/pipelines"
                className="font-sans text-[11.5px] text-secondary hover:text-primary"
              >
                ← Back to pipelines
              </Link>
            </header>

            {error && (
              <Callout tone="error" title="EventHub error">
                {error}
              </Callout>
            )}

            {notice && (
              <Callout tone="success" title="EventHub updated">
                {notice}
              </Callout>
            )}

            <section className="rounded-[9px] border border-edge bg-bg-surface p-5">
              <SectionHeader>ACCOUNT CONNECTION</SectionHeader>

              {loading ? (
                <p className="mt-3 font-sans text-[12px] text-tertiary">Checking connection…</p>
              ) : connection?.connected ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[13px] font-medium text-primary">
                        {connection.username || connection.email}
                      </span>
                      <Chip tone="green">connected</Chip>
                    </div>
                    {connection.email && (
                      <p className="font-sans text-[11px] text-tertiary">{connection.email}</p>
                    )}
                    {connection.scopes && connection.scopes.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {connection.scopes.map((sc) => (
                          <Chip key={sc} tone="neutral">
                            {sc}
                          </Chip>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button kind="secondary" onClick={disconnect} disabled={busy}>
                    {busy ? 'Disconnecting…' : 'Disconnect'}
                  </Button>
                </div>
              ) : deviceAuth ? (
                <div className="mt-3 space-y-3 rounded-[7px] border border-edge-strong bg-bg-raised p-4">
                  <p className="font-sans text-[12px] text-primary">
                    Approve Pointy Wizard in EventHub using this one-time code:
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <code className="rounded-[5px] border border-edge bg-bg-canvas px-3 py-1.5 font-mono text-[16px] font-semibold tracking-[2px] text-primary">
                      {deviceAuth.userCode}
                    </code>
                    <a
                      href={deviceAuth.verificationUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center rounded-[6px] bg-action-primary px-3 py-1.5 font-sans text-[11.5px] font-medium text-action-primary-fg hover:opacity-90"
                    >
                      Open EventHub to approve ↗
                    </a>
                    <Button kind="secondary" onClick={() => setDeviceAuth(null)}>
                      Cancel
                    </Button>
                  </div>
                  <p className="font-sans text-[10.5px] text-tertiary">
                    Waiting for approval… this page updates automatically once you click Approve in EventHub.
                  </p>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                  <p className="font-sans text-[12px] text-secondary">
                    No EventHub account is linked yet. Connect once to publish packages and unlock private catalogs.
                  </p>
                  <Button kind="primary" onClick={startConnect} disabled={busy}>
                    {busy ? 'Starting…' : 'Connect EventHub'}
                  </Button>
                </div>
              )}
            </section>

            {connection?.connected && (
              <section className="rounded-[9px] border border-edge bg-bg-surface p-5">
                <SectionHeader>ORGANISATIONS</SectionHeader>
                {orgs.length === 0 ? (
                  <p className="mt-3 font-sans text-[12px] text-tertiary">
                    No EventHub organisations found — packages will publish under your personal namespace.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-edge-subtle">
                    {orgs.map((o) => (
                      <li key={o.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-mono text-[12px] text-primary">@{o.slug}</p>
                          <p className="font-sans text-[11px] text-tertiary">{o.name}</p>
                        </div>
                        {o.role && <Chip tone="neutral">{o.role}</Chip>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className="rounded-[9px] border border-edge bg-bg-surface p-5">
              <SectionHeader>PACKAGE GRANTS</SectionHeader>
              {grants.length === 0 ? (
                <p className="mt-3 font-sans text-[12px] text-tertiary">
                  No per-package grants recorded yet.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-edge-subtle">
                  {grants.map((g) => (
                    <li key={g.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div>
                        <p className="font-mono text-[12px] text-primary">{g.package}</p>
                        <div className="mt-1 flex gap-1.5">
                          {g.scopes.map((sc) => (
                            <Chip key={sc} tone="neutral">
                              {sc}
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <Button kind="secondary" onClick={() => revokeGrant(g.package)}>
                        Revoke
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
