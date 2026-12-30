import { Router } from '@angular/router';
import { addIcons } from 'ionicons';
import { notificationsOutline } from 'ionicons/icons';
import { NotificationService } from '../core/services/notification.service';
import { RecentlyViewedService } from '../core/services/recently-viewed.service';
import { Component, ElementRef, OnInit, OnDestroy, ViewChild, inject, signal } from '@angular/core';

import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { environment } from '../../environments/environment';

import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonSearchbar,
  IonButton,
  IonButtons,
  IonIcon,
  IonBadge,
} from '@ionic/angular';

interface AuctionCard {
  id: string;
  name: string;
  category: string;
  price: number;
  bids: number;
  image: string;
  emoji: string;
  color: string;
  startsAt: number;
  endsAt: number;
}

interface AuctionRow {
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

@Component({
  selector: 'app-tab1',
  templateUrl: 'tab1.page.html',
  styleUrls: ['tab1.page.scss'],
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonContent,
    IonIcon,
    IonBadge,
  ],
})
export class Tab1Page implements OnInit, OnDestroy {
  private http = inject(HttpClient);

  private apiUrl = environment.apiUrl;

  searchTerm = '';
  selectedCategory = '';
  minPrice = '';
  maxPrice = '';
  sort = 'ending_soon';
  page = 1;
  total = 0;
  totalPages = 0;

  now = signal(Date.now());
  statusFilter = signal<'live' | 'upcoming'>('live');

  categories = signal<{ id: string; name: string }[]>([]);
  products = signal<AuctionCard[]>([]);
  suggestions = signal<AuctionCard[]>([]);
  showSuggestions = signal(false);

  @ViewChild('auctionResults', { read: ElementRef })
  private auctionResults?: ElementRef<HTMLElement>;

  get selectedCategoryName(): string {
    return this.categories().find((category) => category.id === this.selectedCategory)?.name ?? 'Selected category';
  }

  loading = signal(false);
  error = signal('');
  categoryError = signal('');

  private timer?: ReturnType<typeof setInterval>;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private auctionRequest?: Subscription;
  private categoryRequest?: Subscription;

  private router = inject(Router);

  readonly notifications = inject(NotificationService);
  readonly recent = inject(RecentlyViewedService);

  constructor() {
    addIcons({
      notificationsOutline,
    });
  }

  openNotifications() {
    this.router.navigateByUrl('/notifications');
  }

  ngOnInit() {
    this.timer = setInterval(() => {
      this.now.set(Date.now());
    }, 1000);
  }

  ionViewWillEnter() {
    this.recent.activate();
    this.loadCategories();
    this.loadAuctions();
  }

  ionViewWillLeave() {
    this.recent.deactivate();
  }

  ngOnDestroy() {
    this.recent.deactivate();
    if (this.timer) clearInterval(this.timer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.auctionRequest?.unsubscribe();
    this.categoryRequest?.unsubscribe();
  }

  loadCategories() {
    this.categoryRequest?.unsubscribe();
    this.categoryError.set('');
    this.categoryRequest = this.http
      .get<{ data: { id: string; name: string }[] }>(`${this.apiUrl}/api/categories`)
      .subscribe({
        next: (response) => this.categories.set(response.data),
        error: () => this.categoryError.set('Could not load categories. Please retry.'),
      });
  }

  retry() {
    this.loadAuctions();
    this.loadCategories();
  }

  searchChanged() {
    this.auctionRequest?.unsubscribe();

    this.suggestions.set([]);
    this.showSuggestions.set(false);
    this.loading.set(true);

    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }

    this.searchTimer = setTimeout(() => {
      this.filtersChanged();
    }, 300);
  }

  hideSuggestions() {
    this.showSuggestions.set(false);
  }

  openSuggestions() {
    if (this.searchTerm.trim().length >= 2 && this.suggestions().length > 0) {
      this.showSuggestions.set(true);
    }
  }

  filtersChanged() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.page = 1;
    this.loadAuctions();
  }

  selectCategory(categoryId: string): void {
    this.selectedCategory = categoryId;
    this.filtersChanged();
    this.auctionResults?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  changePage(page: number) {
    this.page = page;
    this.loadAuctions();
  }

  loadAuctions() {
    this.auctionRequest?.unsubscribe();
    this.error.set('');
    const pricePattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
    if (
      (this.minPrice && !pricePattern.test(this.minPrice)) ||
      (this.maxPrice && !pricePattern.test(this.maxPrice)) ||
      (this.minPrice && this.maxPrice && Number(this.minPrice) > Number(this.maxPrice))
    ) {
      this.products.set([]);
      this.suggestions.set([]);
      this.showSuggestions.set(false);
      this.total = 0;
      this.totalPages = 0;
      this.loading.set(false);
      this.error.set('Enter valid prices with at most two decimal places; minimum must not exceed maximum.');
      return;
    }
    this.loading.set(true);
    let params = new HttpParams().set('page', this.page).set('sort', this.sort).set('status', this.statusFilter());
    if (this.searchTerm.trim()) params = params.set('search', this.searchTerm.trim());
    if (this.selectedCategory) params = params.set('category', this.selectedCategory);
    if (this.minPrice) params = params.set('minPrice', this.minPrice);
    if (this.maxPrice) params = params.set('maxPrice', this.maxPrice);
    this.auctionRequest = this.http
      .get<{ data: AuctionRow[]; pagination: { total: number; totalPages: number } }>(`${this.apiUrl}/api/auctions`, {
        params,
      })
      .subscribe({
        next: (response) => {
          this.products.set(
            response.data.map((item) => ({
              id: item.id,
              name: item.title,
              category: item.category,
              price: Number(item.current_bid ?? item.starting_price),
              bids: item.bid_count,
              image: item.image_url?.startsWith('/uploads/') ? `${this.apiUrl}${item.image_url}` : item.image_url?.startsWith('https://') ? item.image_url : '',
              emoji: '??',
              color: 'uploaded',
              startsAt: new Date(item.start_at).getTime(),
              endsAt: new Date(item.end_at).getTime(),
            })),
          );
          

          if (this.page === 1 && this.searchTerm.trim().length >= 2) {
            this.suggestions.set(this.products().slice(0, 5));

            this.showSuggestions.set(this.suggestions().length > 0);
          } else {
            this.suggestions.set([]);
            this.showSuggestions.set(false);
          }

          this.total = response.pagination.total;
          this.totalPages = response.pagination.totalPages;
          this.loading.set(false);
        },

        error: () => {
          this.products.set([]);
          this.suggestions.set([]);
          this.showSuggestions.set(false);
          this.total = 0;
          this.totalPages = 0;
          this.loading.set(false);
          this.error.set('Could not load auctions. Please retry.');
        },
      });
  }

  recentImage(url: string | null): string {
    return url?.startsWith('/uploads/') ? `${this.apiUrl}${url}` : url?.startsWith('https://') ? url : '';
  }

  recentStatus(status: string, endsAt: string): string {
    const end = new Date(endsAt).getTime();
    return status !== 'live' || end <= this.now() ? 'Ended' : this.timeLeft(end);
  }

  setStatusFilter(status: 'live' | 'upcoming') {
    this.statusFilter.set(status);
    this.page = 1;
    this.loadAuctions();
  }

  startsIn(startsAt: number): string {
    const seconds = Math.max(0, Math.floor((startsAt - this.now()) / 1000));

    if (seconds === 0) return 'Starting now';

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    return `Starts in ${hours}h ${minutes}m ${secs}s`;
  }

  timeLeft(endsAt: number): string {
    const seconds = Math.max(0, Math.floor((endsAt - this.now()) / 1000));

    if (seconds === 0) return 'Ended';

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    return `${hours}h ${minutes}m ${secs}s`;
  }

  isUrgent(endsAt: number): boolean {
    const remaining = endsAt - this.now();
    return remaining > 0 && remaining < 15 * 60 * 1000;
  }
}
