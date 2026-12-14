import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'admin/bid-policies',
    loadComponent: () => import('./admin-bid-policies/admin-bid-policies.page').then((m) => m.AdminBidPoliciesPage),
  },

  {
    path: '',
    loadChildren: () => import('./tabs/tabs.routes').then((m) => m.routes),
  },
  {
    path: 'my-bids',
    loadComponent: () => import('./my-bids/my-bids.page').then((m) => m.MyBidsPage),
  },
  {
    path: 'profile',
    loadComponent: () => import('./profile/profile.page').then((m) => m.ProfilePage),
  },
  {
    path: 'auction-details',
    loadComponent: () => import('./auction-details/auction-details.page').then((m) => m.AuctionDetailsPage),
  },
  {
    path: 'auth',
    loadComponent: () => import('./auth/auth.page').then((m) => m.AuthPage),
  },
  {
    path: 'notifications',
    loadComponent: () => import('./notifications/notifications.page').then((m) => m.NotificationsPage),
  },
  {
    path: 'seller-dashboard',
    loadComponent: () => import('./seller-dashboard/seller-dashboard.page').then((m) => m.SellerDashboardPage),
  },
  {
    path: 'seller-auction-result/:id',
    loadComponent: () =>
      import('./seller-auction-result/seller-auction-result.page').then((m) => m.SellerAuctionResultPage),
  },
  {
    path: 'orders',
    loadComponent: () => import('./orders/orders.page').then((m) => m.OrdersPage),
  },
  {
    path: 'order-details/:id',
    loadComponent: () => import('./order-details/order-details.page').then((m) => m.OrderDetailsPage),
  },

  {
    path: 'seller/:sellerId',
    loadComponent: () => import('./seller-storefront/seller-storefront.page').then((m) => m.SellerStorefrontPage),
  },

  {
    path: 'watchlist',
    loadComponent: () => import('./watchlist/watchlist.page').then((m) => m.WatchlistPage),
  },

  {
    path: 'admin',
    loadComponent: () =>
      import('./admin-dashboard/admin-dashboard.page').then(
        (m) => m.AdminDashboardPage,
      ),
  },
];
