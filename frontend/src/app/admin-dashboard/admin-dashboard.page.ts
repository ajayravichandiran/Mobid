import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {FormsModule} from '@angular/forms';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonBackButton,
  IonContent,
  IonButton,
} from '@ionic/angular';
import { environment } from '../../environments/environment';

interface AdminOverview {
  total_users: number;
  total_auctions: number;
  live_auctions: number;
  ended_auctions: number;
  total_orders: number;
  awaiting_payment: number;
  paid_orders: number;
  shipped_orders: number;
  delivered_orders: number;
  gross_volume: string | number;
}

interface AdminAuction {
  id: string;
  title: string;
  status: string;
  starting_price: string;
  current_bid: string | null;
  bid_count: number;
  end_at: string;
  seller_name: string;
  seller_email: string;
}

interface AdminOrder {
  id: string;
  status: string;
  winning_amount: string;
  created_at: string;
  product_title: string;
  buyer_name: string;
  seller_name: string;
}
interface PendingProduct {
  id: string;
  title: string;
  description: string;
  condition: string;
  status: string;
  expected_price: string;
  fair_price: string | null;
  duration_hours: number;
  scheduled_start_at: string | null;
  admin_note: string | null;
  created_at: string;
  category: string;
  seller_name: string;
  seller_email: string;
  image_url: string | null;
}

@Component({
  selector: 'app-admin-dashboard',
  templateUrl: './admin-dashboard.page.html',
  styleUrls: ['./admin-dashboard.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonButton,
    FormsModule,
  ],
})
export class AdminDashboardPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly apiUrl = `${environment.apiUrl}/api/admin`;

  readonly activeTab = signal<'overview'| 'verify' | 'auctions' | 'orders'>('verify');
  readonly pendingProducts = signal<PendingProduct[]>([]);

  readonly reviewingId = signal<string | null>(null);

  fairPriceDrafts: Record<string, string> = {};

  startAtDrafts: Record<string, string> = {};

  noteDrafts: Record<string, string> = {};
  readonly overview = signal<AdminOverview | null>(null);
  readonly auctions = signal<AdminAuction[]>([]);
  readonly orders = signal<AdminOrder[]>([]);

  readonly loading = signal(false);
  readonly cancelingId = signal<string | null>(null);
  readonly accessDenied = signal(false);
  readonly error = signal('');
  readonly message = signal('');

  ngOnInit(): void {
    void this.loadAll();
  }

  private headers(): HttpHeaders | null {
    const token = sessionStorage.getItem('bidmob_token');
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : null;
  }

  productImageUrl(url: string | null): string {
    return url?.startsWith('/uploads/') ? `${environment.apiUrl}${url}` : url?.startsWith('https://') ? url : '';
  }

  async proposeFairPrice(p: PendingProduct): Promise<void> {
    if (this.reviewingId()) return;
    const headers = this.headers();
    if (!headers) return;

    const fairPrice = Number(this.fairPriceDrafts[p.id]);
    const localStart = this.startAtDrafts[p.id];
    const startDate = localStart ? new Date(localStart) : null;

    if (!Number.isFinite(fairPrice) || fairPrice <= 0 || !startDate || !Number.isFinite(startDate.getTime())) {
      this.error.set('Enter a valid fair starting price and future start date/time.');
      return;
    }

    this.reviewingId.set(p.id);
    this.error.set('');
    this.message.set('');
    try {
      await firstValueFrom(
        this.http.post(
          `${this.apiUrl}/products/${p.id}/propose-price`,
          {
            fairPrice,
            startAt: startDate.toISOString(),
            adminNote: this.noteDrafts[p.id] ?? '',
          },
          { headers },
        ),
      );
      await this.loadAll(true);
      this.message.set(`Sent fair price ₹${fairPrice.toFixed(2)} to ${p.seller_name} for approval.`);
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? err.error?.message || 'Could not send fair price proposal.'
          : 'Could not send fair price proposal.',
      );
    } finally {
      this.reviewingId.set(null);
    }
  }

  async rejectProduct(p: PendingProduct): Promise<void> {
    if (this.reviewingId()) return;
    const headers = this.headers();
    if (!headers) return;

    if (!window.confirm(`Reject "${p.title}"?`)) return;

    this.reviewingId.set(p.id);
    this.error.set('');
    this.message.set('');
    try {
      await firstValueFrom(
        this.http.post(
          `${this.apiUrl}/products/${p.id}/reject`,
          { adminNote: this.noteDrafts[p.id] ?? '' },
          { headers },
        ),
      );
      await this.loadAll(true);
      this.message.set(`Rejected "${p.title}".`);
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? err.error?.message || 'Could not reject product.'
          : 'Could not reject product.',
      );
    } finally {
      this.reviewingId.set(null);
    }
  }

  async loadAll(preserveFeedback = false): Promise<void> {
    const headers = this.headers();
    if (!preserveFeedback) {
      this.error.set('');
      this.message.set('');
    }
    this.accessDenied.set(false);

    if (!headers) {
      this.accessDenied.set(true);
      this.error.set('Please log in with an authorized admin account.');
      return;
    }

    this.loading.set(true);
    try {
      const [overviewRes, auctionsRes, ordersRes, pendingRes] = await Promise.all([
        firstValueFrom(
          this.http.get<{ success: boolean; data: AdminOverview }>(
            `${this.apiUrl}/overview`,
            { headers },
          ),
        ),
        firstValueFrom(
          this.http.get<{ success: boolean; data: AdminAuction[] }>(
            `${this.apiUrl}/auctions`,
            { headers },
          ),
        ),
        firstValueFrom(
          this.http.get<{ success: boolean; data: AdminOrder[] }>(
            `${this.apiUrl}/orders`,
            { headers },
          ),
        ),
        firstValueFrom(
          this.http.get<{ success: boolean; data: PendingProduct[] }>(`${this.apiUrl}/pending-products`, { headers }),
        ),
      ]);

      this.overview.set(overviewRes.data);
      this.auctions.set(auctionsRes.data);
      this.orders.set(ordersRes.data);
      this.pendingProducts.set(pendingRes.data);
      for (const p of pendingRes.data) {
        if (!this.fairPriceDrafts[p.id]) {
          this.fairPriceDrafts[p.id] = p.fair_price ?? p.expected_price;
        }
      }
    } catch (err) {
      if (
        err instanceof HttpErrorResponse &&
        (err.status === 401 || err.status === 403)
      ) {
        this.accessDenied.set(true);
      }
      this.error.set(
        err instanceof HttpErrorResponse
          ? err.error?.message || 'Unable to load admin dashboard.'
          : 'Unable to load admin dashboard.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async cancelAuction(auction: AdminAuction): Promise<void> {
    if (this.cancelingId()) return;
    const headers = this.headers();
    if (!headers) return;

    const confirmed = window.confirm(
      `Force-cancel live auction "${auction.title}"? This cannot be undone.`,
    );
    if (!confirmed) return;

    this.cancelingId.set(auction.id);
    this.error.set('');
    this.message.set('');
    try {
      await firstValueFrom(
        this.http.post(
          `${this.apiUrl}/auctions/${auction.id}/cancel`,
          {},
          { headers },
        ),
      );
      await this.loadAll(true);
      this.message.set(`Auction "${auction.title}" canceled.`);
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? err.error?.message || 'Could not cancel auction.'
          : 'Could not cancel auction.',
      );
    } finally {
      this.cancelingId.set(null);
    }
  }

  openBidPolicies(): void {
    void this.router.navigateByUrl('/admin/bid-policies');
  }
}