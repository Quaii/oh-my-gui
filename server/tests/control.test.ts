import { test } from "node:test";
import assert from "node:assert/strict";
import { validateControl } from "../src/control.ts";
import { DEFAULT_CONTROL_CONFIG } from "../../shared/control.ts";
import { parseRoute } from "../src/classifier.ts";
import { validateProvider } from "../src/model-config.ts";

test("routing cannot enable missing models or save dangling/duplicate connections",()=>{
 const cfg=structuredClone(DEFAULT_CONTROL_CONFIG);assert.doesNotThrow(()=>validateControl(cfg));
 cfg.routing.enabled=true;assert.throws(()=>validateControl(cfg),/Choose a model/);cfg.routing.enabled=false;
 cfg.routing.branches[0].target="missing";assert.throws(()=>validateControl(cfg),/connected model/);
 cfg.routing.branches[0].target="target-1";cfg.routing.targets[1].id="target-1";assert.throws(()=>validateControl(cfg),/unique/);
});
test("classifier decisions select only a configured connected target",()=>{
 const r=structuredClone(DEFAULT_CONTROL_CONFIG.routing);r.targets[0]={id:"target-1",provider:"test",modelId:"small",thinking:"low"};
 assert.equal(parseRoute('```json\n{"route":"simple"}\n```',r).target.modelId,"small");
 assert.throws(()=>parseRoute('{"route":"unknown"}',r),/unconnected/);
 assert.throws(()=>parseRoute('{"route":"complex"}',r),/unavailable/);
 assert.throws(()=>parseRoute('not JSON',r),/valid routing/);
});
test("legacy OMP-era persona keys are tolerated and dropped on save",()=>{
 const legacy={...structuredClone(DEFAULT_CONTROL_CONFIG),personas:[{id:"p",name:"Editor",prompt:"Be concise.",placement:"first",stripIdentity:true}],defaultPersona:"p"};
 const result=validateControl(legacy);
 assert.deepEqual(Object.keys(result).sort(),["projects","routing"]);
 assert.deepEqual(result.routing,DEFAULT_CONTROL_CONFIG.routing);
});
test("routing automation targets validate models and thinking levels",()=>{
 const cfg=structuredClone(DEFAULT_CONTROL_CONFIG);
 cfg.routing.fallback={id:"fallback",provider:"p",modelId:"m",thinking:"low"};
 cfg.routing.afterEdit=null;cfg.routing.retryOn=null;cfg.routing.classifyEachMessage=false;
 assert.doesNotThrow(()=>validateControl(cfg));
 cfg.routing.fallback={id:"fallback",provider:"",modelId:"m"};
 assert.throws(()=>validateControl(cfg),/Fallback target needs a provider/);
 cfg.routing.fallback={id:"fallback",provider:"p",modelId:"m",thinking:"turbo"};
 assert.throws(()=>validateControl(cfg),/supported thinking level/);
 cfg.routing.fallback=null;cfg.routing.classifyEachMessage="yes" as any;
 assert.throws(()=>validateControl(cfg),/classifyEachMessage must be a boolean/);
});
test("local providers permit keyless explicit models and reject discovery, embedded credentials and invalid limits",()=>{
 const p={id:"local",baseUrl:"http://127.0.0.1:1234/v1",api:"openai-completions",auth:"none",models:[{id:"local-model"}]};
 assert.doesNotThrow(()=>validateProvider(p));assert.throws(()=>validateProvider({...p,discovery:"openai-models-list"}),/not a Pi feature/);assert.throws(()=>validateProvider({...p,baseUrl:"https://secret:password@example.com/v1"}),/credentials/);assert.throws(()=>validateProvider({...p,models:[{id:"qwen",contextWindow:-1}]}),/positive/);assert.throws(()=>validateProvider({...p,models:[]}),/at least one/);
});
