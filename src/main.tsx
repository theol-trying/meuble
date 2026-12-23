import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { BEFORE_AUTO_RELOAD } from './lib/tabState.ts';
import './index.css';

// Nouvelle version publiée pendant que la page était ouverte : ses fichiers à empreinte ont changé de nom et
// l'onglet demandé ne se charge plus. On recharge une fois ; l'application garde avant cela l'état de l'onglet.
window.addEventListener('vite:preloadError', (event) => {
  if (!navigator.onLine) return;
  const key = 'atelier_modul_3d_reload_at';
  try {
    if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return; // sans mémoire du rechargement, on risquerait une boucle
  }
  event.preventDefault();
  window.dispatchEvent(new Event(BEFORE_AUTO_RELOAD));
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
