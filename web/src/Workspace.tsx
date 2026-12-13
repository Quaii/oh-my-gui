import App from "./App";
import { DesktopLifecycle } from "./components/DesktopLifecycle";
import { DesktopSetup } from "./components/DesktopSetup";
import { DesktopUpdateNotice } from "./components/DesktopUpdateNotice";
import { WorkspaceMotion } from "./components/transitions/WorkspaceMotion";

export default function Workspace() {
  const desktop = window.__OMP_DESKTOP__;
  return <>
    {desktop && <DesktopLifecycle />}
    {desktop && <DesktopUpdateNotice />}
    <WorkspaceMotion>
      {desktop ? <DesktopSetup><App /></DesktopSetup> : <App />}
    </WorkspaceMotion>
  </>;
}
