import { Component, computed, inject, signal } from '@angular/core';

import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

import { IonHeader, IonToolbar, IonTitle, IonButtons,IonButton, IonBackButton, IonContent } from '@ionic/angular';

type OrderView = 'purchases' | 'sales';

interface BidMobOrder {
  id: string;
  auction_id: string;
  buyer_id: string;
  seller_id: string;
  product_title: string;
  winning_amount: string | number;
  status: string;
  buyer_name: string;
  seller_name: string;
  auction_ended_at: string;
  created_at: string;
  updated_at: string;
}

interface OrdersResponse {
  success: boolean;
  count: number;
  data: BidMobOrder[];
}

@Component({
  selector: 'app-orders',
  templateUrl: './orders.page.html',
  styleUrls: ['./orders.page.scss'],
  standalone: true,
  imports: [CommonModule, IonHeader, IonToolbar, IonTitle,IonButton, IonButtons, IonBackButton, IonContent],
})
export class OrdersPage {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly apiUrl = environment.apiUrl;

  readonly purchases = signal<BidMobOrder[]>([]);
  readonly sales = signal<BidMobOrder[]>([]);

  readonly selectedView = signal<OrderView>('purchases');

  readonly loading = signal(false);
  readonly error = signal('');

  readonly visibleOrders = computed(() => (this.selectedView() === 'purchases' ? this.purchases() : this.sales()));

  ionViewWillEnter() {
    const view = this.route.snapshot.queryParamMap.get('view');

    this.selectedView.set(view === 'sales' ? 'sales' : 'purchases');

    void this.loadOrders();
  }

  setView(view: OrderView) {
    this.selectedView.set(view);
  }

  async loadOrders() {
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.purchases.set([]);
      this.sales.set([]);
      this.router.navigateByUrl('/auth');
      return;
    }

    this.loading.set(true);
    this.error.set('');

    // Clear previous data before loading another session.
    this.purchases.set([]);
    this.sales.set([]);

    const options = {
      headers: new HttpHeaders({
        Authorization: `Bearer ${token}`,
      }),
    };

    try {
      const [purchasesResponse, salesResponse] = await Promise.all([
        firstValueFrom(this.http.get<OrdersResponse>(`${this.apiUrl}/api/orders/me/purchases`, options)),
        firstValueFrom(this.http.get<OrdersResponse>(`${this.apiUrl}/api/orders/me/sales`, options)),
      ]);

      // Do not display responses from a previous login.
      if (sessionStorage.getItem('bidmob_token') !== token) {
        return;
      }

      this.purchases.set(purchasesResponse.data);
      this.sales.set(salesResponse.data);
    } catch (err) {
      console.error('Orders loading error:', err);

      if (sessionStorage.getItem('bidmob_token') === token) {
        this.error.set('Could not load your orders.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  statusLabel(status: string): string {
    const labels: Record<string, string> = {
      awaiting_payment: 'Awaiting Payment',
      paid: 'Paid',
      shipped: 'Shipped',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
    };

    return labels[status] ?? status;
  }

  openAuction(order: BidMobOrder) {
    this.router.navigateByUrl(`/tabs/tab1/auction/${order.auction_id}`);
  }

  openOrder(order: BidMobOrder) {
    this.router.navigateByUrl(`/order-details/${order.id}`);
  }
}
