import { localMessage, tr } from "@/lib/language";
import { Empty } from "../ui/feedback";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { useId, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Sector, type PieSectorShapeProps } from "recharts";
import { Button } from "@/components/ui/button";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ProviderIcon } from "../ProviderIcon";
import { useRemote, Notice } from "./ManagementShared";
import { SettingsHeading } from "./SettingsHeading";
import { money } from "@/lib/api";
import { buildModelTrend, modelKey, modelSliceCorners, modelTokens, USAGE_COLORS } from "@/lib/usage";
import type { usagePricing } from "../../../../server/src/usage-pricing";

const number=(n:number)=>Number(n||0).toLocaleString(document.documentElement.lang,{maximumFractionDigits:2});
const compact=(n:number)=>Intl.NumberFormat(document.documentElement.lang,{notation:"compact",maximumFractionDigits:2}).format(n);
const unknownCost=(row:any)=>!Number.isFinite(row.totalCost) || (row.totalRequests > 0 && row.unpricedRequests === row.totalRequests);
const displayCost=(row:any)=>unknownCost(row)?tr("Unavailable"):
 (row.estimatedRequests?"~":"")+money(row.totalCost)+(row.unpricedRequests?" "+tr("(partial)"):"");

function exportUsage(data: any) {
  // Only aggregated fields go into the report. Never include conversation text or project paths.
  const { scope, overall, byModel, activity } = data;
  const row = (item: any) => ({ ...item, totalCost: unknownCost(item) ? null : item.totalCost });
  const report = { scope, currency: "USD", overall: row(overall), byModel: byModel.map(row), activity };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `oh-my-gui-usage-${new Date().toISOString().slice(0,10)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const duration=(ms:number)=>ms>=3_600_000?`${Math.floor(ms/3_600_000)}h ${Math.floor(ms%3_600_000/60_000)}m`:ms>=60_000?`${Math.floor(ms/60_000)}m ${Math.floor(ms%60_000/1000)}s`:`${Math.round(ms/1000)}s`;
type Metric="tokens"|"requests"|"cost";
const chartDate = (stamp: number, daily: boolean) => new Date(stamp).toLocaleString(document.documentElement.lang, daily
  ? { month: "short", day: "numeric", timeZone: "UTC" }
  : { month: "short", day: "numeric", hour: "numeric" });
function TrendTooltip({active,payload,label,metric,daily}:{active?:boolean;payload?:readonly any[];label?:unknown;metric:Metric;daily:boolean}) {
 if(!active||!payload?.length)return null;
 return <div className="chart-tooltip min-w-52 rounded-xl border border-border px-4 py-3 text-[13px] text-foreground shadow-lg"><p className="mb-3 font-medium">{chartDate(Number(label),daily)}</p>{payload.filter(p=>Number(p.value)>0).map(p=><div key={p.dataKey} className="mt-2 flex items-center justify-between gap-6"><span className="flex items-center gap-2 text-xs text-muted-foreground"><span className="size-2 rounded-full" style={{background:p.color}}/>{p.name}</span><span className="font-medium tabular-nums">{metric==="cost"?money(Number(p.value)):number(Number(p.value))}</span></div>)}</div>;
}
function DonutTooltip({active,payload,metric}:{active?:boolean;payload?:readonly any[];metric:string}) {
 if(!active||!payload?.length)return null;const point=payload[0].payload;
 return <div className="chart-tooltip rounded-xl border border-border px-4 py-3 text-[13px] text-foreground shadow-lg"><p className="font-medium">{point.model}</p><p className="mt-1 text-xs text-muted-foreground">{point.provider}</p><p className="mt-2 tabular-nums">{number(point.value)} {metric}</p></div>;
}


function renderModelShareSector({ startAngle, endAngle, innerRadius, outerRadius, ...sector }: PieSectorShapeProps, count: number) {
  const { inset, cornerRadius } = modelSliceCorners(Math.abs(endAngle - startAngle), count, innerRadius, outerRadius);
  const direction = Math.sign(endAngle - startAngle);
  return <Sector {...sector}
    innerRadius={innerRadius}
    outerRadius={outerRadius}
    startAngle={startAngle + direction * inset}
    endAngle={endAngle - direction * inset}
    cornerRadius={cornerRadius}
  />;
}

function UsagePricingCard({ timeZone, query, unpricedRequests, requested, onRequest }: { requested:boolean; query:string; onRequest:()=>void; timeZone: string; unpricedRequests?: number }) {

  const { data, loading, error, refresh } = useRemote<Awaited<ReturnType<typeof usagePricing>>>(
    requested ? `/api/usage/pricing?${query}` : null,
  );
  return <section className="settings-card">
    <div className="settings-card-row flex-wrap">
      <div className="min-w-0 flex-[1_1_20rem]">
        <h2 className="settings-heading-title">{tr("About usage estimates")}</h2>
        <p className="settings-heading-description">
          {tr("Recorded charges take priority. Estimates (~) use Pi rates. Check published prices to fill missing rates where a matching catalog entry exists. Your bill may differ. Tokens include cache reads and writes. Streaks use")} {timeZone}.
          {unpricedRequests ? ` ${unpricedRequests} requests lack prices and are excluded from cost totals.` : ""}
        </p>
      </div>
      <Button variant="outline" size="sm" className="ms-auto" disabled={requested && loading} onClick={() => {if(requested) refresh(); onRequest();}}>
        {requested && loading ? tr("Checking…") : tr("Check published prices")}
      </Button>
    </div>
    {requested && (data || error) && <div className="mt-4 border-t border-border pt-4" aria-live="polite">
      <Notice error={error} retry={refresh} title={tr("Couldn’t load pricing")}/>
      {data && <>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {tr("Current public rates from Models.dev and OpenRouter, applied to recorded token counts. Subscription charges and historical rates can differ.")}
          {data.unavailable.length > 0 && ` Unavailable: ${data.unavailable.join(", ")}.`}
        </p>
        {data.rows.length ? <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground"><tr><th scope="col" className="py-2">{tr("Model")}</th><th scope="col" className="px-3 py-2 text-right">{tr("Catalog estimate")}</th><th scope="col" className="py-2 text-right">{tr("Public reference")}</th></tr></thead>
            <tbody>{data.rows.map(row => <tr key={modelKey(row)} className="border-t border-border">
              <th scope="row" className="break-all py-2 font-medium">{row.model}<span className="block font-normal text-muted-foreground">{row.provider}</span></th>
              <td className="whitespace-nowrap px-3 text-right tabular-nums">{row.recorded === null ? "—" : money(row.recorded)}</td>
              <td className="text-right tabular-nums">{row.reference === null ? tr("No comparable rate") : <>
                {money(row.reference)}<span className="block text-muted-foreground" title={row.catalogId ?? undefined}>{row.source}</span>
              </>}</td>
            </tr>)}</tbody>
          </table>
        </div> : <Empty compact title={tr("No prices to compare")}>{tr("Once Pi records model usage, check published prices again.")}</Empty>}
      </>}
    </div>}
  </section>;
}

export default function UsagePanel({ title, description }: { title: string; description?: string }) {
 const shortValue=new Intl.NumberFormat(document.documentElement.lang,{notation:"compact",maximumSignificantDigits:4});
 const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const [published,setPublished]=useState(false);
 const [provider, setProvider] = useState("");
 const [period, setPeriod] = useState("0");
 const query = new URLSearchParams({ tz, provider, days: period }).toString();
 const gradient=useId();
 const {data: response,loading,error,refresh}=useRemote(`/api/usage?${query}&published=${published?1:0}`,true);
 const data = response?.scope?.provider === provider && response.scope.periodDays === Number(period) ? response : null;
 const [metric,setMetric]=useState<Metric>("tokens"),[shareMetric,setShareMetric]=useState("tokens");
 const total=data?.overall,activity=data?.activity;
 const summaryRow=(row:any)=>row.provider==="Pi" && ["Context compaction","Branch summary"].includes(row.model);
 const summaries=(data?.byModel||[]).filter(summaryRow);
 const models=useMemo(()=>[...(data?.byModel||[])].filter(row=>!summaryRow(row)).sort((a:any,b:any)=>modelTokens(b)-modelTokens(a)),[data]);
 const colors = useMemo(() => new Map(models.map((model, i) => [modelKey(model), USAGE_COLORS[i % USAGE_COLORS.length]])), [models]);
 const ranking = useMemo(() => [...models].sort((a, b) => Number(b.totalCost || 0) - Number(a.totalCost || 0)), [models]);
 const trend = useMemo(() => {
   const included = metric === "cost" ? models.filter(m => !unknownCost(m)) : models;
   const keys = new Set(included.map(modelKey));
   const points = data?.detailStatus === "available" ? data.modelTokenSeries || [] :
     metric === "requests" ? data?.modelSeries || [] : [];
   return buildModelTrend(points.filter((row:any)=>keys.has(modelKey(row))), included, metric, tz);
 }, [data, models, metric, tz]);
 const shares = useMemo(() => models.map(m => ({
   ...m, value: shareMetric === "tokens" ? modelTokens(m) : Number(m.totalRequests),
   color: colors.get(modelKey(m)),
 })).filter(model => Number.isFinite(model.value) && model.value > 0).sort((a, b) => b.value - a.value), [models, colors, shareMetric]);
 const tokens = total ? modelTokens(total) : 0;
 const shareTotal = shares.reduce((sum, model) => sum + model.value, 0);
 const maxCost = Number(ranking[0]?.totalCost || 0);
 const stats=[{label:"Total tokens",value:compact(tokens),hint:"Including cache reads & writes"},{label:"Peak tokens",value:activity?compact(activity.peakHourlyTokens):"—",hint:"Highest hourly usage"},{label:"Longest session",value:activity?duration(activity.longestSessionMs):"—",hint:"Active model time · main sessions"}];
 const days = (count:number) => new Intl.NumberFormat(document.documentElement.lang, {style:"unit",unit:"day",unitDisplay:"long"}).format(count);
  return <>
  <SettingsHeading level="h1" title={localMessage(title)} description={localMessage(description)} action={<Button variant="outline" size="sm" onClick={refresh} disabled={loading}>{tr("Refresh")}</Button>} />
  <div className="usage-dashboard settings-stack">
  <div className="settings-toolbar">
    <Select value={period} onValueChange={setPeriod}>
      <SelectTrigger aria-label={tr("Reporting period")}><SelectValue/></SelectTrigger>
      <SelectContent>
        <SelectItem value="0">{tr("All time")}</SelectItem>
        <SelectItem value="1">{tr("Last 24 hours")}</SelectItem>
        {[7,30,90].map(days => <SelectItem key={days} value={String(days)}>{tr("Last")} {days} {tr("days")}</SelectItem>)}
      </SelectContent>
    </Select>
    <Select value={provider ? "provider:" + provider : "all"} onValueChange={value => setProvider(value === "all" ? "" : value.slice(9))}>
      <SelectTrigger aria-label={tr("Filter by provider")}><SelectValue/></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{tr("All providers")}</SelectItem>
        {(response?.providers ?? []).map((name:string) => <SelectItem key={name} value={"provider:" + name}>{name}</SelectItem>)}
      </SelectContent>
    </Select>
    <Button size="sm" variant="outline" disabled={!data || !total?.totalRequests || loading} onClick={() => exportUsage(data)}>{tr("Export JSON")}</Button>
  </div>
  <Notice error={error} retry={refresh} title={data ? tr("Couldn’t refresh usage. Showing the last results.") : tr("Couldn’t load usage history")}/><SkeletonReveal loading={loading&&!data} skeleton={<PanelSkeleton panel="usage"/>} label={tr("Loading Pi usage history")}>
   {data && !error && !models.length && !tokens && !total?.totalRequests && (
     data.detailStatus === "unavailable"
       ? <Notice error="Pi couldn’t read detailed usage history. Check the agent directory under Installation." retry={refresh}/>
       : provider || period !== "0"
         ? <Empty title={tr("No usage matches these filters")} action={{ label:"Clear filters", onClick:()=>{setProvider("");setPeriod("0");} }}>{tr("Try another period or provider.")}</Empty>
         : <Empty title={tr("No usage recorded yet")} action={{label:"Refresh",onClick:refresh}}>{tr("Complete a chat turn in Pi, then refresh to see model activity, tokens and cost estimates.")}</Empty>
   )}
   {total && (models.length > 0 || tokens > 0 || total.totalRequests > 0) && <div className="settings-stack">
    {summaries.length>0&&<p className="text-xs leading-relaxed text-muted-foreground">{tr("Totals include")} {compact(summaries.reduce((sum:number,row:any)=>sum+modelTokens(row),0))} {tr("tokens Pi used to summarize chats. These aren’t attributed to a model, so they’re excluded from model charts.")}</p>}
    <div className="usage-summary settings-card settings-card-flush">{stats.map(s=><div className="usage-summary-cell" key={tr(s.label)}><p className="text-xs text-muted-foreground">{tr(s.label)}</p><div className="my-2 text-[26px] font-semibold tracking-tight tabular-nums">{s.value}</div><p className="text-xs text-muted-foreground">{tr(s.hint)}</p></div>)}</div>
    <div className="usage-chart-grid">
     <section className="settings-card"><SettingsHeading title={tr("Usage over time")} description={<> {metric==="tokens"?tr("Tokens by model"):metric==="requests"?tr("Requests by model"):tr("API-equivalent cost by model")} · {trend.daily?tr("Daily"):tr("Hourly")}</>} action={<SlidingTabs tabs={[{id:"tokens",label:"Tokens"},{id:"requests",label:"Requests"},{id:"cost",label:"Cost"}]} value={metric} onChange={v=>setMetric(v as Metric)} label={tr("Usage metric")} controls="usage-chart"/>} />
      <div id="usage-chart" role="tabpanel" aria-label={`${metric} by model over time`} className="h-[288px] w-full">{trend.points.length?<ResponsiveContainer width="100%" height="100%"><AreaChart data={trend.points} margin={{left:0,right:16,top:12,bottom:4}}>
      <defs>{trend.models.map(m=><linearGradient key={m.key} id={gradient+m.key} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor={m.color} stopOpacity={.34}/><stop offset="100%" stopColor={m.color} stopOpacity={.015}/>
      </linearGradient>)}</defs>
      <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5"/>
      <XAxis dataKey="timestamp" tickMargin={10} tickFormatter={v=>chartDate(v,trend.daily)} tick={{fontSize:11,fill:"var(--muted-foreground)"}} axisLine={false} tickLine={false} minTickGap={32}/>
      <YAxis allowDecimals={metric==="cost"} tick={{fontSize:11,fill:"var(--muted-foreground)"}} axisLine={false} tickLine={false} tickFormatter={v=>(metric==="cost"?"$":"")+shortValue.format(v)} width={60}/>
      <Tooltip isAnimationActive={false} cursor={{stroke:"var(--muted-foreground)",strokeDasharray:"4 4"}} content={props=><TrendTooltip {...props} metric={metric} daily={trend.daily}/>}/>
      {trend.models.map(m=><Area key={m.id} name={m.provider?m.model+" · "+m.provider:m.model}
        type="monotone" dataKey={m.key} stackId="models" strokeWidth={2} stroke={m.color}
        dot={trend.points.length===1?{r:4,fill:m.color}:false} activeDot={{r:4}} fill={"url(#"+gradient+m.key+")"} isAnimationActive={false}/>)}
      </AreaChart></ResponsiveContainer>:<div className="grid h-full place-items-center text-sm text-muted-foreground">{data.detailStatus==="unavailable"?tr("Pi didn’t report detailed history for this period."):metric==="cost"?tr("No costs recorded. Check published prices below."):tr("No activity for this metric. Try another view.")}</div>}</div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">{trend.models.map(m=><span className="inline-flex min-w-0 max-w-full items-center gap-2 text-xs text-muted-foreground" key={m.id} title={m.provider+" "+m.model}><span className="size-2 rounded-full" style={{background:m.color}}/><span className="truncate">{m.model}</span></span>)}</div>
     </section>
     <section className="settings-card"><SettingsHeading title={tr("Model usage")} action={<SlidingTabs tabs={[{id:"tokens",label:"Tokens"},{id:"requests",label:"Requests"}]} value={shareMetric} onChange={setShareMetric} label={tr("Model usage metric")} controls="model-usage-chart"/>} /><div id="model-usage-chart" role="tabpanel" aria-label={`Model share by ${shareMetric}`} className="relative isolate mb-3 h-[210px]">{shareTotal>0?<><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={shares} minAngle={shares.length>1?Math.min(6,60/shares.length):0} dataKey="value" nameKey="model" cx="50%" cy="50%" innerRadius={69} outerRadius={90} startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false} shape={sector => renderModelShareSector(sector, shares.length)}>{shares.map(m => <Cell key={modelKey(m)} fill={m.color}/>)}</Pie><Tooltip isAnimationActive={false} wrapperStyle={{zIndex:1,transition:"none"}} content={props=><DonutTooltip {...props} metric={shareMetric}/>}/></PieChart></ResponsiveContainer><div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span aria-label={number(shareTotal)} className="text-xl font-semibold tracking-tight tabular-nums">{shortValue.format(shareTotal)}</span><span className="mt-1 text-xs text-muted-foreground">{tr(shareMetric === "tokens" ? "Tokens" : "Requests")}</span></div></>:<div className="grid h-full place-items-center text-sm text-muted-foreground">{shareMetric === "tokens" ? tr("No token breakdown by model. Try Requests.") : tr("No request breakdown by model. Try Tokens.")}</div>}</div>
      {shares.some(m=>360*m.value/shareTotal<Math.min(6,60/shares.length)) && <p className="mb-2 text-xs text-muted-foreground">{tr("Small slices are enlarged for visibility.")}</p>}
      <ScrollArea className="usage-model-list--share" viewportClassName="usage-model-list-viewport" role="region" aria-label={tr("Model usage breakdown")} viewportTabIndex={shares.length > 4 ? 0 : undefined}>
        {shares.map(m=>{
          const share = m.value/shareTotal*100;
          return <div className="flex min-w-0 items-center gap-2.5 text-xs" key={modelKey(m)}>
            <span className="size-2 shrink-0 rounded-full" style={{background:m.color}}/>
            <span className="min-w-0 flex-1 truncate" title={modelKey(m)}>{m.model}</span>
            <span className="tabular-nums text-muted-foreground">{share<.01?"<0.01%":number(share)+"%"}</span>
          </div>;
        })}
      </ScrollArea>
     </section>
    </div>
    <div className="usage-chart-grid">
     <section className="settings-card">
      <SettingsHeading title={tr("Cost by model")} action={<span className="text-xs text-muted-foreground">{tr("API-equivalent")}</span>} />
      <ScrollArea className="usage-model-list--cost" viewportClassName="usage-model-list-viewport" role="region" aria-label={tr("Model cost breakdown")} viewportTabIndex={ranking.length > 4 ? 0 : undefined}>
        {!ranking.length && <Empty compact title={tr("No model costs")}>{tr("Pi hasn’t reported costs by model for these sessions.")}</Empty>}
        {ranking.map(m=>{
          const cost = Number(m.totalCost || 0);
          return <div key={modelKey(m)} className="flex flex-col justify-center gap-1.5">
            <div className="flex min-w-0 items-center justify-between gap-4 text-xs">
              <span className="flex min-w-0 items-center gap-2"><ProviderIcon provider={m.provider} className="size-4"/><span className="truncate" title={modelKey(m)}>{m.model}</span></span>
              <span className="shrink-0 font-medium tabular-nums">{displayCost(m)}</span>
            </div>
            {unknownCost(m) ? <span className="text-xs text-muted-foreground">{tr("No reported cost or matching rate")}</span> : <div className="h-2 overflow-hidden rounded-full bg-secondary/65" role="meter" aria-label={`${m.model} API-equivalent cost`}
              aria-valuemin={0} aria-valuemax={maxCost||1} aria-valuenow={cost} aria-valuetext={money(cost)}>
              <div className="h-full rounded-full" style={{width:`${maxCost?cost/maxCost*100:0}%`,background:colors.get(modelKey(m))}}/>
            </div>}
          </div>;
        })}
      </ScrollArea>
     </section>
     <section className="settings-card flex flex-col"><SettingsHeading title={tr("General stats")} /><dl className="usage-general-stats">{[["Requests",number(total.totalRequests)],["API-equivalent cost",displayCost(total)],["Cache read tokens",compact(total.totalCacheReadTokens)],["Active days",activity?number(activity.activeDays):"—"],["Current streak",activity?days(activity.currentStreak):"—"],["Longest streak",activity?days(activity.longestStreak):"—"]].map(([label,value])=><div key={label} className="flex items-center justify-between gap-4 py-3"><dt className="text-xs text-muted-foreground">{localMessage(label)}</dt><dd className="text-sm font-medium tabular-nums">{value}</dd></div>)}</dl></section>
    </div>
    <div className="settings-card settings-card-flush overflow-x-auto"><table className="usage-breakdown w-full text-left text-[13px]"><thead className="bg-secondary/50 text-xs text-muted-foreground"><tr>{["Model","Requests","Input","Output","Cached","Cost"].map(h=><th className="p-4 font-medium" key={h}>{tr(h)}</th>)}</tr></thead><tbody>{models.map((m:any)=><tr key={modelKey(m)} className="border-t border-border"><td className="p-4"><span className="flex items-center gap-2"><ProviderIcon provider={m.provider}/><span>{m.model}<small className="block text-muted-foreground">{m.provider}</small></span></span></td><td className="p-4 tabular-nums">{number(m.totalRequests)}</td><td className="p-4 tabular-nums">{compact(m.totalInputTokens)}</td><td className="p-4 tabular-nums">{compact(m.totalOutputTokens)}</td><td className="p-4 tabular-nums">{compact(m.totalCacheReadTokens)}</td><td className="p-4 tabular-nums">{displayCost(m)}</td></tr>)}</tbody></table></div>
    <UsagePricingCard query={query} requested={published} onRequest={()=>published?refresh():setPublished(true)} timeZone={activity?.timeZone || tz} unpricedRequests={total.unpricedRequests} />
   </div>}
  </SkeletonReveal>
  </div>
 </>;
}
