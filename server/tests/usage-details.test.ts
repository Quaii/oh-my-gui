import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {activitySummary,readUsageDetails} from "../src/usage-details.ts";

test("activity streaks use calendar days, include yesterday, and ignore zero-token days",()=>{
 const days=["2026-11-10","2026-11-11","2026-11-13"].map(day=>({day,tokens:100}));
 assert.deepEqual(activitySummary(days,Date.parse("2026-11-14T12:00Z")),{currentStreak:1,longestStreak:2,activeDays:3});
 assert.equal(activitySummary(days,Date.parse("2026-11-15T12:00Z")).currentStreak,0);
 assert.equal(activitySummary([{day:"2026-11-15",tokens:1}],Date.parse("2026-11-14T23:30Z"),"Europe/Berlin").currentStreak,1);
});

function assistant(stamp:number,provider:string,model:string,input:number,output:number,cacheRead:number,cacheWrite:number,cost:number,durationMs:number){
 return JSON.stringify({type:"message",id:Math.random().toString(36).slice(2),timestamp:new Date(stamp).toISOString(),message:{role:"assistant",content:[{type:"text",text:"ok"}],provider,model,usage:{input,output,cacheRead,cacheWrite,totalTokens:input+output+cacheRead+cacheWrite,cost:{total:cost}},timestamp:stamp,durationMs}});
}

test("usage aggregates Pi session transcripts read-only with provider/model identity and cache tokens",async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),"pi-usage-")),sessions=path.join(dir,"sessions","--project--");
 try {
  await mkdir(sessions,{recursive:true});
  const stamp=Date.parse("2026-11-14T12:00Z");
  const one=[
   JSON.stringify({type:"session",version:3,id:"s1",timestamp:new Date(stamp).toISOString(),cwd:"C:\\project"}),
   assistant(stamp,"a","same",100,10,20,5,.1,3000),
   assistant(stamp+3600000,"a","same",20,2,0,0,.1,4000),
   JSON.stringify({type:"message",message:{role:"user",content:"hi"}}),
   "not json at all",
  ].join("\n");
  const two=assistant(stamp+60000,"b","same",50,5,0,0,.2,8000);
  await writeFile(path.join(sessions,"one.jsonl"),one);
  await writeFile(path.join(sessions,"two.jsonl"),two);
  const result=await readUsageDetails(dir,"Europe/Berlin",stamp);
  assert.equal(result.overall.totalRequests,3);
  assert.equal(result.overall.totalInputTokens,170);
  assert.equal(result.overall.totalCacheReadTokens,20);
  assert.equal(result.overall.totalCacheWriteTokens,5);
  assert.ok(Math.abs(result.overall.totalCost-0.4)<1e-9);
  assert.equal(result.byModel.length,2);
  assert.equal(result.modelTokenSeries.length,3);
  assert.equal(result.modelTokenSeries[0].tokens,135);
  assert.equal(result.activity.peakHourlyTokens,190);
  assert.equal(result.activity.longestSessionMs,8000);
  assert.equal(result.activity.currentStreak,1);
  assert.equal(result.detailStatus,"available");
  // Read-only: files untouched.
  const {readFile}=await import("node:fs/promises");
  assert.equal(await readFile(path.join(sessions,"one.jsonl"),"utf8"),one);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("missing sessions directory yields empty aggregates, not an error",async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),"pi-usage-empty-"));
 try {
  const result=await readUsageDetails(dir,"UTC",Date.now());
  assert.equal(result.overall.totalRequests,0);
  assert.deepEqual(result.byModel,[]);
  assert.equal(result.activity.currentStreak,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
