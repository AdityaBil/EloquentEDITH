import { startEngineWarmup, registerPassThroughSWDeferred } from "./utils/warmup";

// Highest network priority: wake backend & warm LLM TLS pools before React even mounts.
startEngineWarmup();

import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Register zero-precache pass-through SW only during post-load idle (0 bytes cached until confirmed).
registerPassThroughSWDeferred();
