import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import './styles.css';
import './project.css';
import './panels.css';
import './console/css/console.css';
import './console/css/ui-term.css';
import './console/css/ui-dock.css';
import './console/css/ui-focus.css';
import './console/css/ui-orbit.css';
import './console/css/extra.css';
import './console/css/social.css';
import './console/css/ui-polish.css';
import './console/css/ui-refine.css';
import App from './App';
import { applyTheme } from './ui';

applyTheme();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
