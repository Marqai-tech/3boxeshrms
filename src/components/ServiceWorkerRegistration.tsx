'use client';

import { useEffect } from 'react';

/**
 * DEF-11: Defensive service-worker registration.
 *
 * Previously the registration promise chain was unwrapped, so any rejection
 * (e.g. /sw.js returning a non-JS MIME, an insecure context, or a browser
 * that has SWs disabled) logged an uncaught error. Worse, when the SW
 * controller subsequently tried to message the page during hydration it
 * could surface a persistent "Node can't be found in the current page"
 * warning in the console.
 *
 * Now every step — the feature check, the load listener, the register call,
 * the update call, and the success/log callbacks — is wrapped in try/catch
 * so a failure here is silent and non-fatal. The component itself still
 * renders null.
 */
export default function ServiceWorkerRegistration() {
  useEffect(() => {
    try {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return;
      }
      const register = () => {
        try {
          navigator.serviceWorker
            .register('/sw.js')
            .then((registration) => {
              try { console.log('SW registered:', registration.scope); } catch (e) {}
              try { registration.update(); } catch (e) {}
            })
            .catch((error) => {
              try { console.log('SW registration failed:', error); } catch (e) {}
            });
        } catch (e) {
          try { console.log('SW registration threw:', e); } catch (_) {}
        }
      };
      // If the load event has already fired (e.g. when this effect runs
      // after a client-side navigation), register immediately rather than
      // waiting for an event that will never come.
      if (document.readyState === 'complete') {
        register();
      } else {
        window.addEventListener('load', register);
      }
      return () => {
        try { window.removeEventListener('load', register); } catch (e) {}
      };
    } catch (e) {
      try { console.log('SW init error:', e); } catch (_) {}
    }
  }, []);

  return null;
}
