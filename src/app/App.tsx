import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { normalizeBasePath } from '../basePath';
import { isOnboardingDone } from '../storage';
import { ToastProvider } from '../ui';
import { AppShell } from './shell/AppShell';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { SessionPage } from './pages/SessionPage';
import { SettingsPage } from './pages/SettingsPage';
import { StoragePage } from './pages/StoragePage';
import { TunerPage } from './pages/TunerPage';

function HomeRoute() {
  if (!isOnboardingDone()) {
    return <Navigate to="/bienvenue" replace />;
  }
  return <HomePage />;
}

/** Routes de l'application, sans routeur, pour pouvoir être testées avec un routeur mémoire. */
export function AppRoutes() {
  return (
    <ToastProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<HomeRoute />} />
          <Route path="bienvenue" element={<OnboardingPage />} />
          <Route path="session" element={<SessionPage />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="reglages" element={<SettingsPage />} />
          <Route path="stockage" element={<StoragePage />} />
          <Route path="tuner" element={<TunerPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </ToastProvider>
  );
}

export interface AppProps {
  /** Base de déploiement (par défaut `import.meta.env.BASE_URL`). */
  basename?: string;
}

/** Composant racine de Karascope. */
export function App({ basename }: AppProps = {}) {
  const resolvedBasename = normalizeBasePath(basename ?? import.meta.env.BASE_URL);
  return (
    <BrowserRouter basename={resolvedBasename === '/' ? undefined : resolvedBasename}>
      <AppRoutes />
    </BrowserRouter>
  );
}
