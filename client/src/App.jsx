import { Component } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { StoreProvider, Toaster } from './lib/store.jsx';
import StoreLayout from './components/Layout.jsx';
import Home from './pages/Home.jsx';
import { Shop, Collections, Collection } from './pages/Shop.jsx';
import Product from './pages/Product.jsx';
import Cart from './pages/Cart.jsx';
import Checkout from './pages/Checkout.jsx';
import { OrderConfirmation, Track } from './pages/Orders.jsx';
import { SupportHome, SupportNew, SupportTicket, Unsubscribed } from './pages/Support.jsx';
import PageView from './pages/Page.jsx';
import { NotFound } from './pages/Misc.jsx';
import {
  AccountLayout,
  Login,
  Register,
  ForgotPassword,
  ResetPassword,
  AccountOrders,
  AccountOrderDetail,
  AccountWishlist,
  AccountAddresses,
  AccountProfile,
  AccountTickets,
} from './pages/Account.jsx';
import AdminLogin from './pages/admin/AdminLogin.jsx';
import AcceptInvite from './pages/admin/AcceptInvite.jsx';
import AdminLayout from './pages/admin/AdminLayout.jsx';
import Dashboard from './pages/admin/Dashboard.jsx';
import { Products, ProductEdit, Categories, Collections as AdminCollections } from './pages/admin/Catalog.jsx';
import { Orders, OrderDetail, Cases, CaseDetail, Refunds } from './pages/admin/Orders.jsx';
import { Customers, CustomerDetail, Tickets, TicketDetail } from './pages/admin/Customers.jsx';
import { Promotions, Suppliers, Content, Staff } from './pages/admin/StoreOps.jsx';
import Expenses from './pages/admin/Expenses.jsx';
import Analytics from './pages/admin/Analytics.jsx';
import AiStudio from './pages/admin/AiStudio.jsx';
import { System, Security } from './pages/admin/System.jsx';
import Settings from './pages/admin/Settings.jsx';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="center-page" style={{ minHeight: '80vh' }}>
          <div className="brand">NORTHAVE</div>
          <h1>Something went wrong on this page</h1>
          <p>Please reload the page. If the problem continues, contact support.</p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <StoreProvider>
          <Routes>
            <Route element={<StoreLayout />}>
              <Route index element={<Home />} />
              <Route path="shop" element={<Shop />} />
              <Route path="category/:slug" element={<Shop />} />
              <Route path="collections" element={<Collections />} />
              <Route path="collections/:slug" element={<Collection />} />
              <Route path="products/:slug" element={<Product />} />
              <Route path="cart" element={<Cart />} />
              <Route path="checkout" element={<Checkout />} />
              <Route path="order/:orderNumber" element={<OrderConfirmation />} />
              <Route path="track" element={<Track />} />
              <Route path="support" element={<SupportHome />} />
              <Route path="support/new" element={<SupportNew />} />
              <Route path="support/:ticketNumber" element={<SupportTicket />} />
              <Route path="newsletter/unsubscribed" element={<Unsubscribed />} />
              <Route path="pages/:slug" element={<PageView />} />

              <Route path="account/login" element={<Login />} />
              <Route path="account/register" element={<Register />} />
              <Route path="account/forgot-password" element={<ForgotPassword />} />
              <Route path="account/reset-password" element={<ResetPassword />} />
              <Route path="account" element={<AccountLayout />}>
                <Route index element={<AccountOrders />} />
                <Route path="orders/:orderNumber" element={<AccountOrderDetail />} />
                <Route path="wishlist" element={<AccountWishlist />} />
                <Route path="addresses" element={<AccountAddresses />} />
                <Route path="profile" element={<AccountProfile />} />
                <Route path="support" element={<AccountTickets />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Route>

            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin/accept-invite" element={<AcceptInvite />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Dashboard />} />
              <Route path="products" element={<Products />} />
              <Route path="products/new" element={<ProductEdit />} />
              <Route path="products/:id" element={<ProductEdit />} />
              <Route path="categories" element={<Categories />} />
              <Route path="collections" element={<AdminCollections />} />
              <Route path="orders" element={<Orders />} />
              <Route path="orders/:id" element={<OrderDetail />} />
              <Route path="cases" element={<Cases />} />
              <Route path="cases/:id" element={<CaseDetail />} />
              <Route path="refunds" element={<Refunds />} />
              <Route path="customers" element={<Customers />} />
              <Route path="customers/:id" element={<CustomerDetail />} />
              <Route path="tickets" element={<Tickets />} />
              <Route path="tickets/:id" element={<TicketDetail />} />
              <Route path="promotions" element={<Promotions />} />
              <Route path="suppliers" element={<Suppliers />} />
              <Route path="content" element={<Content />} />
              <Route path="staff" element={<Staff />} />
              <Route path="expenses" element={<Expenses />} />
              <Route path="analytics" element={<Analytics />} />
              <Route path="ai" element={<AiStudio />} />
              <Route path="system" element={<System />} />
              <Route path="security" element={<Security />} />
              <Route path="settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Route>
          </Routes>
          <Toaster />
        </StoreProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
