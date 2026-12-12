import { useState } from "react";
import { Globe2, Server } from "lucide-react";
import assets from "@/lib/provider-assets.json";
import { providerWebsiteHost } from "../../../shared/provider-website";

type Asset = { src?: string; favicon?: string; mono?: boolean };

const aliases:Record<string,string>={
  grok:"xai-oauth","x-ai":"xai-oauth","antlink":"ant-ling",antling:"ant-ling","ant ling":"ant-ling",
  qwen:"qwen-portal",dashscope:"qwen-portal",moonshotai:"moonshot","moonshotai-cn":"moonshot",
  "kimi-coding":"kimi-code","minimax-cn":"minimax",opencode:"opencode-zen","zai-coding-cn":"zai",
  "google-ai-ultra":"google","cloudflare-workers-ai":"cloudflare","cloudflare-ai-gateway":"cloudflare"
};

export function ProviderIcon({ provider, website, className = "size-4" }: {
  provider: string;
  website?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const id = provider.toLowerCase();
  const catalog = assets as Record<string, Asset>;
  const brand = /^qwen(?:-|$)/.test(id) ? "qwen-portal" : /openai|codex/.test(id) ? "openai" : /anthropic|claude/.test(id) ? "anthropic" : /google|gemini|vertex/.test(id) ? "google" : id;
  const asset = /^(grok|xai)(-|$)/.test(id) ? catalog["xai-oauth"] : catalog[id] || catalog[aliases[id] || brand];
  const host = providerWebsiteHost(website);
  const discovered = host && `/api/provider-favicon?host=${encodeURIComponent(host)}`;
  const lookup = !host && !asset?.src && !/local|localhost|^127\./.test(id)
    ? "/api/provider-favicon?provider="+encodeURIComponent(id) : undefined;
  const candidates = [asset?.src, discovered, lookup, asset?.favicon];
  const src = candidates.find((candidate): candidate is string => !!candidate && !failed.has(candidate));
  if (src) return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer"
    data-mono={!!asset?.mono && src === asset.src}
    className={`provider-mark shrink-0 rounded-none object-contain ${className}`}
    onError={() => setFailed(previous => new Set([...previous, src]))} />;

  if(!/local|llama|vllm|studio/.test(id))return <span aria-hidden className={`inline-grid shrink-0 place-items-center rounded bg-secondary text-foreground ${className}`}><span className="text-[0.7em] font-semibold">{id.slice(0,2).toUpperCase()}</span></span>;
  const Icon = /local|llama|vllm|studio/.test(id) ? Server : Globe2;
  return <Icon aria-hidden="true" className={`shrink-0 text-muted-foreground ${className}`} />;
}
