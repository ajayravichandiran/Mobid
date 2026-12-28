import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import type { Subscription } from 'rxjs';
import { catchError, forkJoin, map, of } from 'rxjs';

import { AuthService } from './auth.service';
import { environment } from '../../../environments/environment';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = 'bidmob_recent_auctions:';
const GUEST_KEY = 'bidmob_recent_guest_session';

export interface RecentAuction {
  id: string;
  title: string;
  category: string;
  starting_price: string;
  current_bid: string | null;
  image_url: string | null;
  bid_count: number;
  start_at: string;
  end_at: string;
  status: string;
}

interface Identity { scope: string | null; token: string | null; }
interface RecentState { scope: string | null; ids: string[]; items: RecentAuction[]; loading: boolean; error: boolean; }

@Injectable({ providedIn: 'root' })
export class RecentlyViewedService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly state = signal<RecentState>({ scope: null, ids: [], items: [], loading: false, error: false });
  private request?: Subscription;
  private version = 0;
  private active = false;
  private pending: { id: string; token: string }[] = [];
  private readonly guestId = this.guestSessionId();

  // Checking the current identity on every read prevents old cards flashing during a switch.
  readonly view = computed(() => {
    const state = this.state();
    return state.scope === this.identity().scope ? state : { scope: null, ids: [], items: [], loading: false, error: false };
  });

  constructor() {
    effect(() => {
      const identity = this.identity();
      if (this.pending.length && identity.scope) {
        const queued = this.pending;
        this.pending = [];
        for (const item of queued) {
          if (identity.token && identity.token === item.token && identity.scope.startsWith('account:')) this.save(item.id, identity.scope);
        }
      } else if (!identity.token) {
        this.pending = [];
      }
      if (this.active && this.state().scope !== identity.scope) this.refresh();
    });
  }

  captureIdentity(): Identity { return this.identity(); }

  record(id: string, identity: Identity = this.identity()): void {
    if (!UUID.test(id)) return;
    const current = this.identity();
    if (current.token !== identity.token) return;
    if (identity.scope && current.scope === identity.scope) this.save(id, identity.scope);
    else if (!identity.scope && identity.token && !current.scope) this.pending.push({ id, token: identity.token });
    else if (!identity.scope && identity.token && current.scope?.startsWith('account:')) this.save(id, current.scope);
  }

  activate(): void { this.active = true; this.refresh(); }
  deactivate(): void { this.active = false; this.cancel(); }

  clear(): void {
    const scope = this.identity().scope;
    this.cancel();
    this.pending = [];
    if (scope) this.write(scope, []);
    this.state.set({ scope, ids: [], items: [], loading: false, error: false });
  }

  refresh(): void {
    this.cancel();
    const scope = this.identity().scope;
    const ids = scope ? this.read(scope) : [];
    this.state.set({ scope, ids, items: [], loading: ids.length > 0, error: false });
    if (!scope || !ids.length) return;
    const version = this.version;
    this.request = forkJoin(ids.map(id => this.http.get<{ success: boolean; data: RecentAuction }>(`${environment.apiUrl}/api/auctions/${id}`).pipe(
      map(response => ({ id, data: response.success && response.data?.id === id ? response.data : null, removed: false, failed: !response.success || response.data?.id !== id })),
      catchError((error: unknown) => of({ id, data: null, removed: error instanceof HttpErrorResponse && (error.status === 404 || error.status === 400), failed: !(error instanceof HttpErrorResponse && (error.status === 404 || error.status === 400)) })),
    ))).subscribe(results => {
      if (version !== this.version || this.identity().scope !== scope) return;
      const removed = new Set(results.filter(result => result.removed).map(result => result.id));
      const remaining = this.read(scope).filter(id => !removed.has(id));
      if (removed.size) this.write(scope, remaining);
      const now = Date.now();
      const items = results.flatMap(result => {
        const item = result.data;
        if (!item || !remaining.includes(item.id) || typeof item.title !== 'string' || typeof item.category !== 'string') return [];
        const start = Date.parse(item.start_at), end = Date.parse(item.end_at);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > now) return [];
        return item.status === 'live' || item.status === 'ended' ? [item] : [];
      }).slice(0, 6);
      this.state.set({ scope, ids: remaining, items, loading: false, error: results.some(result => result.failed) });
    });
  }

  private identity(): Identity {
    const user = this.auth.user();
    let token: string | null = null;
    try { token = sessionStorage.getItem('bidmob_token'); } catch { /* storage unavailable */ }
    if (token && user && UUID.test(user.id)) return { scope: `account:${user.id.toLowerCase()}`, token };
    if (token) return { scope: null, token }; // Session restoration is still pending.
    return { scope: `guest:${this.guestId}`, token: null };
  }

  private guestSessionId(): string {
    try {
      let id = sessionStorage.getItem(GUEST_KEY);
      if (!id || !UUID.test(id)) { id = crypto.randomUUID(); sessionStorage.setItem(GUEST_KEY, id); }
      return id;
    } catch { return crypto.randomUUID(); }
  }

  private read(scope: string): string[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(PREFIX + scope) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter((id): id is string => typeof id === 'string' && UUID.test(id)).map(id => id.toLowerCase()))].slice(0, 10);
    } catch { return []; }
  }

  private write(scope: string, ids: string[]): void {
    try { localStorage.setItem(PREFIX + scope, JSON.stringify(ids)); } catch { /* Browsing still works without storage. */ }
  }

  private save(id: string, scope: string): void {
    const normalized = id.toLowerCase();
    this.write(scope, [normalized, ...this.read(scope).filter(existing => existing !== normalized)].slice(0, 10));
  }

  private cancel(): void { this.version++; this.request?.unsubscribe(); this.request = undefined; }
}
