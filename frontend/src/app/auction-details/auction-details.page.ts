import { Component, OnInit, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpClient, HttpHeaders, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { RecentlyViewedService } from '../core/services/recently-viewed.service';
import { io, Socket } from 'socket.io-client';
import { AuctionWatchButtonComponent } from '../watchlist/auction-watch-button.component';
import { IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonContent, IonButton } from '@ionic/angular';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';

interface Auction {
  id: string;
  seller_id: string;
  seller_name: string;
  title: string;
  description: string;
  category: string;
  condition: string;
  starting_price: string;
  current_bid: string | null;
  min_increment: string;
  image_url: string | null;
  bid_count: number;
  start_at: string;
  end_at: string;
  status: string;
  winning_amount: string | null;
  has_winner: boolean;
  closed_at: string | null;
}

interface Bid {
  id: string;
  amount: string;
  created_at: string;
}

interface BidUpdate {
  auctionId: string;
  currentBid: string;
  bidCount: number;
}

@Component({
  selector: 'app-auction-details',
  templateUrl: './auction-details.page.html',
  styleUrls: ['./auction-details.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    FormsModule,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonButton,
    AuctionWatchButtonComponent,
  ],
})
export class AuctionDetailsPage implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private http = inject(HttpClient);
  private recent = inject(RecentlyViewedService);
  private viewVersion = 0;
  private viewRecorded = false;
  private viewIdentity?: ReturnType<RecentlyViewedService['captureIdentity']>;

  private apiUrl = environment.apiUrl;
  private socket?: Socket;
  private timer?: ReturnType<typeof setInterval>;

  auction = signal<Auction | null>(null);
  bidHistory = signal<Bid[]>([]);

  loading = signal(false);
  bidding = signal(false);
  connected = signal(false);
  error = signal('');
  bidMessage = signal('');
  bidAccepted = signal(false);

  // Custom buyer bidding
  customBidAmount = '';

  minimumBidAmount = signal<string | null>(null);
  minimumIncrementAmount = signal<string | null>(null);

  bidRuleLoading = signal(false);
  bidRuleError = signal('');

  private bidRuleRequestSeq = 0;

  now = signal(Date.now());

  pendingBid = signal<{
    auctionId: string;
    amount: string;
    requestId: string;
  } | null>(null);

  ngOnInit() {
    this.timer = setInterval(() => {
      this.now.set(Date.now());
    }, 1000);
  }

  viewSellerStorefront(sellerId: string) {
    void this.router.navigateByUrl(`/seller/${sellerId}`);
  }

  ionViewWillEnter() {
    this.customBidAmount = '';
    this.minimumBidAmount.set(null);
    this.minimumIncrementAmount.set(null);
    this.bidRuleError.set('');

    if (this.pendingBid()?.auctionId !== this.auctionId()) {
      this.pendingBid.set(null);
    }
    this.viewVersion++;
    this.viewRecorded = false;
    this.viewIdentity = this.recent.captureIdentity();
    void this.loadAuction();
    void this.loadBidHistory();
    this.connectRealtime();
  }

  ionViewWillLeave() {
    this.viewVersion++;
    this.disconnectRealtime();
    this.bidRuleRequestSeq++;
  }

  ngOnDestroy() {
    this.viewVersion++;
    if (this.timer) clearInterval(this.timer);
    this.disconnectRealtime();
    this.bidRuleRequestSeq++;
  }

  private auctionId(): string {
    return this.route.snapshot.paramMap.get('id') || '';
  }

  async loadAuction() {
    const id = this.auctionId();
    if (!id) return;
    const viewVersion = this.viewVersion;

    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: Auction;
        }>(`${this.apiUrl}/api/auctions/${id}`),
      );

      this.auction.set(response.data);
      if (response.success && response.data?.id === id && viewVersion === this.viewVersion && this.auctionId() === id) {
        void this.loadBidRule();
      }
      if (
        response.success &&
        response.data?.id === id &&
        viewVersion === this.viewVersion &&
        this.auctionId() === id &&
        !this.viewRecorded &&
        this.viewIdentity
      ) {
        this.recent.record(id, this.viewIdentity);
        this.viewRecorded = true;
      }
    } catch {
      this.error.set('Unable to load auction.');
    } finally {
      this.loading.set(false);
    }
  }

  async loadBidHistory() {
    const id = this.auctionId();
    if (!id) return;

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: Bid[];
        }>(`${this.apiUrl}/api/auctions/${id}/bids`),
      );

      this.bidHistory.set(response.data);
    } catch {
      this.bidHistory.set([]);
    }
  }

  connectRealtime() {
    this.disconnectRealtime();

    const id = this.auctionId();
    if (!id) return;

    const socket = io(this.apiUrl, {
      autoConnect: false,
      auth: {
        token: sessionStorage.getItem('bidmob_token'),
      },
    });

    this.socket = socket;

    socket.on('connect', () => {
      this.connected.set(true);
      socket.emit('auction:join', id);

      void this.loadAuction();
      void this.loadBidHistory();
      void this.loadBidRule();
    });

    socket.on('disconnect', () => {
      this.connected.set(false);
    });

    socket.on('auction:bid', (update: BidUpdate) => {
      if (update.auctionId !== id) return;

      this.auction.update((item) => {
        if (!item) return item;

        const previous = Number(item.current_bid ?? item.starting_price);

        if (Number(update.currentBid) < previous) {
          return item;
        }

        return {
          ...item,
          current_bid: update.currentBid,
          bid_count: update.bidCount,
        };
      });
      
      void this.loadBidHistory();
      void this.loadBidRule();
    });

    socket.on(
      'auction:ended',
      (update: { auctionId: string; status: string; hasWinner: boolean; winningAmount: string | null }) => {
        if (update.auctionId !== id) return;

        this.auction.update((item) => {
          if (!item) return item;

          return {
            ...item,
            status: 'ended',
            has_winner: update.hasWinner,
            winning_amount: update.winningAmount,
          };
        });

        this.bidAccepted.set(false);

        this.bidMessage.set(
          update.hasWinner ? 'Auction completed! A winning bid was selected.' : 'Auction ended without any bids.',
        );

        void this.loadAuction();
        void this.loadBidHistory();
      },
    );

    socket.on('auction:started', (update: { auctionId: string }) => {
      if (update.auctionId !== id) return;

      void this.loadAuction();
      void this.loadBidRule();
    });

    socket.on(
      'notification:new',
      (notification: {
        auction_id: string;
        type: 'outbid' | 'won' | 'watch_starting' | 'watch_live';
        message: string;
      }) => {
        if (notification.auction_id !== id) return;

        this.bidAccepted.set(notification.type === 'won' || notification.type === 'watch_live');

        this.bidMessage.set(`🔔 ${notification.message}`);
      },
    );

    socket.connect();
  }

  disconnectRealtime() {
    if (this.socket) {
      this.socket.emit('auction:leave', this.auctionId());
      this.socket.disconnect();
      this.socket = undefined;
    }

    this.connected.set(false);
  }

  imageUrl(url: string | null): string {
    if (url?.startsWith('https://')) return url;
    if (!url?.startsWith('/uploads/')) return '';
    return `${this.apiUrl}${url}`;
  }

  currentPrice(item: Auction): number {
    return Number(item.current_bid ?? item.starting_price);
  }

  async loadBidRule() {
    const id = this.auctionId();
    if (!id) return;

    const requestSeq = ++this.bidRuleRequestSeq;
    const viewVersion = this.viewVersion;

    this.bidRuleLoading.set(true);
    this.bidRuleError.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          minimumBid: string;
          minimumIncrement: string;
          policyVersion: number | null;
        }>(`${this.apiUrl}/api/auctions/${id}/bid-rule`),
      );

      if (requestSeq !== this.bidRuleRequestSeq || viewVersion !== this.viewVersion || this.auctionId() !== id) {
        return;
      }

      this.minimumBidAmount.set(response.minimumBid);
      this.minimumIncrementAmount.set(response.minimumIncrement);

      // Do not overwrite an amount the buyer typed.
      if (!this.customBidAmount.trim()) {
        this.customBidAmount = response.minimumBid;
      }
    } catch {
      if (requestSeq !== this.bidRuleRequestSeq || viewVersion !== this.viewVersion) {
        return;
      }

      this.minimumBidAmount.set(null);
      this.minimumIncrementAmount.set(null);
      this.bidRuleError.set('Could not load the current minimum bid.');
    } finally {
      if (requestSeq === this.bidRuleRequestSeq) {
        this.bidRuleLoading.set(false);
      }
    }
  }

  private toBidPaise(value: string): bigint | null {
    const text = value.trim();

    if (!/^(0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text)) {
      return null;
    }

    const [whole, fraction = ''] = text.split('.');

    const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));

    return paise > 0n && paise <= 999999999999n ? paise : null;
  }

  canSubmitBid(item: Auction): boolean {
    if (this.bidding() || this.pendingBid()) {
      return false;
    }

    if (!this.isOpen(item) || this.bidRuleLoading() || this.bidRuleError()) {
      return false;
    }

    const amount = this.toBidPaise(this.customBidAmount);
    const minimum = this.toBidPaise(this.minimumBidAmount() ?? '');

    return amount !== null && minimum !== null && amount >= minimum;
  }

  canPlaceMinimumBid(item: Auction): boolean {
    return (
      !this.bidding() &&
      !this.pendingBid() &&
      this.isOpen(item) &&
      !this.bidRuleLoading() &&
      !this.bidRuleError() &&
      this.toBidPaise(this.minimumBidAmount() ?? '') !== null
    );
  }

  canRetryBid(item: Auction): boolean {
    return !this.bidding() && this.pendingBid()?.auctionId === item.id;
  }

  isUpcoming(item: Auction): boolean {
    return item.status === 'scheduled' && this.now() < new Date(item.start_at).getTime();
  }

  isOpen(item: Auction): boolean {
    return (
      item.status === 'live' &&
      this.now() >= new Date(item.start_at).getTime() &&
      this.now() < new Date(item.end_at).getTime()
    );
  }

  timeLeft(item: Auction): string {
    if (this.isUpcoming(item)) {
      const startSeconds = Math.max(0, Math.floor((new Date(item.start_at).getTime() - this.now()) / 1000));
      const h = Math.floor(startSeconds / 3600);
      const m = Math.floor((startSeconds % 3600) / 60);
      const s = startSeconds % 60;

      return `Starts in ${h}h ${m}m ${s}s`;
    }

    const seconds = Math.max(0, Math.floor((new Date(item.end_at).getTime() - this.now()) / 1000));

    if (seconds === 0) return 'Ended';

    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;

    return `${h}h ${m}m ${s}s`;
  }

  async placeBid(mode: 'minimum' | 'custom' | 'retry') {
    const item = this.auction();

    if (!item || this.bidding()) return;

    const existing = this.pendingBid();

    if (existing && existing.auctionId !== item.id) {
      this.pendingBid.set(null);
      return;
    }

    if (mode === 'retry') {
      if (!existing) return;
    } else {
      if (existing || !this.isOpen(item)) return;

      const valid = mode === 'minimum' ? this.canPlaceMinimumBid(item) : this.canSubmitBid(item);

      if (!valid) {
        this.bidAccepted.set(false);
        this.bidMessage.set('Enter a valid amount at or above the current minimum bid.');
        return;
      }
    }

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.pendingBid.set(null);
      this.router.navigateByUrl('/auth');
      return;
    }

    const attempt = existing ?? {
      auctionId: item.id,
      amount: mode === 'minimum' ? this.minimumBidAmount()! : this.customBidAmount.trim(),
      requestId: crypto.randomUUID(),
    };

    this.pendingBid.set(attempt);

    this.bidding.set(true);
    this.bidMessage.set('');
    this.bidAccepted.set(false);

    try {
      const response = await firstValueFrom(
        this.http.post<{
          success: boolean;
          alreadyProcessed?: boolean;
        }>(
          `${this.apiUrl}/api/auctions/${attempt.auctionId}/bids`,
          {
            amount: attempt.amount,
            requestId: attempt.requestId,
          },
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`,
            }),
          },
        ),
      );

      this.pendingBid.set(null);
      this.bidAccepted.set(true);

      this.bidMessage.set(
        response.alreadyProcessed
          ? 'Your earlier bid was already saved. No duplicate created.'
          : 'Bid placed successfully!',
      );

      await Promise.all([this.loadAuction(), this.loadBidHistory()]);
    } catch (err) {
      this.bidAccepted.set(false);

      if (err instanceof HttpErrorResponse) {
        const definitelyRejected = err.status >= 400 && err.status < 500 && err.status !== 408;

        if (definitelyRejected) {
          this.pendingBid.set(null);
        }

        const uncertain = err.status === 0 || err.status === 408 || err.status >= 500;

        this.bidMessage.set(
          uncertain
            ? 'Bid status uncertain. Retry to check the same request.'
            : typeof err.error?.message === 'string'
              ? err.error.message
              : 'Bid rejected.',
        );
      } else {
        this.bidMessage.set('Connection error. Retry the same bid request.');
      }

      await this.loadAuction();
    } finally {
      this.bidding.set(false);
    }
  }
}
