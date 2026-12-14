import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';

import { IonHeader, IonToolbar, IonTitle, IonContent, IonButtons, IonBackButton, IonButton } from '@ionic/angular';

import { NotificationService, BidMobNotification } from '../core/services/notification.service';

import { AuthService } from '../core/services/auth.service';

@Component({
  selector: 'app-notifications',
  templateUrl: './notifications.page.html',
  styleUrls: ['./notifications.page.scss'],
  standalone: true,
  imports: [CommonModule, IonHeader, IonToolbar, IonTitle, IonContent, IonButtons, IonBackButton, IonButton],
})
export class NotificationsPage {
  private router = inject(Router);

  readonly notifications = inject(NotificationService);
  readonly user = inject(AuthService).user;

  ionViewWillEnter() {
    void this.notifications.refresh();
  }

  refresh() {
    void this.notifications.refresh();
  }

  async openNotification(item: BidMobNotification) {
    await this.notifications.markRead(item.id);

    if ((item.type === 'paid' || item.type === 'shipped' || item.type === 'delivered') && item.order_id) {
      await this.router.navigateByUrl(`/order-details/${item.order_id}`);
      return;
    }

    await this.router.navigateByUrl(`/tabs/tab1/auction/${item.auction_id}`);
  }

  login() {
    this.router.navigateByUrl('/auth');
  }
}
