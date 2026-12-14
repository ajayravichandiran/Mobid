import { environment } from '../../environments/environment';
import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  IonHeader, IonToolbar, IonTitle, IonButtons,
  IonBackButton, IonContent, IonButton,
} from '@ionic/angular';

interface BidTier {
  from: string;
  increment: string;
}

interface PolicyVersion {
  version: number;
  effective_at: string;
  tiers: BidTier[];
  reason: string;
  created_by: string | null;
  created_at: string;
}

interface PolicyListResponse {
  success: boolean;
  effectiveVersion: number | null;
  data: PolicyVersion[];
}

const DEFAULT_TIERS: BidTier[] = [
  { from: '0.00', increment: '20.00' },
  { from: '1000.00', increment: '50.00' },
  { from: '5000.00', increment: '100.00' },
  { from: '10000.00', increment: '250.00' },
  { from: '50000.00', increment: '500.00' },
  { from: '100000.00', increment: '1000.00' },
];

@Component({
  selector: 'app-admin-bid-policies',
  templateUrl: './admin-bid-policies.page.html',
  styleUrls: ['./admin-bid-policies.page.scss'],
  imports: [
    CommonModule, FormsModule,
    IonHeader, IonToolbar, IonTitle, IonButtons,
    IonBackButton, IonContent, IonButton,
  ],
})
export class AdminBidPoliciesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/api/admin/bid-increment-policies`;

  readonly policies = signal<PolicyVersion[]>([]);
  readonly effectiveVersion = signal<number | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly accessDenied = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  draftTiers: BidTier[] = DEFAULT_TIERS.map(t => ({ ...t }));
  reason = '';
  effectiveLocal = '';
  private initializedDraft = false;

  ngOnInit(): void {
    void this.loadPolicies();
  }

  private headers(): HttpHeaders | null {
    const token = sessionStorage.getItem('bidmob_token');
    return token
      ? new HttpHeaders({ Authorization: `Bearer ${token}` })
      : null;
  }

  async loadPolicies(resetDraft = false): Promise<void> {
    const headers = this.headers();
    this.error.set('');
    this.success.set('');
    this.accessDenied.set(false);

    if (!headers) {
      this.error.set('Please log in with an authorized admin account.');
      return;
    }

    this.loading.set(true);
    try {
      const response = await firstValueFrom(
        this.http.get<PolicyListResponse>(this.apiUrl, { headers }),
      );
      this.policies.set(response.data);
      this.effectiveVersion.set(response.effectiveVersion);
      if (!this.initializedDraft || resetDraft) {
        this.copyLatest();
        this.initializedDraft = true;
      }
    } catch (err) {
      if (err instanceof HttpErrorResponse &&
          (err.status === 401 || err.status === 403)) {
        this.accessDenied.set(true);
      }
      this.error.set(
        err instanceof HttpErrorResponse
          ? (err.error?.message || 'Unable to load bid policies.')
          : 'Unable to load bid policies.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  copyLatest(): void {
    const latest = this.policies()[0];
    this.draftTiers = (latest?.tiers ?? DEFAULT_TIERS)
      .map(t => ({ from: t.from, increment: t.increment }));
  }

  addTier(): void {
    if (this.draftTiers.length >= 20) return;
    this.draftTiers.push({ from: '', increment: '' });
  }

  removeTier(index: number): void {
    if (index === 0 || this.draftTiers.length <= 1) return;
    this.draftTiers.splice(index, 1);
  }

  private paise(value: string, allowZero: boolean): bigint | null {
    if (!/^(0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) {
      return null;
    }
    const [whole, fraction = ''] = value.split('.');
    const amount = BigInt(whole) * 100n +
      BigInt(fraction.padEnd(2, '0'));
    return amount <= 999999999999n &&
      (allowZero || amount > 0n) ? amount : null;
  }

  validTiers(): boolean {
    if (this.draftTiers.length < 1 || this.draftTiers.length > 20) {
      return false;
    }
    let previous: bigint | null = null;
    for (const tier of this.draftTiers) {
      const from = this.paise(tier.from, true);
      const increment = this.paise(tier.increment, false);
      if (from === null || increment === null ||
          (previous === null && from !== 0n) ||
          (previous !== null && from <= previous)) {
        return false;
      }
      previous = from;
    }
    return true;
  }

  canSchedule(): boolean {
    if (this.loading() || this.saving() || this.accessDenied() ||
        !this.policies().length || !this.validTiers()) {
      return false;
    }
    const reasonLength = this.reason.trim().length;
    const date = new Date(this.effectiveLocal);
    const latestDate = new Date(this.policies()[0].effective_at);
    return reasonLength >= 10 && reasonLength <= 500 &&
      Number.isFinite(date.getTime()) &&
      date.getTime() >= Date.now() + 11 * 60_000 &&
      date.getTime() > latestDate.getTime();
  }

  async schedulePolicy(): Promise<void> {
    if (!this.canSchedule()) return;
    const headers = this.headers();
    if (!headers) {
      this.error.set('Please log in again.');
      return;
    }
    const confirmed = window.confirm(
      'Schedule a NEW BidMob policy version? Once the effective time is reached, ' +
      'this policy will automatically apply to live bids and new auctions.',
    );
    if (!confirmed) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await firstValueFrom(this.http.post(
        this.apiUrl,
        {
          effectiveAt: new Date(this.effectiveLocal).toISOString(),
          reason: this.reason.trim(),
          tiers: this.draftTiers.map(t => ({ ...t })),
        },
        { headers },
      ));
      await this.loadPolicies(true);
      this.reason = '';
      this.effectiveLocal = '';
      this.success.set('New policy version scheduled successfully.');
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? (err.error?.message || 'Could not schedule the policy.')
          : 'Could not schedule the policy.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  isFuturePolicy(policy: PolicyVersion): boolean {
    return policy.version > 1 && new Date(policy.effective_at).getTime() > Date.now();
  }

  async cancelPolicy(version: number): Promise<void> {
    if (this.saving()) return;
    const headers = this.headers();
    if (!headers) {
      this.error.set('Please log in again.');
      return;
    }

    const confirmed = window.confirm(`Cancel scheduled policy version ${version}?`);
    if (!confirmed) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await firstValueFrom(
        this.http.delete(`${this.apiUrl}/${version}`, { headers }),
      );
      await this.loadPolicies(true);
      this.success.set(`Policy version ${version} canceled.`);
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse
          ? (err.error?.message || 'Could not cancel policy.')
          : 'Could not cancel policy.',
      );
    } finally {
      this.saving.set(false);
    }
  }
}
