import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { startIphoneGapFix } from './pwa/iphoneGap';
import { startPwa } from './pwa/pwaStore';

startPwa();
startIphoneGapFix();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary full>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
