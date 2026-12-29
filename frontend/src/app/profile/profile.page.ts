import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../environments/environment';
import { IonHeader, IonToolbar, IonContent, IonButton } from '@ionic/angular';
import { AuthService } from '../core/services/auth.service';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.page.html',
  styleUrls: ['./profile.page.scss'],
  standalone: true,
  imports: [IonHeader, IonToolbar, IonContent, IonButton],
})
export class ProfilePage implements OnInit {
  private auth = inject(AuthService);
  private router = inject(Router);

  private sellerRouter = inject(Router);
  private readonly http = inject(HttpClient);
  readonly isAdmin = signal(false);
  private adminCheckInFlight = false;

  ngOnInit(): void {
    void this.checkAdminAccess();
  }

  ionViewWillEnter(): void {
    void this.checkAdminAccess();
  }

  private async checkAdminAccess(): Promise<void> {
    const token = sessionStorage.getItem('bidmob_token');
    if (!token) {
      this.isAdmin.set(false);
      return;
    }
    if (this.adminCheckInFlight) {
      return;
    }

    this.adminCheckInFlight = true;
    try {
      const res = await firstValueFrom(
        this.http.get<{ success: boolean; isAdmin: boolean }>(
          `${environment.apiUrl}/api/admin/me`,
          { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) },
        ),
      );
      if (sessionStorage.getItem('bidmob_token') === token) {
        this.isAdmin.set(Boolean(res?.isAdmin));
      }
    } catch {
      if (sessionStorage.getItem('bidmob_token') === token) {
        this.isAdmin.set(false);
      }
    } finally {
      this.adminCheckInFlight = false;
    }
  }

  openAdminDashboard(): void {
    void this.router.navigateByUrl('/admin');
  }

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
    this.isAdmin.set(false);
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
