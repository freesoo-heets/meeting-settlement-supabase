"use client";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
type Mode = "light" | "dark";
const ColorContext = createContext<{mode: Mode; toggle: () => void}>({mode:"light",toggle:()=>{}});
const KEY = "meeting-color-mode";
export function ColorModeProvider({children}:{children:ReactNode}) {
  const [mode,setMode] = useState<Mode>("light");
  const inGame = (usePathname() ?? "").startsWith("/game");   // 게임 화면에서는 전환 버튼을 숨김 (메인에서만)
  useEffect(()=>{
    const read = () => { try {
      const next = localStorage.getItem(KEY) === "dark" ? "dark" : "light";
      setMode(next); document.documentElement.dataset.colorMode = next;
    } catch { /* storage may be blocked */ } };
    read(); window.addEventListener("storage",read);
    return ()=>window.removeEventListener("storage",read);
  },[]);
  const toggle = () => {
    const next = mode === "dark" ? "light" : "dark";
    setMode(next); document.documentElement.dataset.colorMode = next;
    try {localStorage.setItem(KEY,next);} catch { /* current tab still updates */ }
  };
  return <ColorContext.Provider value={{mode,toggle}}>
    {!inGame && <div className="siteColorToolbar"><ColorModeButton label /></div>}
    {children}
  </ColorContext.Provider>;
}
export function ColorModeButton({label=false}:{label?:boolean}) {
  const {mode,toggle}=useContext(ColorContext);
  const action=mode==="dark"?"라이트 모드":"다크 모드";
  return <button type="button" className="siteColorButton" aria-label={action+"로 전환"} aria-pressed={mode==="dark"} title={action+"로 전환"} onClick={toggle}>
    <span aria-hidden="true">{mode==="dark"?"☀":"☾"}</span>{label&&<span>{action}</span>}
  </button>;
}
