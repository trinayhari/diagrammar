import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ToastProvider } from './components/ui';
import './styles/app.css';
import { webStorageKV } from './lib/backend/local';
import { migrateLegacyKeys } from './lib/migrate';

try {
  migrateLegacyKeys(webStorageKV(localStorage));
} catch {
  /* storage unavailable (private mode) */
}

createRoot(document.getElementById('root')!).render(
  <ToastProvider>
    <App />
  </ToastProvider>,
);
