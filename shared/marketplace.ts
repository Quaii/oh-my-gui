export const minimumDownloads = 1000;
export const minimumStars = 100;

export type PickInfo = {
  name: string;
  version: string;
  repo: string;
  license: string;
  title: string;
  description: string;
  impact: string;
};

export const picks: PickInfo[] = [
  {
    name: "@upstash/context7-pi", version: "0.2.0", repo: "upstash/context7", license: "MIT",
    title: "Context7",
    description: "Look up current library documentation from a chat.",
    impact: "Sends queries to Context7. Its service limits and charges apply.",
  },
  {
    name: "cc-safety-net", version: "2.9.5", repo: "kenryu42/cc-safety-net", license: "MIT",
    title: "CC Safety Net",
    description: "Block common destructive shell commands before execution.",
    impact: "Adds independent command checks. It can reject approved commands and does not isolate your system.",
  },
  {
    name: "pi-btw", version: "0.9.1", repo: "dbachelder/pi-btw", license: "MIT",
    title: "Pi BTW",
    description: "Ask a side question using /btw followed by your question.",
    impact: "Shares chat context with a separate model run. Extra charges can apply outside the main chat limits. Terminal overlays require the CLI.",
  },
  {
    name: "pi-subagents", version: "0.90.0", repo: "nicobailon/pi-subagents", license: "MIT",
    title: "Pi Subagents",
    description: "Delegate multi-step work to child agents and run background workflows.",
    impact: "Can start additional paid runs outside the preset limits and approvals. Child agents have their own tools. Some terminal controls require the Pi CLI.",
  },
  {
    name: "@plannotator/pi-extension", version: "0.29.29", repo: "backnotprop/plannotator", license: "MIT OR Apache-2.0",
    title: "Plannotator",
    description: "Annotate plans and review changes in a browser.",
    impact: "Opens a separate browser window for visual review. Use /plannotator-plan-mode to start.",
  },
];

export type Listing = PickInfo & {
  downloads: number | null;
  stars: number | null;
  blocked: string | null;
};
