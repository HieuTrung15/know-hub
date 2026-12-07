
import "@fontsource-variable/manrope";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./app";
import { RequestError } from "./lib/client";

const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 8000, retry: (count, error) => count < 1 && (!(error instanceof RequestError) || error.status >= 500) } },
});
createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={queries}><BrowserRouter><App /></BrowserRouter></QueryClientProvider></StrictMode>,
);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
