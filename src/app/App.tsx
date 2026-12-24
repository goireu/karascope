import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../ui';
import { AppShell } from './shell/AppShell';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SessionPage } from './pages/SessionPage';
import { SettingsPage } from './pages/SettingsPage';
import { TunerPage } from './pages/TunerPage';

/** Routes de l'application, sans routeur, pour pouvoir être testées avec un routeur mémoire. */
export function AppRoutes() {
  return (
    <ToastProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="session" element={<SessionPage />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="reglages" element={<SettingsPage />} />
          <Route path="tuner" element={<TunerPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </ToastProvider>
  );
}

/** Composant racine de Karascope. */
export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
