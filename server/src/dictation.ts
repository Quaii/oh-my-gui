// Optional, explicitly requested by the composer. Never forward provider credentials.
export async function transcribeLocal(input: { port: number; model: string; audio: string; mime: string }, signal: AbortSignal) {
  const { port, model, audio, mime } = input;
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof model !== "string" || !/^[\w./-]{1,120}$/.test(model) ||
      typeof audio !== "string" || !audio || audio.length > 8 * 1024 * 1024 ||
      !["audio/webm", "audio/mp4", "audio/ogg"].includes(mime)) {
    throw Error("Check the transcription port, model and recording format.");
  }
  const form = new FormData();
  form.set("file", new Blob([Buffer.from(audio, "base64")], { type: mime }), "speech." + mime.slice(6));
  form.set("model", model);
  form.set("response_format", "json");
  const response = await fetch("http://127.0.0.1:" + port + "/v1/audio/transcriptions", {
    method: "POST", body: form, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
  }).catch(() => { throw Error("Cannot reach the local speech server. Check that it is running on this port."); });
  if (!response.ok) throw Error("The speech server returned HTTP " + response.status + ". Check the model and audio format.");
  const result = await response.json() as { text?: unknown };
  if (typeof result.text !== "string" || !result.text.trim() || result.text.length > 32000) throw Error("No usable transcript returned.");
  return { text: result.text.trim() };
}
