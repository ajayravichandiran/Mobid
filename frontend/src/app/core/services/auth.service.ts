
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { tap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface BidMobUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface LoginResponse {
  success: boolean;
  token: string;
  user: BidMobUser;
}

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private http = inject(HttpClient);

  private apiUrl = `${environment.apiUrl}/api/auth`;

  private currentUser = signal<BidMobUser | null>(null);

  readonly user = this.currentUser.asReadonly();

  constructor() {
    this.restoreSession();
  }

  register(data: {
    name: string;
    email: string;
    password: string;
  }) {
    return this.http.post(
      `${this.apiUrl}/register`,
      data
    );
  }

  login(data: {
    email: string;
    password: string;
  }) {
    return this.http.post<LoginResponse>(
      `${this.apiUrl}/login`,
      data
    ).pipe(
      tap(response => {
        sessionStorage.setItem(
          'bidmob_token',
          response.token
        );

        this.currentUser.set(response.user);
      })
    );
  }

  private restoreSession() {
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) return;

    const headers = new HttpHeaders({
      Authorization: `Bearer ${token}`
    });

    this.http.get<{
      success: boolean;
      user: BidMobUser;
    }>(`${this.apiUrl}/me`, { headers })
      .subscribe({
        next: response => {
          this.currentUser.set(response.user);
        },
        error: () => {
          this.logout();
        }
      });
  }

  logout() {
    sessionStorage.removeItem('bidmob_token');
    this.currentUser.set(null);
  }
}
