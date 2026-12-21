import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonToolbar } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

interface ExploreCategory {
  id: string;
  name: string;
}

interface ExploreAuction {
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
  selector: 'app-tab2',
  templateUrl: 'tab2.page.html',
  styleUrls: ['tab2.page.scss'],
  imports: [CommonModule, RouterLink, IonHeader, IonToolbar, IonContent],
})
export class Tab2Page {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = environment.apiUrl;

  readonly categories = signal<ExploreCategory[]>([]);
  readonly endingSoon = signal<ExploreAuction[]>([]);
  readonly upcoming = signal<ExploreAuction[]>([]);
  readonly selectedCategory = signal('');
  readonly loading = signal(false);
  readonly error = signal('');

  ionViewWillEnter(): void {
    void this.loadExplore();
  }

  selectCategory(categoryId: string): void {
    this.selectedCategory.set(this.selectedCategory() === categoryId ? '' : categoryId);
    void this.loadAuctions();
  }

  imageUrl(path: string | null): string {
    if (!path) return '';
    return path.startsWith('/uploads/') ? `${this.apiUrl}${path}` : path;
  }

  async loadExplore(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const catRes = await firstValueFrom(
        this.http.get<{ data: ExploreCategory[] }>(`${this.apiUrl}/api/categories`),
      );
      this.categories.set(catRes.data ?? []);
      await this.loadAuctions();
    } catch {
      this.error.set('Could not load discovery feed.');
      this.loading.set(false);
    }
  }

  async loadAuctions(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      let liveParams = new HttpParams().set('status', 'live').set('sort', 'ending_soon').set('page', 1);
      let upParams = new HttpParams().set('status', 'upcoming').set('sort', 'ending_soon').set('page', 1);
      if (this.selectedCategory()) {
        liveParams = liveParams.set('category', this.selectedCategory());
        upParams = upParams.set('category', this.selectedCategory());
      }

      const [liveRes, upRes] = await Promise.all([
        firstValueFrom(this.http.get<{ data: ExploreAuction[] }>(`${this.apiUrl}/api/auctions`, { params: liveParams })),
        firstValueFrom(this.http.get<{ data: ExploreAuction[] }>(`${this.apiUrl}/api/auctions`, { params: upParams })),
      ]);

      this.endingSoon.set((liveRes.data ?? []).slice(0, 4));
      this.upcoming.set((upRes.data ?? []).slice(0, 4));
    } catch {
      this.error.set('Could not load auctions right now.');
    } finally {
      this.loading.set(false);
    }
  }
}