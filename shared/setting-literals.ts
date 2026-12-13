// Keep the JSON values intact even when the select control requires string IDs.
export const settingLiterals = new Map<string, readonly (string | boolean | number)[]>([
  ["quietStartup", [false, "header", true]],
  ["terminal.trueColor", ["auto", true, false]],
  ["terminal.hyperlinks", ["auto", true, false]],
  ["terminal.images", ["auto", "kitty", "iterm2", false]],
  ["outputPad", [0, 1]],
]);
