import React from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "./styles.css";
import App from "./App.jsx";
import { missingSettings } from "./firebase.js";

createRoot(document.getElementById("root")).render(
  missingSettings.length ? (
    <main>
      <h1>SeaShield needs Firebase configuration</h1>
      <p>Missing Firebase settings: {missingSettings.join(", ")}.</p>
      <p>Add the corresponding VITE_FIREBASE_ variables from .env.example to your Vercel project and redeploy.</p>
    </main>
  ) : <App />
);
