
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import {
  IonContent,
  IonButton
} from '@ionic/angular';

import { AuthService } from '../core/services/auth.service';

@Component({
  selector: 'app-auth',
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IonContent,
    IonButton
  ]
})
export class AuthPage {
  private auth = inject(AuthService);
  private router = inject(Router);

  mode = signal<'login' | 'register'>('login');
  loading = signal(false);
  error = signal('');
  success = signal('');

  form = {
    name: '',
    email: '',
    password: ''
  };

  changeMode(mode: 'login' | 'register') {
    this.mode.set(mode);
    this.error.set('');
    this.success.set('');
    this.form.password = '';
  }

  submit(formRef: NgForm) {
    if (formRef.invalid || this.loading()) return;

    this.error.set('');
    this.success.set('');
    this.loading.set(true);

    const email = this.form.email.trim().toLowerCase();
    const password = this.form.password;

    if (this.mode() === 'register') {
      this.auth.register({
        name: this.form.name.trim(),
        email,
        password
      }).subscribe({
        next: () => {
          this.loading.set(false);
          this.changeMode('login');
          this.success.set(
            'Account created! Please log in.'
          );
        },
        error: (err: HttpErrorResponse) => {
          this.loading.set(false);
          this.error.set(
            err.error?.message || 'Registration failed.'
          );
        }
      });
    } else {
      this.auth.login({
        email,
        password
      }).subscribe({
        next: () => {
          this.loading.set(false);
          this.router.navigateByUrl('/tabs/profile', {
            replaceUrl: true
          });
        },
        error: (err: HttpErrorResponse) => {
          this.loading.set(false);
          this.error.set(
            err.error?.message || 'Login failed.'
          );
        }
      });
    }
  }
}
