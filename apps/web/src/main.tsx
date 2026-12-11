import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { WebAutoUpdateBanner } from "./components/WebAutoUpdateBanner";

const EgressRecorderPage = lazy(() => import("./components/EgressRecorderPage"));
const isEgressRecorderRoute = window.location.pathname.startsWith("/egress-recorder");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isEgressRecorderRoute ? (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-[#111317] text-sm text-slate-400">
            LSM.Comms Recorder…
          </div>
        }
      >
        <EgressRecorderPage />
      </Suspense>
    ) : (
      <>
        <App />
        <WebAutoUpdateBanner />
      </>
    )}
  </StrictMode>,
);
