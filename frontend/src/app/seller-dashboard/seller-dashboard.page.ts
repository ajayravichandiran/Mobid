import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Router } from '@angular/router';

import { IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonContent, IonButton } from '@ionic/angular';

type AuctionFilter = 'all' | 'active' | 'scheduled' | 'ended';

interface SellerAuction {
  auction_id: string;
  product_id: string;
  title: string;
  description: string | null;
  condition: string;
  auction_status: string;
  starting_price: number | string;
  current_bid: number | string | null;
  start_at: string;
  end_at: string;
  bid_count: number;
  image_url: string | null;
  winning_amount: number | string | null;
  winner_id: string | null;
}

interface SellerStats {
  totalListings: number;
  activeAuctions: number;
  scheduledAuctions: number;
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
  imports: [CommonModule, IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonContent, IonButton],
})
export class SellerDashboardPage {
  private http = inject(HttpClient);
  private router = inject(Router);

  private readonly apiUrl = 'http://localhost:5000';

  readonly auctions = signal<SellerAuction[]>([]);

  readonly stats = signal<SellerStats>({
    totalListings: 0,
    activeAuctions: 0,
    scheduledAuctions: 0,
    endedAuctions: 0,
    totalBids: 0,
  });

  readonly selectedFilter = signal<AuctionFilter>('all');
  readonly loading = signal(false);
  readonly error = signal('');

  readonly filteredAuctions = computed(() => {
    const filter = this.selectedFilter();
    const now = Date.now();

    if (filter === 'all') {
      return this.auctions();
    }

    return this.auctions().filter((auction) => {
      const start = new Date(auction.start_at).getTime();
      const end = new Date(auction.end_at).getTime();

      if (filter === 'active') {
        return auction.auction_status === 'live' && start <= now && end > now;
      }

      if (filter === 'scheduled') {
        return auction.auction_status === 'live' && start > now;
      }

      return auction.auction_status === 'ended' || end <= now;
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

  auctionStatus(auction: SellerAuction): string {
    if (auction.auction_status === 'ended') {
      return 'Ended';
    }

    const now = Date.now();

    if (new Date(auction.end_at).getTime() <= now) {
      return 'Ended';
    }

    if (new Date(auction.start_at).getTime() > now) {
      return 'Scheduled';
    }

    return auction.auction_status === 'live' ? 'Live' : auction.auction_status;
  }

  imageUrl(path: string | null): string | null {
    if (!path) return null;

    if (/^https?:\/\//i.test(path)) {
      return path;
    }

    return `${this.apiUrl}/${path.replace(/^\/+/, '')}`;
  }

  openAuction(auction: SellerAuction) {
    this.router.navigateByUrl(`/tabs/tab1/auction/${auction.auction_id}`);
  }

  openResults(auction: SellerAuction) {
    console.log('View Results clicked:', auction.auction_id);

    this.router.navigateByUrl(`/seller-auction-result/${auction.auction_id}`);
  }

  openSellerOrders() {
    this.router.navigateByUrl('/orders?view=sales');
  }
  goToSell() {
    this.router.navigateByUrl('/tabs/tab3');
  }
}
