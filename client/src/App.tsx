import { Provider } from 'react-redux'
import { lazy, Suspense, type ReactNode } from 'react'
import { PageSkeleton } from './components/Skeleton'
import { useTeacherProfile } from './lib/teacher-profile'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/auth-provider'
import { useAuth } from './auth/use-auth'
import { PublicHomePage } from './pages/PublicHomePage'
import { store } from './store/store'

// Everything behind the marketing page loads on demand, so visitors to the home page
// do not download the sign-in flow or the teacher/parent portals.
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const ChangePasswordPage = lazy(() => import('./pages/ChangePasswordPage').then((m) => ({ default: m.ChangePasswordPage })))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })))
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })))
const LiveClassPage = lazy(() => import('./pages/LiveClassPage').then((m) => ({ default: m.LiveClassPage })))
const LiveTimelinePage = lazy(() => import('./pages/LiveTimelinePage').then((m) => ({ default: m.LiveTimelinePage })))
const PortalLayout = lazy(() => import('./pages/PortalLayout').then((m) => ({ default: m.PortalLayout })))

function LoginRoute() {
  const { user, loading } = useAuth()
  if (loading) return <PageSkeleton label="Checking your session" />
  if (user) {
    return (
      <Navigate
        to={user.mustChangePassword ? '/change-password' : user.role === 'TEACHER' ? '/teacher' : '/parent'}
        replace
      />
    )
  }
  return <LoginPage />
}

function PortalRoute({ role }: { role: 'TEACHER' | 'PARENT' }) {
  const { user, loading, error } = useAuth()
  if (loading) return <PageSkeleton label="Loading your workspace" />
  if (error) {
    return (
      <div className="full-page-message">
        <p>{error}</p>
        <a className="button button-dark" href="/login">Return to sign in</a>
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  if (user.mustChangePassword) {
    return <Navigate to="/change-password" replace />
  }
  if (user.role !== role) {
    return <Navigate to={user.role === 'TEACHER' ? '/teacher' : '/parent'} replace />
  }
  if (role === 'TEACHER') return <TeacherGate><PortalLayout role={role} user={user} /></TeacherGate>
  return <PortalLayout role={role} user={user} />
}

/** New teachers finish the setup pages before they reach the portal. */
function TeacherGate({ children }: { children: ReactNode }) {
  const { accessToken } = useAuth()
  const profile = useTeacherProfile(accessToken)
  if (profile.isLoading) return <PageSkeleton label="Loading your workspace" />
  if (profile.data && !profile.data.onboardingCompleted) return <Navigate to="/onboarding" replace />
  return <>{children}</>
}

function OnboardingRoute() {
  const { user, loading, accessToken } = useAuth()
  const profile = useTeacherProfile(accessToken)
  if (loading || (user?.role === 'TEACHER' && profile.isLoading)) return <PageSkeleton label="Preparing your setup" />
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== 'TEACHER') return <Navigate to="/parent" replace />
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />
  if (!profile.data || !accessToken) return <Navigate to="/teacher" replace />
  if (profile.data.onboardingCompleted) return <Navigate to="/teacher" replace />
  return <OnboardingPage profile={profile.data} accessToken={accessToken} />
}

/** The live class room: only signed-in teachers and parents; the server checks the class is theirs. */
function LiveClassRoute() {
  const { user, loading } = useAuth()
  if (loading) return <PageSkeleton label="Checking your session" />
  if (!user) return <Navigate to="/login" replace />
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />
  return <LiveClassPage role={user.role} />
}

function LiveTimelineRoute() {
  const { user, loading } = useAuth()
  if (loading) return <PageSkeleton label="Checking your session" />
  if (!user) return <Navigate to="/login" replace />
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />
  return <LiveTimelinePage role={user.role} />
}

function ChangePasswordRoute() {
  const { user, loading } = useAuth()
  if (loading) return <PageSkeleton label="Checking your session" />
  if (!user) return <Navigate to="/login" replace />
  if (!user.mustChangePassword) {
    return <Navigate to={user.role === 'TEACHER' ? '/teacher' : '/parent'} replace />
  }
  return <ChangePasswordPage />
}

function AppRoutes() {
  return (
    <Suspense fallback={<PageSkeleton label="Loading" />}>
    <Routes>
      <Route path="/" element={<PublicHomePage />} />
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/change-password" element={<ChangePasswordRoute />} />
      <Route path="/onboarding" element={<OnboardingRoute />} />
      <Route path="/live/:classId" element={<LiveClassRoute />} />
      <Route path="/live/:classId/timeline" element={<LiveTimelineRoute />} />
      <Route path="/teacher/*" element={<PortalRoute role="TEACHER" />} />
      <Route path="/parent/*" element={<PortalRoute role="PARENT" />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}

function App() {
  return (
    <Provider store={store}>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </Provider>
  )
}

export default App
