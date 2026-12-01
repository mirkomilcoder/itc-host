import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './project.css';
import './panels.css';
import App from './App';
import { applyTheme } from './ui';

applyTheme();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
