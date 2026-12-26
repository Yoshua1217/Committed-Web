// Never accept a return URL, pairing code or Canvas token in a link. The
// launcher can only select a mode on a known loopback installation.
export function localOrigin() {
  return typeof window !== "undefined" &&
    ["http://localhost:3000", "http://127.0.0.1:3000", "http://127.0.0.1:3016"].includes(window.location.origin);
}

export function localSetupMode() {
  if (!localOrigin()) return null;
  const mode = new URLSearchParams(window.location.search).get("canvasSetup");
  return mode === "mock" || mode === "live" || mode === "offline" ? mode : null;
}
