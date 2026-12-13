import { tr, localMessage } from "@/lib/language";
import type { CSSProperties } from "react";
import { ArrowUp, Check, FolderOpen, MessageSquare, Plus } from "lucide-react";
import { Brand } from "./Brand";
import type { APP_THEMES } from "../lib/theme";
import { features, type Feature } from "../../../shared/presets";

// The preview uses the chosen palette locally. It never writes a theme or starts a session.
export function OnboardingPreview({ palette, step, selected, preset, version }: {
  palette: typeof APP_THEMES[number]; step: number; selected: Feature[]; preset: string; version: string;
}) {
  const { colors, foreground, subtle } = palette;
  const lines = Array.from({ length: 42 }, (_, i) =>
    <path key={i} opacity={0.12 + i / 135}
      d={`M -50 ${100 + i * 7} C 126 ${-100 + i * 9}, 190 ${560 - i * 7}, 425 ${315 - i * 6}`} />);
  return <aside aria-hidden="true" className="intro-art" style={{
    "--paper": colors.panel, "--rail": colors.sidebar, "--ink": foreground, "--quiet": subtle,
    "--tint": colors.strong, "--line": colors.border, "--tile": colors.tile,
  } as CSSProperties}>
    <div className="intro-signature"><Brand />Oh My GUI</div>
    <svg className="intro-waves" viewBox="0 0 360 480" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth=".8">
      {lines}
    </svg>
    <div key={step} className="intro-example">
      {step === 0 && <div className="intro-window">
        <div className="intro-window-bar"><i /><i /><i /></div>
        <div className="intro-window-body">
          <div className="intro-folders">
            <span><FolderOpen /> {tr("Atlas")}</span>
            <span><MessageSquare /> {tr("Welcome")}</span>
            <span><Plus /> {tr("New chat")}</span>
          </div>
          <div className="intro-chat">
            <span>{tr("How do I start the app?")}</span>
            <p><Brand />{tr("The README lists npm run dev.")}</p>
            <div><Plus />{tr("Ask Pi…")}<ArrowUp /></div>
          </div>
        </div>
      </div>}
      {step === 1 && preset === "Existing" && <Brand className="mx-auto size-16" />}
      {step === 1 && preset !== "Existing" && <div className="intro-sample-card">
        <strong>{localMessage(preset)}</strong>
        <small>{selected.length ? `${tr("Extra tools")}: ${selected.length}` : tr("Core Pi tools")}</small>
        {(selected.length ? selected.slice(0, 4).map(key => features[key].title) :
          ["Read and search files", "Write and edit files", "Run terminal commands"]).map(label =>
          <span key={label}><Check />{localMessage(label)}</span>)}
        {selected.length > 4 && <small>+ {selected.length - 4} {tr("more")}</small>}
      </div>}
      {step === 2 && <div className="intro-alert-stack">
        <div><Brand /><div><strong>Oh My GUI</strong><span>{tr("The agent finished a turn.")}</span></div></div>
        <div><Brand /><div><strong>Oh My GUI</strong><span>{tr("A chat needs your input.")}</span></div></div>
      </div>}
      {step === 3 && <div className="intro-sample-card">
        <strong>{tr("Workspace")}</strong>
        <span><Check />Pi {version}</span>
        <span><Check />{tr("Theme")} · {palette.label}</span>
        <span><Check />{tr("Tools")} · {tr(preset)}</span>
      </div>}
    </div>
    <div className="intro-art-label">{step === 0 ? tr("Preview")+" · "+palette.label :
      step === 1 ? tr("Pi presets") : step === 2 ? tr("Example notifications") : tr("Your choices")}</div>
  </aside>;
}

