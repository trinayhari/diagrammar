import { LucideProvider } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ToastProvider } from './components/ui';
// Self-hosted fonts (bundled by Vite): Geist for the UI, Geist Mono for code.
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './styles/app.css';
import { webStorageKV } from './lib/backend/local';
import { migrateLegacyKeys } from './lib/migrate';

try {
  migrateLegacyKeys(webStorageKV(localStorage));
} catch {
  /* storage unavailable (private mode) */
}

// UI icons: Lucide at 16 px with a 1.75 stroke unless a component says otherwise (docs/DESIGN.md, A).
createRoot(document.getElementById('root')!).render(
  <LucideProvider size={16} strokeWidth={1.75}>
    <ToastProvider>
      <App />
    </ToastProvider>
  </LucideProvider>,
);
