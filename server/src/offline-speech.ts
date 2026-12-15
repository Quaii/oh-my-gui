import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../../speech/", import.meta.url));
const executable = path.join(directory, "whisper-cli.exe");
const model = "ggml-tiny-q5_1.bin";

export async function speechInstalled() {
  if (process.platform !== "win32") return false;
  try {
    return (await stat(executable)).isFile() && (await stat(path.join(directory, model))).size === 32152673;
  } catch {
    return false;
  }
}

// Only fixed-format raw PCM reaches the native decoder, through stdin.
function wav(audio: string) {
  if (typeof audio !== "string" || !audio.length || audio.length > 2700000)
    throw Error("Record up to one minute of speech.");
  const samples = Buffer.from(audio, "base64");
  if (samples.length < 3200 || samples.length % 2 || samples.length > 62 * 32000)
    throw Error("Invalid recording length.");
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

let busy = false;
export async function transcribeOffline(input: { audio: string; language?: string; terms?: string }, signal: AbortSignal) {
  if (!await speechInstalled()) throw Error("Offline speech files are missing. Reinstall the Windows app.");
  signal.throwIfAborted();
  if (busy) throw Error("Another recording is being transcribed. Try again shortly.");
  const data = wav(input.audio);
  const language = typeof input.language === "string" && /^[a-z]{2}$/.test(input.language) ? input.language : "auto";
  const args = ["-m", model, "-np", "-nt", "-l", language, "-f", "-"];
  if (typeof input.terms === "string" && input.terms.trim()) args.push("--prompt", input.terms.trim().slice(0, 500));
  busy = true;
  try {
    return await new Promise<{ text: string }>((resolve, reject) => {
      const child = execFile(executable, args, {
        cwd: directory, windowsHide: true, timeout: 120000, maxBuffer: 512 * 1024, signal,
        encoding: "utf8", env: { SystemRoot: process.env.SystemRoot },
      }, (error, stdout) => {
        if (error) return reject(Error("Offline transcription failed. Check the Windows installation or try a shorter clip."));
        const text = stdout.trim();
        if (!text || text.length > 32000) return reject(Error("No usable transcript returned."));
        resolve({ text });
      });
      // A stopped process can close its input early. execFile reports its exit.
      child.stdin?.on("error", () => child.kill());
      child.stdin?.end(data);
    });
  } finally {
    busy = false;
  }
}
