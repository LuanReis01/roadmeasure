import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@arcgis/core/assets/esri/themes/dark/main.css';
import '../index.css';
import ArcgisPoc from './ArcgisPoc';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ArcgisPoc />
  </StrictMode>,
);
