import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertController } from '@ionic/angular';
import { of, Subject, throwError } from 'rxjs';

import { AuthService } from '../core/services/auth.service';
import { OrderDetailsPage } from './order-details.page';

describe('OrderDetailsPage history', () => {
  const token = 'synthetic-session';
  let page: OrderDetailsPage;
  let http: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    sessionStorage.setItem('bidmob_token', token);
    http = { get: vi.fn() };
    TestBed.configureTestingModule({ providers: [
      { provide: HttpClient, useValue: http },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'order-id' } } } },
      { provide: Router, useValue: { navigateByUrl: vi.fn() } },
      { provide: AuthService, useValue: { user: () => null } },
      { provide: AlertController, useValue: {} },
    ] });
    page = TestBed.runInInjectionContext(() => new OrderDetailsPage());
  });

  afterEach(() => sessionStorage.removeItem('bidmob_token'));

  it('distinguishes pending and empty history', async () => {
    const result = new Subject<{ success: boolean; data: never[] }>();
    http.get.mockReturnValue(result);
    const pending = page.loadHistory('order-id', token);
    expect(page.historyLoading()).toBe(true);
    result.next({ success: true, data: [] });
    result.complete();
    await pending;
    expect(page.historyLoading()).toBe(false);
    expect(page.historyError()).toBe('');
    expect(page.history()).toEqual([]);
  });

  it('shows an error instead of loading forever and clears it on retry', async () => {
    http.get.mockReturnValueOnce(throwError(() => new Error('synthetic failure')))
      .mockReturnValueOnce(of({ success: true, data: [{ event_type: 'created', actor_id: null, occurred_at: '2026-01-01' }] }));
    await page.loadHistory('order-id', token);
    expect(page.historyLoading()).toBe(false);
    expect(page.historyError()).toBe('Could not load order activity.');
    await page.loadHistory('order-id', token);
    expect(page.historyError()).toBe('');
    expect(page.history().length).toBe(1);
  });
});
