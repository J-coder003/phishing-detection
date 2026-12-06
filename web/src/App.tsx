import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, can, useAuth } from './auth/AuthContext';
import { Loading, ToastProvider } from './components/ui';
import { PublicLayout } from './layouts/PublicLayout';
import { AdminLayout, UserLayout } from './layouts/ShellLayout';
import Home from './pages/Home';
import { CheckPage, ResultPage } from './pages/Check';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from './pages/Auth';
import { ArticlePage, LearnPage } from './pages/Learn';
import { QuizTakePage, QuizzesPage } from './pages/Quizzes';
import { ForbiddenPage, NotFoundPage, PrivacyPage, ReportPage } from './pages/Misc';
import Dashboard from './pages/me/Dashboard';
import { HistoryDetailPage, HistoryPage } from './pages/me/History';
import { AttemptDetailPage, MyReportsPage, ProgressPage } from './pages/me/Progress';
import SettingsPage from './pages/me/Settings';
import AdminDashboard from './pages/admin/Dashboard';
import { RuleEditPage, RulesPage } from './pages/admin/Rules';
import ScoringPage from './pages/admin/Scoring';
import { AdminScanDetailPage, AdminScansPage, BlocklistPage, ReportDetailPage, ReportsPage } from './pages/admin/Security';
import { AdminArticlesPage, ArticleEditPage, CategoriesPage } from './pages/admin/Content';
import { AdminQuizzesPage, QuizEditPage } from './pages/admin/Quizzes';
import { AuditLogPage, SystemSettingsPage, UserDetailPage, UsersPage } from './pages/admin/System';

/** Signed in → sidebar shell; guest → navy top nav. Keeps the user's navigation consistent. */
function AdaptiveLayout() {
  const { user, ready } = useAuth();
  if (!ready) return <Loading />;
  return user ? <UserLayout /> : <PublicLayout />;
}

function RequireAuth({ children }: { children?: ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children ?? <Outlet />}</>;
}

type Cap = keyof ReturnType<typeof can>;
function RequireCap({ cap, children }: { cap: Cap; children?: ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (!can(user)[cap]) return <ForbiddenPage />;
  return <>{children ?? <Outlet />}</>;
}

function WaitReady({ children }: { children: ReactNode }) {
  const { ready } = useAuth();
  return ready ? <>{children}</> : <Loading />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            {/* Marketing + auth pages: navy top nav (design screen 1). */}
            <Route element={<PublicLayout />}>
              <Route index element={<Home />} />
              <Route path="login" element={<WaitReady><LoginPage /></WaitReady>} />
              <Route path="register" element={<WaitReady><RegisterPage /></WaitReady>} />
              <Route path="forgot-password" element={<ForgotPasswordPage />} />
              <Route path="reset-password" element={<ResetPasswordPage />} />
              <Route path="verify-email" element={<WaitReady><VerifyEmailPage /></WaitReady>} />
              <Route path="privacy" element={<PrivacyPage />} />
            </Route>

            {/* Tools and content: available to guests, shown inside the account shell when signed in. */}
            <Route element={<AdaptiveLayout />}>
              <Route path="check" element={<CheckPage />} />
              <Route path="result" element={<ResultPage />} />
              <Route path="learn" element={<LearnPage />} />
              <Route path="articles/:slug" element={<ArticlePage />} />
              <Route path="quizzes" element={<QuizzesPage />} />
              <Route path="report" element={<ReportPage />} />
            </Route>

            {/* Quiz screen has its own light nav (design screen 4). */}
            <Route path="quizzes/:id" element={<WaitReady><QuizTakePage /></WaitReady>} />

            {/* Signed-in user area (design screen 3). */}
            <Route element={<RequireAuth />}>
              <Route element={<UserLayout />}>
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="history" element={<HistoryPage />} />
                <Route path="history/:id" element={<HistoryDetailPage />} />
                <Route path="progress" element={<ProgressPage />} />
                <Route path="progress/attempts/:attemptId" element={<AttemptDetailPage />} />
                <Route path="my-reports" element={<MyReportsPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>
            </Route>

            {/* Admin console (design screen 5). Each section is gated by the permission matrix (§3). */}
            <Route path="admin" element={<RequireCap cap="admin" />}>
              <Route element={<AdminLayout />}>
                <Route index element={<AdminDashboard />} />
                <Route element={<RequireCap cap="security" />}>
                  <Route path="rules" element={<RulesPage />} />
                  <Route path="rules/:id" element={<RuleEditPage />} />
                  <Route path="scoring" element={<ScoringPage />} />
                  <Route path="reports" element={<ReportsPage />} />
                  <Route path="reports/:id" element={<ReportDetailPage />} />
                  <Route path="blocklist" element={<BlocklistPage />} />
                  <Route path="scans" element={<AdminScansPage />} />
                  <Route path="scans/:id" element={<AdminScanDetailPage />} />
                </Route>
                <Route element={<RequireCap cap="content" />}>
                  <Route path="articles" element={<AdminArticlesPage />} />
                  <Route path="articles/:id" element={<ArticleEditPage />} />
                  <Route path="quizzes" element={<AdminQuizzesPage />} />
                  <Route path="quizzes/:id" element={<QuizEditPage />} />
                  <Route path="categories" element={<CategoriesPage />} />
                </Route>
                <Route element={<RequireCap cap="users" />}>
                  <Route path="users" element={<UsersPage />} />
                  <Route path="users/:id" element={<UserDetailPage />} />
                  <Route path="settings" element={<SystemSettingsPage />} />
                </Route>
                <Route element={<RequireCap cap="audit" />}>
                  <Route path="audit" element={<AuditLogPage />} />
                </Route>
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Route>

            <Route element={<PublicLayout />}>
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
