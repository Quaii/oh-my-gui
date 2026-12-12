import type { ThemeOption } from "@/components/ui/theme-selector";
type WorkspaceTheme = ThemeOption & {mode:"light"|"dark";foreground:string;subtle:string};
function theme(value:string,label:string,mode:"light"|"dark",sidebar:string,panel:string,tile:string,border:string,strong:string,foreground:string,subtle:string):WorkspaceTheme {return {value,label,mode,foreground,subtle,colors:{sidebar,panel,tile,border,strong,muted:tile}};}
export const APP_THEMES:WorkspaceTheme[] = [
 theme("dark","Graphite","dark","#1c1c1e","#111112","#232326","#343438","#ff5f2e","#f0f0f3","#a3a3ad"),
 theme("carbon","Carbon","dark","#181818","#0b0b0b","#242424","#363636","#bfcbd4","#f3f3f3","#aaaeb2"),
 theme("ash","Ash","dark","#2b2a28","#20201f","#353431","#454440","#d4cbbd","#f3f1ed","#b4afa6"),
 theme("ink","Ink","dark","#1b1d29","#10111a","#262938","#393d50","#b3baff","#f2f3fc","#afb2c9"),
 theme("daylight","Paper","light","#f1f3f6","#ffffff","#f5f6f8","#dce1e8","#906300","#20242c","#606975"),
 theme("linen","Linen","light","#edeae4","#fffcf6","#f5f2eb","#dad5cb","#964322","#28241f","#655f56"),
 theme("frost","Frost","light","#e5ebf5","#f9fbff","#eff3fb","#ced8e8","#295ac4","#151f34","#51617b"),
 theme("sage","Sage","light","#e3ece9","#f9fcfb","#eff5f3","#ceded9","#116658","#172b27","#506962"),
];
