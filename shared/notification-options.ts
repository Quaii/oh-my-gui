export const eventLabels = {
  "turn-complete": "Completed turns",
  "turn-failed": "Failed turns",
  question: "Questions",
  permission: "Approvals",
};
export type NotificationKind = keyof typeof eventLabels;
export type NotificationOptions = {
  muted: NotificationKind[];
  sound: boolean;
  taskbar: boolean;
  keepAwake: boolean;
  quiet: boolean;
  start: string;
  end: string;
};

export function notificationOptions(value?: Partial<NotificationOptions>): NotificationOptions {
  const valid = (time?: string) => typeof time === "string" && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time);
  return {
    muted: (Object.keys(eventLabels) as NotificationKind[]).filter(key => Array.isArray(value?.muted) && value.muted.includes(key)),
    quiet: value?.quiet === true,
    sound: value?.sound === true,
    keepAwake: value?.keepAwake === true,
    taskbar: value?.taskbar !== false,
    start: valid(value?.start) ? value!.start! : "22:00",
    end: valid(value?.end) ? value!.end! : "08:00",
  };
}
