# ADR-001: A web app with Preact instead of native apps

**Status:** accepted (owner's choice, December 2026)

**Context.** The app must run on iPhone, iPad and Android, for a handful of people. It shows a plan and
takes harvest entries. Options: an installable web app, one Flutter or React Native code base, two native
apps. The store routes need paid developer accounts, signing keys and reviews; an iOS build needs a Mac.

**Decision.** An installable web app (PWA) in TypeScript, served as static files from GitHub Pages.
Preact renders the UI and was the only runtime dependency until three.js joined it for the 3D view
(ADR-004). The plan is drawn as SVG by our own code, the service worker and the IndexedDB wrapper are a
few dozen lines each.

**Consequences.**
- No store, no signing, one code base. A new version is loaded at the next start with a network and takes
  effect at once, or with the start after that if a sheet is open.
- iOS cannot open files in place. A local file is a copy that is handed out again through the share
  sheet; working together goes through Google Drive.
- iOS has no background sync for web apps. Entries wait on the device until the app is open and online.
- Real iPhones, iPads and Android devices have not been tried yet; the README lists what is open.
- No server of our own, so no refresh tokens (ADR-002).
- The desktop's Python code cannot be reused. Its rules are ported, and the tests compare the port with
  data written by the desktop code itself (`tools/desktop_golden.py`).
