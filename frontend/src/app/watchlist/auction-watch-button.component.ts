import { HttpClient, HttpHeaders } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  Input,
  OnInit,
  inject,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { IonButton } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

@Component({
  selector: 'app-auction-watch-button',
  standalone: true,
  imports: [IonButton],
  template: `
    <ion-button
      expand="block"
      fill="outline"
      [disabled]="busy() || !auctionId()"
      (click)="toggleWatch()">
      {{
        busy()
          ? 'Updating...'
          : saved()
            ? (upcoming ? '🔔 Live Alert Set' : '❤️ Saved to Watchlist')
            : (upcoming ? '🔔 Notify Me When Live' : '🔍 Save Auction')
      }}
    </ion-button>

    <p role="status">{{ message() }}</p>
  `
})
export class AuctionWatchButtonComponent implements OnInit {
  @Input() upcoming = false;

  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly apiUrl = environment.apiUrl;

  readonly auctionId = signal<string | null>(null);
  readonly saved = signal(false);
  readonly busy = signal(false);
  readonly message = signal('');

  ngOnInit() {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const id =
          params.get('id') ?? params.get('auctionId');

        this.auctionId.set(id);
        this.saved.set(false);
        void this.loadStatus();
      });
  }

  private headers(): HttpHeaders | null {
    const token = sessionStorage.getItem('bidmob_token');

    return token
      ? new HttpHeaders({
          Authorization: `Bearer ${token}`
        })
      : null;
  }

  async loadStatus() {
    const id = this.auctionId();
    const headers = this.headers();

    if (!id || !headers) return;

    try {
      const result = await firstValueFrom(
        this.http.get<{
          success: boolean;
          saved: boolean;
        }>(
          `${this.apiUrl}/api/watchlist/${id}/status`,
          { headers }
        )
      );

      if (this.auctionId() === id) {
        this.saved.set(result.saved);
      }
    } catch (error) {
      console.error('Watch status error:', error);
    }
  }

  async toggleWatch() {
    const id = this.auctionId();
    if (!id || this.busy()) return;

    const headers = this.headers();

    if (!headers) {
      await this.router.navigateByUrl('/auth');
      return;
    }

    this.busy.set(true);
    this.message.set('');

    try {
      const url = `${this.apiUrl}/api/watchlist/${id}`;

      const result = await firstValueFrom(
        this.saved()
          ? this.http.delete<{ saved: boolean }>(url, { headers })
          : this.http.post<{ saved: boolean }>(url, {}, { headers })
      );

      this.saved.set(result.saved);

      if (result.saved) {
        this.message.set(
          this.upcoming
            ? 'Alert set! You will be notified 15 minutes before and when this auction goes live.'
            : 'Auction saved successfully!'
        );
      } else {
        this.message.set(
          this.upcoming
            ? 'Go-live alert removed.'
            : 'Auction removed from watchlist.'
        );
      }
    } catch (error: any) {
      this.message.set(
        error?.error?.message ?? 'Could not update watchlist.'
      );
    } finally {
      this.busy.set(false);
    }
  }
}