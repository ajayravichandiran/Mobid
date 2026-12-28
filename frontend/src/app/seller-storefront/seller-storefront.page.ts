import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import {
  IonHeader,
  IonToolbar,
  IonButtons,
  IonBackButton,
  IonTitle,
  IonContent,
  IonSpinner,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonBadge,
  IonButton,
} from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

interface SellerInfo {
  id: string;
  name: string;
  member_since: string;
  total_reviews: number;
  average_rating: number;
  five_star_reviews: number;
}

interface SellerListing {
  auction_id: string;
  product_title: string;
  end_at: string;
}

interface SellerReview {
  rating: number;
  comment: string;
  created_at: string;
}

interface Storefront {
  seller: SellerInfo;
  active_listings: SellerListing[];
  recent_reviews: SellerReview[];
}

interface StorefrontResponse {
  success: boolean;
  data: Storefront;
}

@Component({
  selector: 'app-seller-storefront',
  standalone: true,

  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonSpinner,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardTitle,
    IonCardSubtitle,
    IonBadge,
    IonButton,
  ],

  templateUrl: './seller-storefront.page.html',
  styleUrls: ['./seller-storefront.page.scss'],
})
export class SellerStorefrontPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly apiUrl = environment.apiUrl;

  readonly storefront = signal<Storefront | null>(null);
  readonly loading = signal(true);
  readonly errorMessage = signal('');

  private requestNumber = 0;

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const sellerId = params.get('sellerId');

      if (!sellerId) {
        this.loading.set(false);
        this.errorMessage.set('Seller ID missing.');
        return;
      }

      void this.loadStorefront(sellerId);
    });
  }

  async loadStorefront(sellerId: string) {
    const currentRequest = ++this.requestNumber;

    this.loading.set(true);
    this.errorMessage.set('');
    this.storefront.set(null);

    try {
      const response = await firstValueFrom(
        this.http.get<StorefrontResponse>(`${this.apiUrl}/api/sellers/${sellerId}`),
      );

      if (currentRequest !== this.requestNumber) return;

      this.storefront.set(response.data);
    } catch (error) {
      if (currentRequest !== this.requestNumber) return;

      this.errorMessage.set(
        error instanceof HttpErrorResponse && error.status === 404
          ? 'Seller not found.'
          : 'Could not load the seller storefront.',
      );
    } finally {
      if (currentRequest === this.requestNumber) {
        this.loading.set(false);
      }
    }
  }

  viewAuction(auctionId: string) {
    // Use the same auction URL as your existing
    // working View Original Auction button.
    void this.router.navigateByUrl(`/tabs/tab1/auction/${auctionId}`);
  }
}
