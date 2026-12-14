import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Router } from '@angular/router';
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

type AuctionFilter = 'all' | 'review' | 'active' | 'scheduled' | 'ended';

interface SellerAuction {
  auction_id: string | null;
  product_id: string;
  title: string;
  description: string | null;
  condition: string;
  product_status: string;
  expected_price: number | string | null;
  fair_price: number | string | null;
  duration_hours: number;
  scheduled_start_at: string | null;
  admin_note: string | null;
  auction_status: string | null;
  starting_price: number | string | null;
  current_bid: number | string | null;
  start_at: string | null;
  end_at: string | null;
  bid_count: number;
  image_url: string | null;
  winning_amount: number | string | null;
  winner_id: string | null;
}

interface SellerStats {
  totalListings: number;
  activeAuctions: number;
  scheduledAuctions: number;
  pendingReview: number;
  endedAuctions: number;
  totalBids: number;
}

interface SellerDashboardResponse {
  success: boolean;
  stats: SellerStats;
  data: SellerAuction[];
}

@Component({
  selector: 'app-seller-dashboard',
  templateUrl: './seller-dashboard.page.html',
  styleUrls: ['./seller-dashboard.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonButton,
  ],
})
export class SellerDashboardPage {
  private http = inject(HttpClient);
  private router = inject(Router);
  private readonly apiUrl = environment.apiUrl;

  readonly auctions = signal<SellerAuction[]>([]);

  readonly stats = signal<SellerStats>({
    totalListings: 0,
    activeAuctions: 0,
    scheduledAuctions: 0,
    pendingReview: 0,
    endedAuctions: 0,
    totalBids: 0,
  });

  readonly selectedFilter = signal<AuctionFilter>('all');
  readonly loading = signal(false);
  readonly processingProductId = signal<string | null>(null);
  readonly error = signal('');
  readonly actionMessage = signal('');

  readonly filteredAuctions = computed(() => {
    const filter = this.selectedFilter();
    const now = Date.now();

    if (filter === 'all') {
      return this.auctions();
    }

    return this.auctions().filter((item) => {
      if (filter === 'review') {
        return ['pending_review', 'price_approval_pending', 'rejected'].includes(item.product_status);
      }

      if (!item.auction_id || !item.start_at || !item.end_at) {
        return false;
      }

      const start = new Date(item.start_at).getTime();
      const end = new Date(item.end_at).getTime();

      if (filter === 'active') {
        return item.auction_status === 'live' && start <= now && end > now;
      }

      if (filter === 'scheduled') {
        return item.auction_status === 'scheduled' || (item.auction_status === 'live' && start > now);
      }

      return item.auction_status === 'ended' || end <= now;
    });
  });

  ionViewWillEnter() {
    void this.loadDashboard();
  }

  async loadDashboard() {
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<SellerDashboardResponse>(`${this.apiUrl}/api/seller/dashboard`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      this.auctions.set(response.data);
      this.stats.set(response.stats);
    } catch (error) {
      console.error('Seller dashboard error:', error);
      this.error.set('Unable to load seller listings.');
    } finally {
      this.loading.set(false);
    }
  }

  setFilter(filter: AuctionFilter) {
    this.selectedFilter.set(filter);
  }

  auctionStatus(item: SellerAuction): string {
    if (item.product_status === 'pending_review') {
      return 'Pending Admin Review';
    }
    if (item.product_status === 'price_approval_pending') {
      return 'Approve Fair Price';
    }
    if (item.product_status === 'rejected') {
      return 'Declined / Rejected';
    }
    if (item.auction_status === 'ended') {
      return 'Ended';
    }

    const now = Date.now();
    if (item.end_at && new Date(item.end_at).getTime() <= now) {
      return 'Ended';
    }
    if (item.auction_status === 'scheduled' || (item.start_at && new Date(item.start_at).getTime() > now)) {
      return 'Upcoming';
    }

    return item.auction_status === 'live' ? 'Live' : (item.auction_status ?? 'Draft');
  }

  async respondToFairPrice(item: SellerAuction, decision: 'approve' | 'reject') {
    if (this.processingProductId()) return;
    const token = sessionStorage.getItem('bidmob_token');
    if (!token) return;

    const confirmed = window.confirm(
      decision === 'approve'
        ? `Approve fair starting price of ₹${item.fair_price} for "${item.title}" and publish to Upcoming Auctions?`
        : `Decline the proposed price for "${item.title}"?`,
    );
    if (!confirmed) return;

    this.processingProductId.set(item.product_id);
    this.error.set('');
    this.actionMessage.set('');

    try {
      const endpoint = decision === 'approve' ? 'approve-price' : 'reject-price';
      const res = await firstValueFrom(
        this.http.post<{ success: boolean; message: string }>(
          `${this.apiUrl}/api/products/${item.product_id}/${endpoint}`,
          {},
          { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) },
        ),
      );
      await this.loadDashboard();
      this.actionMessage.set(res.message);
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? err.error?.message || 'Could not process your response.'
          : 'Could not process your response.',
      );
    } finally {
      this.processingProductId.set(null);
    }
  }

  imageUrl(path: string | null): string | null {
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) return path;
    return `${this.apiUrl}/${path.replace(/^\/+/, '')}`;
  }

  openAuction(auction: SellerAuction) {
    if (!auction.auction_id) return;
    this.router.navigateByUrl(`/tabs/tab1/auction/${auction.auction_id}`);
  }

  openResults(auction: SellerAuction) {
    if (!auction.auction_id) return;
    this.router.navigateByUrl(`/seller-auction-result/${auction.auction_id}`);
  }

  openSellerOrders() {
    this.router.navigateByUrl('/orders?view=sales');
  }

  goToSell() {
    this.router.navigateByUrl('/tabs/tab3');
  }
}