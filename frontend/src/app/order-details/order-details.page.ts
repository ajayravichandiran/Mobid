import { Component,effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../core/services/auth.service';
import { HttpErrorResponse } from '@angular/common/http';
import { IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonContent, IonButton } from '@ionic/angular';
import { AlertController } from '@ionic/angular';
import { NotificationService } from '../core/services/notification.service';
import { environment } from '../../environments/environment';

interface OrderDetails {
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
  carrier: string | null;
  tracking_number: string | null;
  shipped_at: string | null;
  delivered_at: string | null;

  review_id: string | null;
  seller_review_rating: number | null;
  seller_review_comment: string | null;
  seller_reviewed_at: string | null;

  shipping_full_name: string | null;
  shipping_phone: string | null;
  shipping_address_line1: string | null;
  shipping_address_line2: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_postal_code: string | null;
  shipping_country: string | null;
}

interface OrderResponse {
  success: boolean;
  data: OrderDetails;
}

interface GatewayOrderResponse {
  success: boolean;
  checkoutReady: boolean;
  gatewayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
}

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutInstance {
  open(): void;
  on(eventName: string, handler: (event: unknown) => void): void;
}

declare const Razorpay: {
  new (options: Record<string, unknown>): RazorpayCheckoutInstance;
};

interface OrderHistoryEvent {
  event_type: 'created' | 'paid' | 'shipped' | 'delivered';
  actor_id: string | null;
  occurred_at: string;
}

interface SellerReputation {
  seller_id: string;
  total_reviews: number;
  average_rating: number;
  five_star_reviews: number;
  recent_reviews: {
    rating: number;
    comment: string;
    created_at: string;
  }[];
}

@Component({
  selector: 'app-order-details',
  templateUrl: './order-details.page.html',
  styleUrls: ['./order-details.page.scss'],
  standalone: true,
  imports: [CommonModule, IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, IonContent, IonButton],
})
export class OrderDetailsPage {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private readonly apiUrl = environment.apiUrl;

  readonly order = signal<OrderDetails | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  readonly auth = inject(AuthService);

  private readonly notifications = inject(NotificationService);

  constructor() {
    effect(() => {
      const update = this.notifications.orderUpdated();
      const current = this.order();
      if (!update || !current || update.orderId !== current.id) return;

      if (update.status === 'paid') {
        this.paymentMessage.set('Payment confirmed! Order status updated.');
      }
      void this.loadOrder();
    });
  }

  readonly processingPayment = signal(false);
  readonly checkoutOpen = signal(false);
  readonly paymentMessage = signal('');

  readonly shippingFullName = signal('');
  readonly shippingPhone = signal('');
  readonly shippingLine1 = signal('');
  readonly shippingLine2 = signal('');
  readonly shippingCity = signal('');
  readonly shippingState = signal('');
  readonly shippingPostalCode = signal('');
  readonly savingAddress = signal(false);
  readonly addressMessage = signal('');

  async saveShippingAddress() {
    const item = this.order();
    if (
      !item ||
      !['awaiting_payment', 'paid'].includes(item.status) ||
      this.auth.user()?.id !== item.buyer_id ||
      this.savingAddress()
    ) {
      return;
    }

    const token = sessionStorage.getItem('bidmob_token');
    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    this.savingAddress.set(true);
    this.addressMessage.set('');

    try {
      await firstValueFrom(
        this.http.put(
          `${this.apiUrl}/api/orders/${item.id}/shipping-address`,
          {
            fullName: this.shippingFullName().trim(),
            phone: this.shippingPhone().trim(),
            addressLine1: this.shippingLine1().trim(),
            addressLine2: this.shippingLine2().trim(),
            city: this.shippingCity().trim(),
            state: this.shippingState().trim(),
            postalCode: this.shippingPostalCode().trim(),
            country: 'India',
          },
          { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) },
        ),
      );
      this.addressMessage.set('Delivery address saved.');
      await this.loadOrder();
    } catch (error) {
      this.addressMessage.set(this.fulfillmentError(error));
    } finally {
      this.savingAddress.set(false);
    }
  }
  

  readonly steps = [
    { key: 'awaiting_payment', label: 'Awaiting Payment' },
    { key: 'paid', label: 'Payment Recorded' },
    { key: 'shipped', label: 'Shipped' },
    { key: 'delivered', label: 'Delivered' },
  ];

  private readonly alertController = inject(AlertController);

  readonly carrierName = signal('');
  readonly trackingNumber = signal('');

  readonly recordingShipment = signal(false);
  readonly confirmingDelivery = signal(false);
  readonly fulfillmentMessage = signal('');

  // Add near the other payment signals in OrderDetailsPage
  private readonly paymentRequestIds = new Map<string, string>();

  private getPaymentRequestId(orderId: string): string {
    let requestId = this.paymentRequestIds.get(orderId);
    if (!requestId) {
      requestId = crypto.randomUUID();
      this.paymentRequestIds.set(orderId, requestId);
    }
    return requestId;
  }

  private fulfillmentError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      return typeof error.error?.message === 'string' ? error.error.message : `Request failed (HTTP ${error.status}).`;
    }

    return 'Something went wrong. Please try again.';
  }

  // SELLER: Record shipment
  async recordShipment() {
    const item = this.order();

    if (!item || item.status !== 'paid' || this.auth.user()?.id !== item.seller_id || this.recordingShipment()) {
      return;
    }

    const carrier = this.carrierName().trim();
    const trackingNumber = this.trackingNumber().trim().toUpperCase();

    if (carrier.length < 2 || carrier.length > 60 || !/^[A-Z0-9-]{5,60}$/.test(trackingNumber)) {
      this.fulfillmentMessage.set('Enter a valid courier name and tracking number.');
      return;
    }

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    this.recordingShipment.set(true);
    this.fulfillmentMessage.set('');

    try {
      const result = await firstValueFrom(
        this.http.post<{
          success: boolean;
          alreadyProcessed?: boolean;
          orderStatus: string;
        }>(
          `${this.apiUrl}/api/orders/${item.id}/ship`,
          {
            carrier,
            trackingNumber,
          },
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`,
            }),
          },
        ),
      );

      this.fulfillmentMessage.set(
        result.alreadyProcessed ? 'Shipment was already recorded.' : 'Shipment recorded successfully!',
      );

      this.carrierName.set('');
      this.trackingNumber.set('');

      await this.loadOrder();
    } catch (error) {
      this.fulfillmentMessage.set(this.fulfillmentError(error));
    } finally {
      this.recordingShipment.set(false);
    }
  }

  // BUYER: Confirm delivery
  async confirmDelivery() {
    const item = this.order();

    if (!item || item.status !== 'shipped' || this.auth.user()?.id !== item.buyer_id || this.confirmingDelivery()) {
      return;
    }

    const alert = await this.alertController.create({
      header: 'Confirm Delivery',
      message: 'Have you physically received this item? ' + 'Confirm only after checking the package.',
      buttons: [
        {
          text: 'Not Yet',
          role: 'cancel',
        },
        {
          text: 'Yes, Received',
          role: 'confirm',
        },
      ],
    });

    await alert.present();

    const { role } = await alert.onDidDismiss();

    if (role !== 'confirm') return;

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    this.confirmingDelivery.set(true);
    this.fulfillmentMessage.set('');

    try {
      const result = await firstValueFrom(
        this.http.post<{
          success: boolean;
          alreadyConfirmed?: boolean;
          orderStatus: string;
        }>(
          `${this.apiUrl}/api/orders/${item.id}/confirm-delivery`,
          {},
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`,
            }),
          },
        ),
      );

      this.fulfillmentMessage.set(
        result.alreadyConfirmed ? 'Delivery was already confirmed.' : 'Delivery confirmed successfully!',
      );

      await this.loadOrder();
    } catch (error) {
      this.fulfillmentMessage.set(this.fulfillmentError(error));
    } finally {
      this.confirmingDelivery.set(false);
    }
  }

  ionViewWillEnter() {
    void this.loadOrder();
  }

  async loadOrder() {
    const id = this.route.snapshot.paramMap.get('id');
    const token = sessionStorage.getItem('bidmob_token');

    this.order.set(null);

    this.history.set([]);
    this.historyRequest++;
    this.historyLoading.set(false);
    this.historyError.set('');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    if (!id) {
      this.error.set('Missing order ID.');
      return;
    }

    this.loading.set(true);
    this.error.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<OrderResponse>(`${this.apiUrl}/api/orders/${id}`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      if (sessionStorage.getItem('bidmob_token') === token) {
        this.order.set(response.data);
        this.shippingFullName.set(response.data.shipping_full_name ?? '');
        this.shippingPhone.set(response.data.shipping_phone ?? '');
        this.shippingLine1.set(response.data.shipping_address_line1 ?? '');
        this.shippingLine2.set(response.data.shipping_address_line2 ?? '');
        this.shippingCity.set(response.data.shipping_city ?? '');
        this.shippingState.set(response.data.shipping_state ?? '');
        this.shippingPostalCode.set(response.data.shipping_postal_code ?? '');
        this.sellerReputation.set(null);
        void this.loadSellerReputation(response.data.seller_id);
        void this.loadHistory(id, token);
      }
    } catch (err) {
      console.error('Order details error:', err);

      this.error.set('Could not load this order. Check your login or access.');
    } finally {
      this.loading.set(false);
    }
  }

  currentStep(status: string): number {
    return this.steps.findIndex((step) => step.key === status);
  }

  statusLabel(status: string): string {
    if (status === 'cancelled') return 'Cancelled';

    return this.steps.find((step) => step.key === status)?.label ?? status;
  }

  openAuction() {
    const item = this.order();

    if (!item) return;

    this.router.navigateByUrl(`/tabs/tab1/auction/${item.auction_id}`);
  }

  async startTestPayment() {
    const item = this.order();

    if (
      !item ||
      item.status !== 'awaiting_payment' ||
      this.auth.user()?.id !== item.buyer_id ||
      this.processingPayment() ||
      this.checkoutOpen()
    ) {
      return;
    }

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.router.navigateByUrl('/auth');
      return;
    }

    if (typeof Razorpay === 'undefined') {
      this.paymentMessage.set('Razorpay Checkout did not load. Refresh the page.');
      return;
    }

    this.processingPayment.set(true);
    this.paymentMessage.set('');

    const headers = new HttpHeaders({
      Authorization: `Bearer ${token}`,
    });

    try {
      // Step 1: Create or reuse the open payment_attempts row (idempotent)
      const requestId = this.getPaymentRequestId(item.id);
      const prepared = await firstValueFrom(
        this.http.post<{
          success: boolean;
          alreadyPrepared: boolean;
          payment?: { id: string; status: string };
        }>(`${this.apiUrl}/api/payments/orders/${item.id}/prepare`, { requestId }, { headers }),
      );

      if (!prepared.success) {
        throw new Error('Could not prepare payment attempt.');
      }

      // Step 2: Create or reuse the Razorpay Test Mode gateway order
      const gateway = await firstValueFrom(
        this.http.post<GatewayOrderResponse>(
          `${this.apiUrl}/api/payments/orders/${item.id}/gateway-order`,
          {},
          { headers },
        ),
      );
      // Defensive browser-side checks.
      // The backend remains the source of truth.
      if (
        !gateway.success ||
        !gateway.checkoutReady ||
        !gateway.keyId?.startsWith('rzp_test_') ||
        !gateway.gatewayOrderId?.startsWith('order_') ||
        gateway.currency !== 'INR' ||
        !Number.isSafeInteger(gateway.amountPaise) ||
        gateway.amountPaise < 100
      ) {
        throw new Error('Test checkout is not ready.');
      }

      let checkoutResponded = false;

      const checkout = new Razorpay({
        key: gateway.keyId,
        amount: gateway.amountPaise,
        currency: 'INR',
        name: 'MoBid',
        description: `Test payment for ${item.product_title}`,
        order_id: gateway.gatewayOrderId,

        handler: (response: RazorpaySuccessResponse) => {
          checkoutResponded = true;
          this.checkoutOpen.set(false);

          if (response.razorpay_order_id !== gateway.gatewayOrderId) {
            this.paymentMessage.set('Checkout response mismatch. Payment needs review.');
            return;
          }

          // Never mark the order as paid here.
          // Wait for the verified backend webhook.
          this.paymentMessage.set(
            'Test checkout completed. Waiting for verified payment confirmation. Refresh the order status shortly.',
          );

          void this.loadOrder();
        },

        modal: {
          ondismiss: () => {
            this.checkoutOpen.set(false);

            if (!checkoutResponded) {
              this.paymentMessage.set('Checkout closed. Payment is not confirmed.');
            }
          },
        },

        theme: {
          color: '#2563eb',
        },
      });

      checkout.on('payment.failed', () => {
        checkoutResponded = true;
        this.checkoutOpen.set(false);

        this.paymentMessage.set('Test payment failed. Check your order status before retrying.');
      });

      this.checkoutOpen.set(true);
      checkout.open();
    } catch (error: unknown) {
      console.error('Razorpay checkout error:', error);

      this.checkoutOpen.set(false);

      if (error instanceof HttpErrorResponse) {
        const serverMessage = typeof error.error?.message === 'string' ? error.error.message : error.message;

        this.paymentMessage.set(`Backend error ${error.status}: ${serverMessage}`);
      } else if (error instanceof Error) {
        this.paymentMessage.set(`Checkout error: ${error.message}`);
      } else {
        this.paymentMessage.set('Unknown Razorpay Checkout error.');
      }
    } finally {
      this.processingPayment.set(false);
    }
  }

  readonly history = signal<OrderHistoryEvent[]>([]);
  readonly historyLoading = signal(false);
  readonly historyError = signal('');
  private historyRequest = 0;

  retryHistory(): void {
    const id = this.route.snapshot.paramMap.get('id');
    const token = sessionStorage.getItem('bidmob_token');
    if (id && token) void this.loadHistory(id, token);
  }

  async loadHistory(id: string, token: string): Promise<void> {
    const request = ++this.historyRequest;
    this.historyLoading.set(true);
    this.historyError.set('');
    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: OrderHistoryEvent[];
        }>(`${this.apiUrl}/api/orders/${id}/history`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      if (
        request === this.historyRequest &&
        sessionStorage.getItem('bidmob_token') === token &&
        this.route.snapshot.paramMap.get('id') === id
      ) {
        this.history.set(response.data);
      }
    } catch (error) {
      console.error('Order history loading failed:', error);
      if (
        request === this.historyRequest &&
        sessionStorage.getItem('bidmob_token') === token &&
        this.route.snapshot.paramMap.get('id') === id
      ) {
        this.historyError.set('Could not load order activity.');
      }
    } finally {
      if (request === this.historyRequest) this.historyLoading.set(false);
    }
  }

  historyLabel(type: string): string {
    const labels: Record<string, string> = {
      created: 'Order Created',
      paid: 'Payment Recorded',
      shipped: 'Shipped',
      delivered: 'Delivered',
    };

    return labels[type] ?? type;
  }

  readonly reviewRating = signal(5);
  readonly reviewComment = signal('');
  readonly savingReview = signal(false);
  readonly reviewMessage = signal('');

  readonly sellerReputation = signal<SellerReputation | null>(null);

  async submitSellerReview() {
    const item = this.order();

    if (
      !item ||
      item.status !== 'delivered' ||
      item.review_id ||
      this.auth.user()?.id !== item.buyer_id ||
      this.savingReview()
    ) {
      return;
    }

    const token = sessionStorage.getItem('bidmob_token');

    if (!token) {
      this.reviewMessage.set('Please log in again.');
      return;
    }

    const rating = this.reviewRating();
    const comment = this.reviewComment().trim();

    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 1000) {
      this.reviewMessage.set('Invalid review details.');
      return;
    }

    this.savingReview.set(true);
    this.reviewMessage.set('');

    try {
      const response = await firstValueFrom(
        this.http.post<{
          success: boolean;
          alreadyReviewed?: boolean;
        }>(
          `${this.apiUrl}/api/orders/${item.id}/review`,
          { rating, comment },
          {
            headers: new HttpHeaders({
              Authorization: `Bearer ${token}`,
            }),
          },
        ),
      );

      this.reviewMessage.set(
        response.alreadyReviewed ? 'Review already submitted.' : 'Thank you! Your review was submitted.',
      );

      await this.loadOrder();
    } catch (error) {
      this.reviewMessage.set(
        error instanceof HttpErrorResponse ? (error.error?.message ?? 'Review failed.') : 'Could not submit review.',
      );
    } finally {
      this.savingReview.set(false);
    }
  }

  async loadSellerReputation(sellerId: string) {
    const token = sessionStorage.getItem('bidmob_token');

    if (!token) return;

    try {
      const response = await firstValueFrom(
        this.http.get<{
          success: boolean;
          data: SellerReputation;
        }>(`${this.apiUrl}/api/orders/sellers/${sellerId}/reputation`, {
          headers: new HttpHeaders({
            Authorization: `Bearer ${token}`,
          }),
        }),
      );

      if (this.order()?.seller_id === sellerId) {
        this.sellerReputation.set(response.data);
      }
    } catch (error) {
      console.error('Seller reputation error:', error);
    }
  }

  viewSellerStorefront(sellerId: string) {
    void this.router.navigateByUrl(`/seller/${sellerId}`);
  }
}
