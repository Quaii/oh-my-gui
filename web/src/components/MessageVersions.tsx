import { tr } from "@/lib/language";
import {FilesChanged} from "./FilesChanged";
import {turnFileChanges,type FileChange} from "../lib/file-changes";
import {useEffect,useState} from "react";
import {MessageBranch,MessageBranchContent,MessageBranchItem,MessageBranchSelector,MessageBranchPrevious,MessageBranchNext,MessageBranchPage} from "./ui/message-branch";
import {AssistantTurn,buildResultMap,type AssistantViewProps} from "./Message";
import {Button} from "./ui/button";
import type{ReplyVersion}from"../lib/message-versions";
export function MessageVersions({versions,currentTimestamp,currentMessage,onContinue,files,cwd,projectRoot,...props}:Omit<AssistantViewProps,'message'>&{versions:ReplyVersion[];files?:FileChange[];cwd:string;projectRoot?:string;currentTimestamp:any;currentMessage:any;onContinue:(id:string)=>void}){
 const initial=Math.max(0,versions.findIndex(v=>String(v.message.timestamp)===String(currentTimestamp))),[branch,setBranch]=useState(initial);
 useEffect(()=>setBranch(initial),[currentTimestamp]);
 return <MessageBranch branch={branch} onBranchChange={setBranch}><MessageBranchContent>{versions.map((v,i)=><MessageBranchItem key={v.id} id={v.id}><AssistantTurn {...props} message={i===initial?currentMessage:v.message} results={{...props.results,...buildResultMap(v.messages)}} actions={i===initial?props.actions:{onCopy:props.actions?.onCopy}}/><FilesChanged cwd={cwd} projectRoot={projectRoot} files={i===initial?(files||[]):turnFileChanges(v.messages,v.messages.length-1,buildResultMap(v.messages),cwd)}/>{i!==initial&&<Button variant="outline" size="sm" className="mt-4 text-xs" onClick={()=>onContinue(v.id)}>{tr("Continue from this version")}</Button>}</MessageBranchItem>)}</MessageBranchContent><MessageBranchSelector className="mt-3"><MessageBranchPrevious/><MessageBranchPage/><MessageBranchNext/></MessageBranchSelector></MessageBranch>;
}
