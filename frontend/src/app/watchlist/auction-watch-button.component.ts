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
  styles: [
    `
      :host {
        display: block;
      }

      ion-button.bm-watch-btn {
        margin: 0;
        height: 48px;
        font-weight: 700;
        font-size: 14px;
        text-transform: none;
        --border-radius: 12px;
        --border-width: 1.5px;
        --border-color: var(--bm-border);
        --color: var(--bm-foreground);
        --background: var(--bm-card);
      }

      ion-button.bm-watch-btn.is-notify {
        --background: var(--bm-primary);
        --color: var(--bm-primary-foreground);
        --border-width: 0;
        --box-shadow: var(--bm-shadow-cta);
      }

      ion-button.bm-watch-btn.is-alert-set {
        --background: var(--bm-live-soft);
        --color: var(--bm-live);
        --border-width: 2px;
        --border-color: var(--bm-live);
      }

      ion-button.bm-watch-btn.is-saved {
        --background: var(--bm-urgent-soft);
        --color: var(--bm-urgent);
        --border-color: var(--bm-urgent);
      }

      .watch-status {
        margin: 8px 0 0;
        padding: 10px 12px;
        border-radius: 10px;
        background: var(--bm-live-soft);
        color: var(--bm-live);
        font-size: 12.5px;
        font-weight: 600;
      }

      .watch-status:empty {
        display: none;
      }
    `,
  ],
  template: `
    <ion-button
      expand="block"
      class="bm-watch-btn"
      [fill]="upcoming && !saved() ? 'solid' : 'outline'"
      [class.is-notify]="upcoming && !saved()"
      [class.is-alert-set]="upcoming && saved()"
      [class.is-saved]="!upcoming && saved()"
      [disabled]="busy() || !auctionId()"
      (click)="toggleWatch()"
    >
      {{
        busy()
          ? 'Updating...'
          : saved()
            ? (upcoming ? 'Live Alert Set' : 'Saved to Watchlist')
            : (upcoming ? 'Notify Me When Live' : 'Save to Watchlist')
      }}
    </ion-button>

    <p class="watch-status" role="status">{{ message() }}</p>
  `,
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