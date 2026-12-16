import { editorRelativePath, fileName } from './editor-session.ts';

export const MIN_EDITOR_WIDTH=440;
export function editorPanelBounds(frameWidth:number,sidebarWidth:number,composerWidth=760){
 const available=Math.max(0,frameWidth-sidebarWidth-16),minimumChat=Math.max(680,composerWidth);
 return {available,minimumChat,overlay:available<minimumChat+MIN_EDITOR_WIDTH+8,maxEditor:Math.max(MIN_EDITOR_WIDTH,available-minimumChat-8)};
}
export function fileBreadcrumb(root:string,file?:string){
 const name = fileName(root);
 if(!file)return {root:name,parent:'',file:'Files'};
 const relative=editorRelativePath(root,file) || fileName(file);
 const parts=relative.split('/');
 return {root:name,parent:parts.slice(0,-1).join('/'),file:parts.at(-1)||'Files'};
}
