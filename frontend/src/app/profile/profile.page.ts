import { Component, inject, computed } from '@angular/core';
import { Router } from '@angular/router';

import { IonHeader, IonToolbar, IonTitle, IonContent, IonButton } from '@ionic/angular';

import { AuthService } from '../core/services/auth.service';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.page.html',
  styleUrls: ['./profile.page.scss'],
  standalone: true,
  imports: [IonHeader, IonToolbar, IonTitle, IonContent, IonButton],
})
export class ProfilePage {
  private auth = inject(AuthService);
  private router = inject(Router);

  private sellerRouter = inject(Router);

  openSellerDashboard() {
    this.sellerRouter.navigateByUrl('/seller-dashboard');
  }

  private ordersRouter = inject(Router);

  openMyPurchases() {
    this.ordersRouter.navigateByUrl('/orders?view=purchases');
  }

  openWatchlist() {
    this.router.navigateByUrl('/watchlist');
  }

  user = this.auth.user;

  initials = computed(() => {
    const name = this.user()?.name || '';

    return (
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join('') || '?'
    );
  });

  login() {
    this.router.navigateByUrl('/auth');
  }

  logout() {
    this.auth.logout();
    this.router.navigateByUrl('/auth', {
      replaceUrl: true,
    });
  }

  explore() {
    this.router.navigateByUrl('/tabs/tab2');
  }

  sell() {
    this.router.navigateByUrl('/tabs/tab3');
  }
}
