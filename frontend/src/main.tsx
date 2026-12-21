import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/martian-mono/400.css';
import '@fontsource/martian-mono/600.css';
import { App } from './App';
import { config } from './config';
import { installProbe } from './probe';
import { installErrorReporting } from './report-error';
import './styles.css';

if (config.testProbe) installProbe();
installErrorReporting();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
