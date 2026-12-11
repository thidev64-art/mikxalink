import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import './index.css';
import { registerServiceWorker } from './lib/pwa';

// Application installable + notifications push (pas en développement : le cache gênerait le rechargement à chaud)
if (import.meta.env.PROD) {
  window.addEventListener('load', () => void registerServiceWorker());
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
