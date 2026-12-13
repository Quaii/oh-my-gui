import { languages, setLanguage, tr, useLanguage } from "../lib/language";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export function LanguagePicker({compact=false}:{compact?:boolean}) {
  const language=useLanguage();
  return <Select value={language} onValueChange={setLanguage}>
    <SelectTrigger id="interface-language" aria-label={tr("Interface language")}
      size={compact?"sm":"default"} className={compact?"language-choice compact":"language-choice"}>
      <SelectValue/>
    </SelectTrigger>
    <SelectContent align="end" className="min-w-40">
      {Object.entries(languages).map(([id,label])=>
        <SelectItem key={id} value={id}><span lang={id}>{label}</span></SelectItem>)}
    </SelectContent>
  </Select>;
}
