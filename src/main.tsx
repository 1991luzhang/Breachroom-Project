import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { UiSettingsProvider } from './contexts/UiSettingsContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <UiSettingsProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </UiSettingsProvider>
  </ErrorBoundary>
);
