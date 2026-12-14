import { createRoot } from "react-dom/client";
import App from "./App";
import "@fontsource-variable/space-grotesk";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(error => {
      console.warn("[PWA] Could not register the offline app shell", error);
    });
  });
}
