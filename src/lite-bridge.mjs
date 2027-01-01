// Desktop Lite bridge. The former Android WebView adapter and the mobile
// controls preview were removed; Lite runs only in the Electron shell (or
// without a backend in the plain web preview, where this returns null).
export function createLiteBridge(host) {
  return host?.mmineLite || null;
}
