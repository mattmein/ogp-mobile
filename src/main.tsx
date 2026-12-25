import { render } from 'preact';
import { App } from './ui/App';
import './ui/app.css';

const root = document.getElementById('app');
if (root) render(<App />, root);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Without it the app still works, only not offline.
  navigator.serviceWorker.register('./sw.js').catch((error) => console.warn(error));
}
