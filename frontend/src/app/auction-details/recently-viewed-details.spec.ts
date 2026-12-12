import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, throwError } from 'rxjs';

import { RecentlyViewedService } from '../core/services/recently-viewed.service';

import { AuctionDetailsPage } from './auction-details.page';

describe('Auction details recently viewed tracking', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  let page: AuctionDetailsPage;
  let http: { get: ReturnType<typeof vi.fn> };
  let recent: { captureIdentity: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    http = { get: vi.fn() }; recent = { captureIdentity: vi.fn(() => ({ scope: 'guest:test', token: null })), record: vi.fn() };
    TestBed.configureTestingModule({ providers: [
      { provide: HttpClient, useValue: http }, { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => id } } } },
      { provide: Router, useValue: {} }, { provide: RecentlyViewedService, useValue: recent },
    ] });
    page = TestBed.runInInjectionContext(() => new AuctionDetailsPage());
    vi.spyOn(page, 'loadBidHistory').mockResolvedValue(); vi.spyOn(page, 'connectRealtime').mockImplementation(() => {});
  });
  it('records only a successful detail response once per visit', async () => {
    const pending = new Subject<{ success: boolean; data: any }>(); http.get.mockReturnValue(pending);
    page.ionViewWillEnter(); expect(recent.record).not.toHaveBeenCalled();
    pending.next({ success: true, data: { id } }); pending.complete(); await Promise.resolve();
    expect(recent.record).toHaveBeenCalledTimes(1);
    http.get.mockReturnValue(throwError(() => new Error('offline'))); await page.loadAuction();
    expect(recent.record).toHaveBeenCalledTimes(1);
  });
  it('does not record a failed or late response after leaving', async () => {
    http.get.mockReturnValue(throwError(() => new Error('offline'))); page.ionViewWillEnter(); await Promise.resolve();
    expect(recent.record).not.toHaveBeenCalled();
    const pending = new Subject<{ success: boolean; data: any }>(); http.get.mockReturnValue(pending);
    const loading = page.loadAuction(); page.ionViewWillLeave(); pending.next({ success: true, data: { id } }); pending.complete(); await loading;
    expect(recent.record).not.toHaveBeenCalled();
  });
});
