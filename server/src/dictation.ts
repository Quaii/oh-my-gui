// Optional, explicitly requested by the composer. Never forward provider credentials.
export async function transcribeLocal(input: { port: number; model: string; language?: string; terms?: string; audio: string; mime: string }, signal: AbortSignal) {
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
  if (typeof input.language === "string" && /^[a-z]{2}$/.test(input.language)) form.set("language", input.language);
  if (typeof input.terms === "string" && input.terms.trim()) form.set("prompt", input.terms.trim().slice(0, 500));
  form.set("response_format", "json");
  const response = await fetch("http://127.0.0.1:" + port + "/v1/audio/transcriptions", {
    method: "POST", body: form, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
  }).catch(() => { throw Error("Cannot reach the local speech server. Check that it is running on this port."); });
  if (!response.ok) throw Error("The speech server returned HTTP " + response.status + ". Check the model and audio format.");
  const result = await readSpeechResponse(response) as { text?: unknown };
  if (typeof result?.text !== "string" || !result.text.trim() || result.text.length > 32000) throw Error("No usable transcript returned.");
  return { text: result.text.trim() };
}

async function readSpeechResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("The speech server returned no data.");
  let size = 0;
  let text = "";
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 512 * 1024) {
      await reader.cancel();
      throw Error("The speech server response was too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()) as unknown; }
  catch { throw Error("The speech server did not return JSON."); }
}

// Probe only the explicitly supplied loopback port. No redirects, recordings or account credentials.
export async function checkSpeechServer(port: number, signal: AbortSignal) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Enter a port between 1024 and 65535.");
  const response = await fetch("http://127.0.0.1:" + port + "/v1/models", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), redirect: "error",
  }).catch(() => { throw Error("Could not reach the local speech server. Check its port and start the server."); });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404 || response.status === 405) return { models: [], catalog: false };
    if (response.status === 401 || response.status === 403)
      throw Error("This server requires authentication. Local dictation does not send credentials.");
    throw Error("The local server returned HTTP " + response.status + ".");
  }
  const body = await readSpeechResponse(response) as { data?: { id?: unknown }[] };
  if (!Array.isArray(body?.data)) throw Error("This server did not return a compatible model list.");
  const models = body.data.map(item => item?.id)
    .filter((id): id is string => typeof id === "string" && /^[\w./-]{1,120}$/.test(id));
  return { models: [...new Set(models)].slice(0, 100), catalog: true };
}
