
import { Injectable, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { io, Socket } from 'socket.io-client';

import { AuthService } from './auth.service';
import { environment } from '../../../environments/environment';


export interface BidMobNotification {
  id: string;
  auction_id: string;
  order_id: string | null;
  type: 'outbid' | 'won' | 'paid' | 'shipped' | 'delivered' | 'watch_ending';
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

interface NotificationResponse {
  success: boolean;
  unreadCount: number;
  data: BidMobNotification[];
}

@Injectable({
  providedIn: 'root'
})
export class NotificationService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = environment.apiUrl;

  private socket?: Socket;
  private activeUserId: string | null = null;
  private requestVersion = 0;

  readonly items = signal<BidMobNotification[]>([]);
  readonly unreadCount = signal(0);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly orderUpdated = signal<{ orderId: string; status: string; at: number } | null>(null);

  constructor() {
    effect(() => {
      const user = this.auth.user();

      if (user) {
        this.start(user.id);
      } else {
        this.stop();
      }
    });
  }

  private start(userId: string) {
    if (this.activeUserId === userId) return;

    this.stop();

    const token = sessionStorage.getItem('bidmob_token');
    if (!token) return;

    this.activeUserId = userId;

    this.socket = io(this.apiUrl, {
      auth: { token }
    });

    this.socket.on('connect', () => {
      void this.refresh();
    });
    this.socket.on('order:updated', (payload: { orderId: string; status: string }) => {
      if (this.activeUserId !== userId) return;
      this.orderUpdated.set({ ...payload, at: Date.now() });
    });

    this.socket.on(
      'notification:new',
      (notification: BidMobNotification) => {
        if (this.activeUserId !== userId) return;

        const exists = this.items().some(
          item => item.id === notification.id
        );

        if (exists) return;

        this.items.update(items =>
          [notification, ...items].slice(0, 50)
        );

        if (!notification.is_read) {
          this.unreadCount.update(count => count + 1);
        }
      }
    );

    void this.refresh();
  }

  private stop() {
    this.requestVersion++;
    this.activeUserId = null;

    this.socket?.disconnect();
    this.socket = undefined;

    this.items.set([]);
    this.unreadCount.set(0);
    this.loading.set(false);
    this.error.set('');
  }

  async refresh() {
    const userId = this.activeUserId;
    const token = sessionStorage.getItem('bidmob_token');

    if (!userId || !token) return;

    const version = ++this.requestVersion;

    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<NotificationResponse>(
          `${this.apiUrl}/api/notifications`,
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`
            })
          }
        )
      );

      if (
        this.activeUserId !== userId ||
        version !== this.requestVersion
      ) return;

      this.items.set(response.data);
      this.unreadCount.set(response.unreadCount);

    } catch {
      if (
        this.activeUserId === userId &&
        version === this.requestVersion
      ) {
        this.error.set('Unable to load notifications.');
      }
    } finally {
      if (version === this.requestVersion) {
        this.loading.set(false);
      }
    }
  }

  async markRead(id: string) {
    const notification = this.items().find(
      item => item.id === id
    );

    if (!notification || notification.is_read) return;

    const token = sessionStorage.getItem('bidmob_token');
    const userId = this.activeUserId;

    if (!token || !userId) return;

    try {
      await firstValueFrom(
        this.http.patch(
          `${this.apiUrl}/api/notifications/${id}/read`,
          {},
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`
            })
          }
        )
      );

      if (this.activeUserId !== userId) return;

      this.items.update(items =>
        items.map(item =>
          item.id === id
            ? { ...item, is_read: true }
            : item
        )
      );

      this.unreadCount.update(
        count => Math.max(0, count - 1)
      );

    } catch {
      this.error.set('Could not mark notification as read.');
    }
  }
}
