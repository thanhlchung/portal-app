import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// Let the browser know this origin is app-like so it is more willing to keep
// local training data on iOS. The portal shell asks for the same thing.
if (navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => undefined);
}

// No service-worker registration here. The chess trainer is a second document
// of the portal (like the collage maker), so the portal's worker owns the shell,
// the chess chunk, the puzzle data and the engine. Registering a second worker
// with the same scope would fight it.

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

// No StrictMode here: the training screen owns mutable chess state and delayed
// opponent replies. Its lifecycle is exercised in the browser, not by
// double-invoked effects that would cancel those timers.
createRoot(root).render(<App />);
