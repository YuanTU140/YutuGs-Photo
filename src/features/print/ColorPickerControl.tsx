import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
type Props={value:string;onChange:(value:string)=>void;title?:string;variant?:'toolbar'|'dock'};
const clamp=(n:number)=>Math.max(0,Math.min(100,Math.round(Number.isFinite(n)?n:0)));
function rgb(hex:string){const h=hex.replace('#','').padEnd(6,'0');return [parseInt(h.slice(0,2),16)||0,parseInt(h.slice(2,4),16)||0,parseInt(h.slice(4,6),16)||0];}
function hex(r:number,g:number,b:number){return '#'+[r,g,b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('').toUpperCase();}
function toCmyk(value:string){const [r,g,b]=rgb(value).map(v=>v/255),k=1-Math.max(r,g,b);if(k>=.999)return [0,0,0,100];return [clamp((1-r-k)/(1-k)*100),clamp((1-g-k)/(1-k)*100),clamp((1-b-k)/(1-k)*100),clamp(k*100)];}
function fromCmyk(c:number,m:number,y:number,k:number){const C=clamp(c)/100,M=clamp(m)/100,Y=clamp(y)/100,K=clamp(k)/100;return hex(255*(1-C)*(1-K),255*(1-M)*(1-K),255*(1-Y)*(1-K));}
export default function ColorPickerControl({value,onChange,title='前景色',variant='toolbar'}:Props){
 const [open,setOpen]=useState(false),[mode,setMode]=useState<'RGB'|'CMYK'>('RGB');
 const triggerRef=useRef<HTMLButtonElement|null>(null),popoverRef=useRef<HTMLDivElement|null>(null);
 const [popupStyle,setPopupStyle]=useState<React.CSSProperties>({});
 useEffect(()=>{if(!open)return;const place=()=>{const rect=triggerRef.current?.getBoundingClientRect();if(!rect)return;const width=286,height=mode==='CMYK'?300:260,gap=8;const left=Math.max(8,Math.min(window.innerWidth-width-8,rect.left));const below=rect.bottom+gap;const top=variant==='dock'||below+height>window.innerHeight-8?Math.max(8,rect.top-height-gap):below;setPopupStyle({position:'fixed',left,top,width:286,zIndex:2147483000});};place();const outside=(e:PointerEvent)=>{const target=e.target as Node;if(!popoverRef.current?.contains(target)&&!triggerRef.current?.contains(target))setOpen(false);};const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};window.addEventListener('resize',place);window.addEventListener('scroll',place,true);document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key);return()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key);};},[open,mode,variant]);
 const channels=useMemo(()=>rgb(value),[value]),cmyk=useMemo(()=>toCmyk(value),[value]);
 return <div className={'color-picker-control '+(variant==='dock'?'color-picker-dock':'color-picker-toolbar')}>
  <button ref={triggerRef} type="button" className="color-picker-trigger" title={title+'（RGB / CMYK）'} aria-label={title+'颜色选择器'} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><i style={{background:value}}/></button>
  {open&&createPortal(<div ref={popoverRef} style={popupStyle} className="color-picker-popover color-picker-popover-portal" role="dialog" aria-label={title+'颜色选择器'} onPointerDown={e=>e.stopPropagation()}>
   <div className="color-picker-preview"><i style={{background:value}}/><code>{value.toUpperCase()}</code><button type="button" onClick={()=>setOpen(false)}>完成</button></div>
   <div className="color-picker-modes"><button type="button" className={mode==='RGB'?'active':''} onClick={()=>setMode('RGB')}>RGB 模式</button><button type="button" className={mode==='CMYK'?'active':''} onClick={()=>setMode('CMYK')}>CMYK 印刷模式</button></div>
   {mode==='RGB'?<div className="color-picker-fields">{(['R','G','B'] as const).map((label,i)=><label key={label}>{label}<input type="number" min="0" max="255" value={channels[i]} onChange={e=>{const next=[...channels];next[i]=Math.max(0,Math.min(255,Number(e.target.value)||0));onChange(hex(next[0],next[1],next[2]));}}/></label>)}<label className="color-picker-native">自定义色<input type="color" value={value} onChange={e=>onChange(e.target.value)}/></label></div>
   :<><div className="color-picker-fields color-picker-cmyk">{(['C','M','Y','K'] as const).map((label,i)=><label key={label}>{label}%<input type="number" min="0" max="100" value={cmyk[i]} onChange={e=>{const next=[...cmyk];next[i]=clamp(Number(e.target.value));onChange(fromCmyk(next[0],next[1],next[2],next[3]));}}/></label>)}</div><small className="color-picker-note">CMYK 数值按常规公式换算为屏幕 RGB 近似色。印刷成品请使用目标 ICC 配置文件转换并以实体色样校对。</small></>}
  </div>,document.body)}
 </div>;
}
