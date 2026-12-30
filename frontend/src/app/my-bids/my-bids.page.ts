
import {
  Component,
  inject,
  signal,
  computed
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';

import {
  HttpClient,
  HttpHeaders,
  HttpErrorResponse
} from '@angular/common/http';

import { firstValueFrom } from 'rxjs';

import {
  IonHeader,
  IonToolbar,
  IonContent,
  IonButton
} from '@ionic/angular';

import { AuthService } from '../core/services/auth.service';
import { environment } from '../../environments/environment';

type BidStatus =
  | 'leading'
  | 'outbid'
  | 'won'
  | 'lost'
  | 'closing'
  | 'scheduled'
  | 'cancelled';

type FilterType = 'active' | 'won' | 'lost' | 'all';

interface MyBid {
  auction_id: string;
  title: string;
  category: string;
  auction_status: string;
  bid_status: BidStatus;

  starting_price: string;
  current_bid: string | null;
  min_increment: string;

  my_highest_bid: string;
  my_last_bid_at: string;

  start_at: string;
  end_at: string;

  winning_amount: string | null;
  is_leading: boolean;
  image_url: string | null;
}

@Component({
  selector: 'app-my-bids',
  templateUrl: './my-bids.page.html',
  styleUrls: ['./my-bids.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonContent,
    IonButton
  ]
})
export class MyBidsPage {

  private http = inject(HttpClient);
  private router = inject(Router);
  private auth = inject(AuthService);

  private apiUrl = environment.apiUrl;

  bids = signal<MyBid[]>([]);
  loading = signal(false);
  error = signal('');
  loggedIn = signal(false);

  selectedFilter = signal<FilterType>('active');

  filters: { label: string; value: FilterType }[] = [
    { label: 'Active', value: 'active' },
    { label: 'Won', value: 'won' },
    { label: 'Lost', value: 'lost' },
    { label: 'All', value: 'all' }
  ];

  filteredBids = computed(() => {
    const filter = this.selectedFilter();

    return this.bids().filter(item => {
      if (filter === 'all') return true;

      if (filter === 'active') {
        return [
          'leading',
          'outbid',
          'closing',
          'scheduled'
        ].includes(item.bid_status);
      }

      return item.bid_status === filter;
    });
  });

  ionViewWillEnter() {
    void this.loadBids();
  }

  async loadBids() {
    const token = sessionStorage.getItem('bidmob_token');

    this.loggedIn.set(Boolean(token));

    if (!token) {
      this.bids.set([]);
      this.error.set('');
      return;
    }

    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: MyBid[];
        }>(`${this.apiUrl}/api/users/me/bids`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`
          })
        })
      );

      this.bids.set(response.data);

    } catch (err) {
      this.bids.set([]);

      if (
        err instanceof HttpErrorResponse &&
        err.status === 401
      ) {
        this.auth.logout();
        this.loggedIn.set(false);
        this.error.set('Your session has expired.');
      } else {
        this.error.set('Unable to load your bids.');
      }

    } finally {
      this.loading.set(false);
    }
  }

  changeFilter(filter: FilterType) {
    this.selectedFilter.set(filter);
  }

  countFor(filter: FilterType): number {
    if (filter === 'all') return this.bids().length;

    if (filter === 'active') {
      return this.bids().filter(item =>
        ['leading', 'outbid', 'closing', 'scheduled']
          .includes(item.bid_status)
      ).length;
    }

    return this.bids().filter(
      item => item.bid_status === filter
    ).length;
  }

  statusLabel(status: BidStatus): string {
    const labels: Record<BidStatus, string> = {
      leading: 'Highest Bidder',
      outbid: 'Outbid',
      won: 'Auction Won',
      lost: 'Auction Lost',
      closing: 'Finalizing',
      scheduled: 'Upcoming',
      cancelled: 'Cancelled'
    };

    return labels[status];
  }

  imageUrl(url: string | null): string {
    if (url?.startsWith('https://')) return url;
    if (!url?.startsWith('/uploads/')) return '';
    return `${this.apiUrl}${url}`;
  }

  openAuction(id: string) {
    this.router.navigateByUrl(`/tabs/tab1/auction/${id}`);
  }

  login() {
    this.router.navigateByUrl('/auth');
  }
}
