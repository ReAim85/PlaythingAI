import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import LandingPage from './components/landingPage';
import RequireAuth from './components/RequireAuth';
import { AppShell, FullPageSpinner } from './components/layout';
import { useAuth } from './lib/auth';
import { PAYMENTS_ENABLED } from './lib/business';
import Login from './pages/Login';
import Signup from './pages/Signup';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Pricing from './pages/Pricing';
import Dashboard from './pages/Dashboard';
import InterviewDetail from './pages/InterviewDetail';
import Settings from './pages/Settings';
import Billing from './pages/Billing';
import NotFound from './pages/NotFound';
import { Contact, Privacy, Refunds, Terms } from './pages/Legal';

// The interview flow pulls in the Gemini Live SDK, so it loads only when someone opens it.
const Practice = lazy(() => import('./pages/Practice'));

function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();
  return <LandingPage onStart={() => navigate(user ? '/app' : '/signup')} />;
}

// A new page starts at the top (footer links are clicked at the bottom of long pages).
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/pricing" element={PAYMENTS_ENABLED ? <Pricing /> : <Navigate to="/" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/refunds" element={<Refunds />} />
        <Route path="/contact" element={<Contact />} />

        <Route path="/app" element={<RequireAuth><AppShell /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route
            path="practice"
            element={<Suspense fallback={<FullPageSpinner />}><Practice /></Suspense>}
          />
          <Route path="interviews/:id" element={<InterviewDetail />} />
          <Route path="settings" element={<Settings />} />
          <Route path="billing" element={PAYMENTS_ENABLED ? <Billing /> : <Navigate to="/app" replace />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}
