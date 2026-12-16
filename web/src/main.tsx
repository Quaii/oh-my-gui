import {useLanguage} from "./lib/language";
import {ErrorBoundary} from "./components/ErrorBoundary";
import React from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { applyThemeImmediately, getTheme } from "./lib/theme";
import { DesktopStarting } from "./components/DesktopStarting";
import "./index.css";
const Workspace = React.lazy(() => import("./Workspace"));
const Tray = React.lazy(() => import("./components/DesktopTray").then(m => ({ default: m.DesktopTray })));
const Installer = React.lazy(() => import("./components/DesktopInstaller").then(m => ({ default: m.DesktopInstaller })));
const Uninstaller = React.lazy(() => import("./components/DesktopUninstaller").then(m => ({ default: m.DesktopUninstaller })));
const BackgroundPreview=React.lazy(()=>import("./components/backgrounds/BackgroundPreview").then(m=>({default:m.BackgroundPreview})));

if("__OMG_ACRYLIC__" in window)document.documentElement.dataset.acrylic="true";
if(window.__OMP_DESKTOP__)document.documentElement.dataset.desktop="true";
if(window.__OMP_CUSTOM_CHROME__)document.documentElement.dataset.desktopChrome="true";
if(window.__OMP_DESKTOP__&&!window.__OMP_TRAY__)document.documentElement.dataset.desktopSetup="true";
if(window.__OMP_TRAY__)document.documentElement.dataset.tray="true";
// Painting a default at startup is not an explicit user preference.
applyThemeImmediately(window.__OMP_INSTALLER__ ? 'carbon' : getTheme(), false);

function Shell(){
  useLanguage();
  return (
    <TooltipProvider delayDuration={300}>
      <ErrorBoundary>
        <React.Suspense fallback={window.__OMP_DESKTOP__ && !window.__OMP_INSTALLER__ && !window.__OMP_TRAY__ ? <DesktopStarting /> : null}>
          {window.__OMG_UNINSTALL__ ? <div className="workspace-motion-root"><Uninstaller /></div> :
            window.__OMP_INSTALLER__ ? <div className="workspace-motion-root"><Installer /></div> :
            window.__OMP_TRAY__ ? <Tray /> :
            location.pathname === "/background-preview" ? <BackgroundPreview /> : <Workspace />}
        </React.Suspense>
      </ErrorBoundary>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><Shell/></React.StrictMode>);
