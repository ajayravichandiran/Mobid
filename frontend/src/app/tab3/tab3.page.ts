import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { IonHeader, IonToolbar, IonContent, IonButton } from '@ionic/angular';
import { environment } from '../../environments/environment';

interface SellerListing {
  id: string;
  title: string;
  category: string;
  image_url: string | null;
  starting_price: string | number | null;
  auction_status: string;
  status?: string;
  expected_price?: string | null;
  fair_price?: string | null;
}

@Component({
  selector: 'app-tab3',
  templateUrl: 'tab3.page.html',
  styleUrls: ['tab3.page.scss'],
  imports: [CommonModule, FormsModule, IonHeader, IonToolbar, IonContent, IonButton],
})
export class Tab3Page {
  private http = inject(HttpClient);
  private router = inject(Router);

  private apiUrl = environment.apiUrl;

  categories = ['Electronics', 'Vehicles', 'Fashion', 'Furniture', 'Collectibles', 'Sports', 'Home', 'Other'];

  form = this.emptyForm();

  selectedFile: File | null = null;

  photoPreview = signal<string | null>(null);
  listings = signal<SellerListing[]>([]);

  saving = signal(false);
  success = signal('');
  error = signal('');

  emptyForm() {
    return {
      title: '',
      description: '',
      category: 'Electronics',
      condition: 'Used - Good',
      startingPrice: null as number | null,
      durationHours: 24,
    };
  }

  ionViewWillEnter() {
    void this.loadListings();
  }

  async loadListings() {
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.listings.set([]);
      return;
    }

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: SellerListing[];
        }>(`${this.apiUrl}/api/products/mine`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      this.listings.set(response.data);
    } catch {
      this.error.set('Could not load your published listings.');
    }
  }

  onPhotoSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) return;

    this.error.set('');
    this.success.set('');
    this.selectedFile = null;
    this.photoPreview.set(null);

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.error.set('Choose a JPG, PNG or WebP photo.');
      input.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.error.set('Photo must be 5 MB or smaller.');
      input.value = '';
      return;
    }

    this.selectedFile = file;

    const reader = new FileReader();

    reader.onload = () => {
      this.photoPreview.set(String(reader.result));
    };

    reader.onerror = () => {
      this.selectedFile = null;
      this.error.set('Could not read this photo.');
    };

    reader.readAsDataURL(file);
    input.value = '';
  }

  async publish(formRef: NgForm) {
    if (this.saving()) return;

    this.error.set('');
    this.success.set('');

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.error.set('Please log in before selling a product.');
      return;
    }

    if (
      formRef.invalid ||
      !this.selectedFile ||
      !this.photoPreview() ||
      !this.form.startingPrice ||
      this.form.startingPrice <= 0 ||
      this.form.description.trim().length < 10 ||
      this.form.title.trim().length < 3
    ) {
      this.error.set('Please complete all required fields.');
      return;
    }

    const data = new FormData();

    data.append('title', this.form.title.trim());
    data.append('description', this.form.description.trim());
    data.append('category', this.form.category);
    data.append('condition', this.form.condition);
    data.append('startingPrice', String(this.form.startingPrice));
    data.append('durationHours', String(this.form.durationHours));
    data.append('image', this.selectedFile);

    this.saving.set(true);

    try {
      await firstValueFrom(
        this.http.post(`${this.apiUrl}/api/products/publish`, data, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      this.success.set('Auction published successfully!');

      formRef.resetForm(this.emptyForm());
      this.selectedFile = null;
      this.photoPreview.set(null);

      await this.loadListings();
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        this.error.set(err.error?.message || 'Failed to publish auction.');
      } else {
        this.error.set('Something went wrong.');
      }
    } finally {
      this.saving.set(false);
    }
  }

  imageUrl(url: string): string {
    if (url.startsWith('https://')) return url;
    return `${this.apiUrl}${url}`;
  }

  goToLogin() {
    this.router.navigateByUrl('/auth');
  }
}
