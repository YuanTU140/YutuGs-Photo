import {useMemo,useState} from 'react';
export type GradientValue={startColor:string;endColor:string;angle?:number};
type Props={title:string;value?:GradientValue|null;onChange:(value:GradientValue|null)=>void};
const clamp=(n:number,max=100)=>Math.max(0,Math.min(max,Math.round(Number.isFinite(n)?n:0)));
function rgb(hex:string){const h=(hex||'#000000').replace('#','').padEnd(6,'0');return [parseInt(h.slice(0,2),16)||0,parseInt(h.slice(2,4),16)||0,parseInt(h.slice(4,6),16)||0];}
function hex(r:number,g:number,b:number){return '#'+[r,g,b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('').toUpperCase();}
function toCmyk(color:string){const [r,g,b]=rgb(color).map(v=>v/255),k=1-Math.max(r,g,b);return k>=.999?[0,0,0,100]:[clamp((1-r-k)/(1-k)*100),clamp((1-g-k)/(1-k)*100),clamp((1-b-k)/(1-k)*100),clamp(k*100)];}
function fromCmyk(c:number,m:number,y:number,k:number){return hex(255*(1-c/100)*(1-k/100),255*(1-m/100)*(1-k/100),255*(1-y/100)*(1-k/100));}
function toRgb(color:string){return rgb(color);}
function fromRgb(r:number,g:number,b:number){return hex(r,g,b);}
export default function GradientFillControl({title,value,onChange}:Props){
 const gradient=value??{startColor:'#8d6bea',endColor:'#ffffff',angle:0};
 const [mode,setMode]=useState<'RGB'|'CMYK'>('RGB');
 const [start,end]=[gradient.startColor,gradient.endColor];
 const eyedropper=async(which:'startColor'|'endColor')=>{const EyeDropperCtor=(window as any).EyeDropper;if(!EyeDropperCtor){window.alert('当前系统暂不支持屏幕吸管，请使用颜色选择器。');return;}try{const result=await new EyeDropperCtor().open();onChange({...gradient,[which]:result.sRGBHex});}catch{}};
 const startCmyk=useMemo(()=>toCmyk(start),[start]),endCmyk=useMemo(()=>toCmyk(end),[end]);
 const editCmyk=(which:'startColor'|'endColor',channels:number[])=>onChange({...gradient,[which]:fromCmyk(channels[0],channels[1],channels[2],channels[3])});
 return <details className="gradient-control"><summary>{title}渐变填充</summary><div className="gradient-editor">
  <div className="gradient-preview" style={{backgroundImage:'linear-gradient('+(gradient.angle??0)+'deg,'+start+','+end+')'}}/>
  <label>起始色 <span><input type="color" value={start} onChange={e=>onChange({...gradient,startColor:e.target.value})}/><button type="button" onClick={()=>void eyedropper('startColor')}>吸管</button></span></label>
  <label>结束色 <span><input type="color" value={end} onChange={e=>onChange({...gradient,endColor:e.target.value})}/><button type="button" onClick={()=>void eyedropper('endColor')}>吸管</button></span></label>
  <label>渐变角度 <input type="range" min="0" max="360" value={gradient.angle??0} onChange={e=>onChange({...gradient,angle:Number(e.target.value)})}/><output>{gradient.angle??0}°</output></label>
  <div className="gradient-color-mode"><span>色彩模式</span><button type="button" className={mode==='RGB'?'selected':''} onClick={()=>setMode('RGB')}>RGB</button><button type="button" className={mode==='CMYK'?'selected':''} onClick={()=>setMode('CMYK')}>CMYK</button></div>
  {mode==='RGB'?<div className="gradient-channel-grid"><small>起始色 RGB</small>{(['R','G','B'] as const).map((k,i)=><label key={'sr'+k}>{k}<input type="range" min="0" max="255" value={toRgb(start)[i]} onChange={e=>{const v=toRgb(start);v[i]=Number(e.target.value);onChange({...gradient,startColor:fromRgb(v[0],v[1],v[2])});}}/><input aria-label={'起始色'+k} type="number" min="0" max="255" value={toRgb(start)[i]} onChange={e=>{const v=toRgb(start);v[i]=Math.max(0,Math.min(255,Number(e.target.value)||0));onChange({...gradient,startColor:fromRgb(v[0],v[1],v[2])});}}/></label>)}<small>结束色 RGB</small>{(['R','G','B'] as const).map((k,i)=><label key={'er'+k}>{k}<input type="range" min="0" max="255" value={toRgb(end)[i]} onChange={e=>{const v=toRgb(end);v[i]=Number(e.target.value);onChange({...gradient,endColor:fromRgb(v[0],v[1],v[2])});}}/><input aria-label={'结束色'+k} type="number" min="0" max="255" value={toRgb(end)[i]} onChange={e=>{const v=toRgb(end);v[i]=Math.max(0,Math.min(255,Number(e.target.value)||0));onChange({...gradient,endColor:fromRgb(v[0],v[1],v[2])});}}/></label>)}</div>:<div className="gradient-channel-grid"><small>起始色 CMYK</small>{(['C','M','Y','K'] as const).map((k,i)=><label key={'s'+k}>{k}<input type="range" min="0" max="100" value={startCmyk[i]} onChange={e=>{const v=[...startCmyk];v[i]=Number(e.target.value);editCmyk('startColor',v);}}/><input aria-label={'起始色'+k} type="number" min="0" max="100" value={startCmyk[i]} onChange={e=>{const v=[...startCmyk];v[i]=Math.max(0,Math.min(100,Number(e.target.value)||0));editCmyk('startColor',v);}}/></label>)}<small>结束色 CMYK</small>{(['C','M','Y','K'] as const).map((k,i)=><label key={'e'+k}>{k}<input type="range" min="0" max="100" value={endCmyk[i]} onChange={e=>{const v=[...endCmyk];v[i]=Number(e.target.value);editCmyk('endColor',v);}}/><input aria-label={'结束色'+k} type="number" min="0" max="100" value={endCmyk[i]} onChange={e=>{const v=[...endCmyk];v[i]=Math.max(0,Math.min(100,Number(e.target.value)||0));editCmyk('endColor',v);}}/></label>)}</div>}
  <button type="button" onClick={()=>onChange(null)}>取消渐变，恢复纯色</button>
 </div></details>;
}