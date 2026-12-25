import { render } from 'preact';
import { App } from './ui/App';
import './ui/app.css';

const root = document.getElementById('app');
if (root) render(<App />, root);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // A new version takes effect at once, unless somebody is typing: then with the next start.
  // A sync that is cut short by this is finished by the next one.
  const hadVersion = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadVersion && !document.querySelector('dialog[open]')) location.reload();
  });
  // Without it the app still works, only not offline.
  navigator.serviceWorker.register('./sw.js').catch((error) => console.warn(error));
}
