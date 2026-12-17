import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { WebAutoUpdateBanner } from "./components/WebAutoUpdateBanner";

const EgressRecorderPage = lazy(() => import("./components/EgressRecorderPage"));
const WhiteboardEmbedPage = lazy(() => import("./components/whiteboard/WhiteboardEmbedPage"));
const isEgressRecorderRoute = window.location.pathname.startsWith("/egress-recorder");
const isWhiteboardEmbedRoute = window.location.pathname.startsWith("/whiteboard-embed");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isWhiteboardEmbedRoute ? (
      <Suspense fallback={null}>
        <WhiteboardEmbedPage />
      </Suspense>
    ) : isEgressRecorderRoute ? (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-canvas text-sm text-slate-400">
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
