import { AnimatePresence, MotionConfig } from 'framer-motion';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AdminRouteGuard, TeamRouteGuard } from '../features/auth/RouteGuards';
import { TeamSessionProvider } from '../features/auth/TeamSessionContext';
import { CartProvider } from '../features/cart/CartContext';
import { FlyToCrateProvider } from '../features/cart/FlyToCrateContext';
import { StoreProvider } from '../features/store/StoreContext';
import { ThemeProvider } from '../lib/theme';
import { AdminShellPage } from '../pages/AdminShellPage';
import { CartPage } from '../pages/CartPage';
import { CatalogPage } from '../pages/CatalogPage';
import { CheckoutPage } from '../pages/CheckoutPage';
import { DesignPage } from '../pages/DesignPage';
import { LeaderboardPage } from '../pages/LeaderboardPage';
import { LoginPage } from '../pages/LoginPage';
import { OrderConfirmationPage } from '../pages/OrderConfirmationPage';
import { OrdersPage } from '../pages/OrdersPage';
import { ProductDetailPage } from '../pages/ProductDetailPage';
import { StoreHomePage } from '../pages/StoreHomePage';

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <AnimatePresence mode="wait">
      <Routes location={location} key={location.pathname}>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/"
          element={
            <TeamRouteGuard>
              <StoreHomePage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/catalog"
          element={
            <TeamRouteGuard>
              <CatalogPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/product/:productId"
          element={
            <TeamRouteGuard>
              <ProductDetailPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/cart"
          element={
            <TeamRouteGuard>
              <CartPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/checkout"
          element={
            <TeamRouteGuard>
              <CheckoutPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/order-confirmation/:orderId"
          element={
            <TeamRouteGuard>
              <OrderConfirmationPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/orders"
          element={
            <TeamRouteGuard>
              <OrdersPage />
            </TeamRouteGuard>
          }
        />
        <Route
          path="/leaderboard"
          element={
            <TeamRouteGuard>
              <LeaderboardPage />
            </TeamRouteGuard>
          }
        />
        {/* Unlinked from all public UI; protected by role=admin claim */}
        <Route
          path="/admin"
          element={
            <AdminRouteGuard>
              <AdminShellPage />
            </AdminRouteGuard>
          }
        />
        <Route path="/design" element={<DesignPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <TeamSessionProvider>
          <StoreProvider>
            <CartProvider>
              <FlyToCrateProvider>
                <BrowserRouter>
                  <AnimatedRoutes />
                </BrowserRouter>
              </FlyToCrateProvider>
            </CartProvider>
          </StoreProvider>
        </TeamSessionProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
