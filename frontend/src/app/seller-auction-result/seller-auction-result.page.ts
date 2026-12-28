
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonBackButton,
  IonContent,
  IonButton
} from '@ionic/angular';

interface AuctionResult {
  auction_id: string;
  product_title: string;
  auction_status: string;
  starting_price: string | number;
  current_bid: string | number | null;
  winning_amount: string | number | null;
  winner_id: string | null;
  winner_name: string | null;
  total_bids: number;
  end_at: string;
  closed_at: string | null;
  hasWinner: boolean;
  isEnded: boolean;
}

interface ResultResponse {
  success: boolean;
  data: AuctionResult;
}

@Component({
  selector: 'app-seller-auction-result',
  templateUrl: './seller-auction-result.page.html',
  styleUrls: ['./seller-auction-result.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonButton
  ]
})
export class SellerAuctionResultPage {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private apiUrl = environment.apiUrl;

  readonly result = signal<AuctionResult | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  ionViewWillEnter() {
    void this.loadResult();
  }

  async loadResult() {
    const id = this.route.snapshot.paramMap.get('id');
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    if (!id) {
      this.error.set('Missing auction ID.');
      return;
    }

    this.result.set(null);
    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<ResultResponse>(
          `${this.apiUrl}/api/seller/auctions/${id}/result`,
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`
            })
          }
        )
      );

      this.result.set(response.data);
    } catch (error) {
      console.error('Auction result error:', error);
      this.error.set(
        'Could not load results. Check your account and auction.'
      );
    } finally {
      this.loading.set(false);
    }
  }

  openAuction() {
    const item = this.result();
    if (!item) return;

    this.router.navigateByUrl(
      `/tabs/tab1/auction/${item.auction_id}`
    );
  }
}
