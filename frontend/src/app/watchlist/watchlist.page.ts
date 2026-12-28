
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonHeader,
  IonToolbar,
  IonButtons,
  IonBackButton,
  IonTitle,
  IonContent,
  IonButton,
  IonSpinner,
  IonCard,
  IonCardContent,
  IonBadge
} from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

interface WatchedAuction {
  auction_id: string;
  product_title: string;
  status: string;
  end_at: string;
  saved_at: string;
  is_live: boolean;
}

@Component({
  selector: 'app-watchlist',
  standalone: true,
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonButton,
    IonSpinner,
    IonCard,
    IonCardContent,
    IonBadge
  ],
  templateUrl: './watchlist.page.html',
  styleUrls: ['./watchlist.page.scss']
})
export class WatchlistPage {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly apiUrl = environment.apiUrl;

  readonly auctions = signal<WatchedAuction[]>([]);
  readonly loading = signal(false);
  readonly removingId = signal<string | null>(null);
  readonly errorMessage = signal('');

  ionViewWillEnter() {
    void this.loadWatchlist();
  }

  private headers(): HttpHeaders | null {
    const token = sessionStorage.getItem('bidmob_token');

    return token
      ? new HttpHeaders({
          Authorization: `Bearer ${token}`
        })
      : null;
  }

  async loadWatchlist() {
    const headers = this.headers();

    if (!headers) {
      this.auctions.set([]);
      this.errorMessage.set('Please log in to view your watchlist.');
      return;
    }

    this.loading.set(true);
    this.errorMessage.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: WatchedAuction[];
        }>(
          `${this.apiUrl}/api/watchlist/me`,
          { headers }
        )
      );

      this.auctions.set(response.data);

    } catch (error) {
      console.error('Watchlist error:', error);
      this.errorMessage.set('Could not load your watchlist.');

    } finally {
      this.loading.set(false);
    }
  }

  viewAuction(id: string) {
    void this.router.navigateByUrl(
      `/tabs/tab1/auction/${id}`
    );
  }

  async removeAuction(id: string) {
    const headers = this.headers();

    if (!headers || this.removingId()) return;

    this.removingId.set(id);

    try {
      await firstValueFrom(
        this.http.delete(
          `${this.apiUrl}/api/watchlist/${id}`,
          { headers }
        )
      );

      this.auctions.update(items =>
        items.filter(item => item.auction_id !== id)
      );

    } catch (error) {
      console.error('Remove watchlist error:', error);
      this.errorMessage.set('Could not remove the auction.');

    } finally {
      this.removingId.set(null);
    }
  }
}
