import {test} from "node:test";
import assert from "node:assert/strict";
import {overviewWork} from "../src/overview.ts";
import {projectForSession} from "../../shared/workspace.ts";
test("project membership uses real folder boundaries and prefers the closest registered project",()=>{
 const projects=[{path:"C:\\Work\\app"},{path:"C:\\Work\\app\\nested"}];
 assert.equal(projectForSession({cwd:"c:/work/app-other"},projects),undefined);
 assert.equal(projectForSession({cwd:"c:/WORK/app/nested/src"},projects),projects[1]);
 assert.equal(projectForSession({cwd:"/Work/App"},[{path:"/work/app"}]),undefined);
});
test("overview lists only sessions with a live run and never invents task state",async()=>{
 const sessions=[
  {path:"/s/running.jsonl",name:"Running chat",preview:"first prompt",updatedAt:"2026-11-14T12:00:00Z"},
  {path:"/s/idle.jsonl",name:"Idle chat",preview:"older",updatedAt:"2026-11-15T12:00:00Z"},
 ] as any[];
 const work=await overviewWork(sessions,[{state:{sessionFile:"/s/running.jsonl",isStreaming:true}},{state:{sessionFile:"/s/idle.jsonl",isStreaming:false}}]);
 assert.deepEqual(work,[{session:sessions[0],title:"Running chat",running:true}]);
 assert.deepEqual(await overviewWork(sessions,[]),[]);
});
