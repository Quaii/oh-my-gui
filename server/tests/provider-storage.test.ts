import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
test("provider edits and deletion preserve existing credentials and unrelated JSON with a backup",async()=>{
 const root=await fs.mkdtemp(path.join(process.cwd(),".provider-test-"));const file=path.join(root,"models.json");process.env.PI_MODELS_PATH=file;
 try{
 const initial=JSON.stringify({$schema:"https://pi.dev/schemas/models.schema.json",other:"keep",providers:{local:{apiKey:"EXISTING_ENV_KEY",headers:{"X-Custom":"preserve"},compat:{supportsStore:false},models:[]}}},null,2);
 await fs.writeFile(file,initial);
 const {saveProvider,readModelConfig,removeProvider}=await import("../src/model-config.ts");
 const result=await saveProvider({id:"local",baseUrl:"http://localhost:1234/v1",api:"openai-completions",auth:"apiKey",apiKey:"",models:[{id:"m1"}]});
 const text=await fs.readFile(file,"utf8"),doc=JSON.parse(text);assert.equal(doc.other,"keep");assert.equal(doc.$schema,"https://pi.dev/schemas/models.schema.json");assert.equal(doc.providers.local.apiKey,"EXISTING_ENV_KEY");assert.equal(doc.providers.local.headers["X-Custom"],"preserve");assert.equal(doc.providers.local.compat.supportsStore,false);assert.equal(doc.providers.local.auth,undefined);assert.equal(await fs.readFile(file+".bak","utf8"),initial);assert.doesNotMatch(JSON.stringify(result),/EXISTING_ENV_KEY/);assert.equal((await readModelConfig()).providers[0].apiKeyConfigured,true);
 const remote = { id: "another", baseUrl: "https://example.test/v1", api: "openai-completions", auth: "none", models: [{ id: "model" }] };
 await Promise.all([saveProvider(remote), removeProvider("local")]);
 assert.deepEqual((await readModelConfig()).providers.map(provider => provider.id), ["another"]);
 const removed = JSON.parse(await fs.readFile(file, "utf8"));
 assert.equal(removed.other, "keep");
 const backup = JSON.parse(await fs.readFile(file + ".bak", "utf8"));
 assert.equal(backup.providers.local.apiKey, "EXISTING_ENV_KEY");
 await removeProvider("local");
 assert.deepEqual(JSON.parse(await fs.readFile(file + ".bak", "utf8")), backup);
 await assert.rejects(removeProvider("../local"), /valid custom provider/);
 await assert.rejects(saveProvider({id:"disc",baseUrl:"http://localhost:11434/v1",api:"openai-completions",auth:"none",discovery:"ollama",models:[]}), /not a Pi feature/);
 await assert.rejects(saveProvider({id:"nokey",baseUrl:"https://example.test/v1",api:"openai-completions",auth:"apiKey",models:[{id:"m"}]}), /API key/);
 }finally{delete process.env.PI_MODELS_PATH;assert.ok(path.resolve(root).startsWith(path.resolve(process.cwd())+path.sep));await fs.rm(root,{recursive:true,force:true});}
});
