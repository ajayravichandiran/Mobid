import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';

import type { BidMobUser } from './auth.service';
import { AuthService } from './auth.service';
import { RecentlyViewedService } from './recently-viewed.service';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const account = (n: number): BidMobUser => ({ id: id(n), name: 'Synthetic', email: 'synthetic@example.invalid', role: 'buyer' });
const row = (n: number, status = 'live') => ({ id: id(n), title: `Auction ${n}`, category: 'Synthetic', starting_price: '10', current_bid: null, image_url: null, bid_count: 0, start_at: '2020-01-01T00:00:00Z', end_at: '2099-01-01T00:00:00Z', status });

describe('RecentlyViewedService', () => {
  let service: RecentlyViewedService;
  let user: ReturnType<typeof signal<BidMobUser | null>>;
  let http: { get: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    user = signal<BidMobUser | null>(null);
    http = { get: vi.fn() };
    TestBed.configureTestingModule({ providers: [RecentlyViewedService, { provide: AuthService, useValue: { user } }, { provide: HttpClient, useValue: http }] });
    service = TestBed.inject(RecentlyViewedService);
  });
  afterEach(() => { service.deactivate(); localStorage.clear(); sessionStorage.clear(); });
  const signIn = (n: number) => { sessionStorage.setItem('bidmob_token', `synthetic-${n}`); user.set(account(n)); };
  const stored = () => JSON.parse(localStorage.getItem(`bidmob_recent_auctions:account:${id(100)}`) ?? '[]');

  it('deduplicates, orders most recent first and limits history to ten', () => {
    signIn(100);
    for (let i = 1; i <= 12; i++) service.record(id(i));
    service.record(id(5));
    expect(stored()).toEqual([id(5), id(12), id(11), id(10), id(9), id(8), id(7), id(6), id(4), id(3)]);
  });

  it('persists across service recreation and clears only the current history', () => {
    signIn(100); service.record(id(1));
    const recreated = TestBed.runInInjectionContext(() => new RecentlyViewedService());
    http.get.mockReturnValue(of({ success: true, data: row(1) }));
    recreated.activate();
    expect(recreated.view().items.map(item => item.id)).toEqual([id(1)]);
    recreated.clear(); expect(stored()).toEqual([]); expect(recreated.view().ids).toEqual([]);
    recreated.deactivate();
  });

  it('isolates accounts and the guest session across login and logout', () => {
    service.record(id(1));
    signIn(100); service.record(id(2));
    signIn(101); service.record(id(3));
    http.get.mockImplementation((url: string) => of({ success: true, data: row(Number(url.slice(-1))) }));
    service.activate(); expect(service.view().items.map(item => item.id)).toEqual([id(3)]);
    sessionStorage.removeItem('bidmob_token'); user.set(null);
    expect(service.view().items).toEqual([]);
    service.refresh(); expect(service.view().items.map(item => item.id)).toEqual([id(1)]);
    signIn(100); service.refresh(); expect(service.view().items.map(item => item.id)).toEqual([id(2)]);
  });

  it('does not expose guest history while a stored session is restoring', () => {
    service.record(id(1)); sessionStorage.setItem('bidmob_token', 'restoring');
    service.activate(); expect(service.view().ids).toEqual([]); expect(http.get).not.toHaveBeenCalled();
    const identity = service.captureIdentity(); service.record(id(2), identity);
    http.get.mockReturnValue(of({ success: true, data: row(2) }));
    user.set(account(100)); TestBed.tick();
    expect(stored()).toEqual([id(2)]);
  });

  it('skips invalid stored IDs and removes missing auctions but retains transient failures', () => {
    signIn(100);
    localStorage.setItem(`bidmob_recent_auctions:account:${id(100)}`, JSON.stringify(['bad', id(1), id(2), id(3)]));
    http.get.mockImplementation((url: string) => url.endsWith(id(1)) ? throwError(() => new HttpErrorResponse({ status: 404 })) :
      url.endsWith(id(2)) ? throwError(() => new HttpErrorResponse({ status: 503 })) : of({ success: true, data: row(3, 'ended') }));
    service.activate();
    expect(http.get).toHaveBeenCalledTimes(3);
    expect(stored()).toEqual([id(2), id(3)]);
    expect(service.view().items.map(item => item.id)).toEqual([id(3)]);
    expect(service.view().error).toBe(true);
  });

  it('shows at most six validated cards in most-recent order', () => {
    signIn(100);
    for (let i = 1; i <= 8; i++) service.record(id(i));
    http.get.mockImplementation((url: string) => of({ success: true, data: row(Number(url.slice(-2))) }));
    service.activate();
    expect(service.view().items.map(item => item.id)).toEqual([8, 7, 6, 5, 4, 3].map(id));
  });

  it('does not attribute a view to a different account after logout', () => {
    signIn(100); const identity = service.captureIdentity();
    sessionStorage.removeItem('bidmob_token'); user.set(null); signIn(101);
    service.record(id(1), identity);
    expect(localStorage.getItem(`bidmob_recent_auctions:account:${id(101)}`)).toBeNull();
  });

  it('makes no requests for empty or malformed storage', () => {
    signIn(100); localStorage.setItem(`bidmob_recent_auctions:account:${id(100)}`, '{broken');
    service.activate(); expect(service.view().ids).toEqual([]); expect(http.get).not.toHaveBeenCalled();
  });

  it('ignores stale responses after a clear or account change', () => {
    signIn(100); service.record(id(1));
    const pending = new Subject<unknown>(); http.get.mockReturnValue(pending);
    service.activate(); service.clear(); pending.next({ success: true, data: row(1) }); pending.complete();
    expect(service.view().items).toEqual([]); expect(stored()).toEqual([]);
    service.record(id(1));
    const second = new Subject<unknown>(); http.get.mockReturnValue(second); service.refresh(); signIn(101);
    second.next({ success: true, data: row(1) }); second.complete();
    expect(service.view().items).toEqual([]);
  });
});
