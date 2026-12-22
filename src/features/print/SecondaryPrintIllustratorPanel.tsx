import { useState } from 'react';
import { MousePointer2, MousePointer, PenTool, Minus, Square, Spline, Eraser, Scissors, Layers3, Combine, AlignHorizontalJustifyCenter, AlignVerticalJustifyCenter, Move, RotateCw, ChevronDown, ChevronRight } from 'lucide-react';

type PrintItem = { id:string; text:string; x:number; y:number; size:number; fontFamily:string; bold:boolean; align:'start'|'middle'|'end' };
type Props = { items:PrintItem[]; selected:string|null; onSelect:(id:string)=>void; onUpdate:(id:string,patch:Partial<PrintItem>)=>void; onAlign:(kind:'left'|'center'|'right'|'top'|'middle'|'bottom'|'distribute-x'|'distribute-y')=>void };
const groups = [
 {id:'pen',label:'钢笔工具',icon:PenTool,children:['钢笔工具','添加锚点工具','删除锚点工具','锚点工具']},
 {id:'line',label:'直线工具',icon:Minus,children:['直线段工具','弧形工具','螺旋线工具','矩形网格工具','极坐标网格工具']},
 {id:'shape',label:'矩形工具',icon:Square,children:['矩形工具','圆角矩形工具','椭圆工具','多边形工具','星形工具']},
 {id:'eraser',label:'橡皮工具',icon:Eraser,children:['橡皮擦工具','剪刀工具','美工刀工具']}
];
export default function SecondaryPrintIllustratorPanel({items,selected,onSelect,onUpdate,onAlign}:Props){
 const [tool,setTool]=useState('选择工具'),[flyout,setFlyout]=useState<string|null>(null),[open,setOpen]=useState<string[]>(['图层','路径查找器','对齐/分布','变换']);
 const [curve,setCurve]=useState(false);
 const current=items.find(i=>i.id===selected);
 const toggle=(name:string)=>setOpen(v=>v.includes(name)?v.filter(x=>x!==name):[...v,name]);
 const toolButton=(name:string,Icon:any,hasMenu=false)=> <div className="sp-ai-tool-wrap" key={name}><button type="button" title={name} aria-label={name} className={tool===name?'active':''} onClick={()=>{setTool(name);setFlyout(hasMenu?(flyout===name?null:name):null);}}><Icon size={16}/><span>{name}</span>{hasMenu&&<ChevronDown size={11}/>}</button>{hasMenu&&flyout===name&&<div className="sp-ai-flyout">{groups.find(g=>g.label===name)?.children.map(child=><button type="button" key={child} className={tool===child?'active':''} onClick={()=>{setTool(child);setFlyout(null);}}>{child}</button>)}</div>}</div>;
 const panel=(name:string,content:React.ReactNode)=><section className="sp-ai-panel" key={name}><button className="sp-ai-panel-title" onClick={()=>toggle(name)}><b>{open.includes(name)?<ChevronDown size={14}/>:<ChevronRight size={14}/>} {name}</b></button>{open.includes(name)&&<div className="sp-ai-panel-content">{content}</div>}</section>;
 return <div className="sp-ai-suite">
  <div className="sp-ai-tools-heading">Illustrator 风格工具栏 <small>当前：{tool}</small></div>
  <div className="sp-ai-tools">
   {toolButton('选择工具',MousePointer2)}{toolButton('直接选择工具',MousePointer)}
   {groups.map(g=>toolButton(g.label,g.icon,true))}
   <div className="sp-ai-tool-wrap"><button type="button" className={tool==='弯曲工具'?'active':''} onClick={()=>{setTool('弯曲工具');setFlyout(null);}}><Spline size={16}/><span>弯曲工具</span></button></div>
  </div>
  <div className="sp-ai-panels">
   {panel('图层',<><div className="sp-ai-layer-row"><Layers3 size={14}/><b>二次印刷图层</b><small>{items.length} 个对象</small></div>{items.map((item,index)=><button className={'sp-ai-layer-row '+(selected===item.id?'active':'')} key={item.id} onClick={()=>onSelect(item.id)}><span>◇</span><span>{item.text.replace(/\n/g,' / ')||'空白文字'}</span><small>{index+1}</small></button>)}</>)}
   {panel('路径查找器',<><div className="sp-ai-action-grid"><button disabled title="当前工作平台的排版对象为文字对象，尚未转换为可布尔运算的矢量路径。"><Combine size={14}/>联集</button><button disabled>减去顶层</button><button disabled>交集</button><button disabled>排除重叠</button></div><small>路径查找器面板已加入。文字对象需先转换为矢量轮廓后，才能执行路径布尔运算。</small></>)}
   {panel('对齐/分布',<><div className="sp-ai-action-grid">{[['left','左对齐'],['center','水平居中'],['right','右对齐'],['top','顶对齐'],['middle','垂直居中'],['bottom','底对齐'],['distribute-x','水平分布'],['distribute-y','垂直分布']].map(([key,label])=><button key={key} onClick={()=>onAlign(key as Parameters<Props['onAlign']>[0])}><AlignHorizontalJustifyCenter size={13}/>{label}</button>)}</div><small>对当前所有文字对象执行位置对齐与均匀分布。</small></>)}
   {panel('变换',current?<><label>X（cm）<input type="number" step=".1" value={current.x} onChange={e=>onUpdate(current.id,{x:Number(e.target.value)||0})}/></label><label>Y（cm）<input type="number" step=".1" value={current.y} onChange={e=>onUpdate(current.id,{y:Number(e.target.value)||0})}/></label><label>字号（pt）<input type="number" min="1" value={current.size} onChange={e=>onUpdate(current.id,{size:Math.max(1,Number(e.target.value)||1)})}/></label><div className="sp-ai-action-grid"><button onClick={()=>onUpdate(current.id,{x:current.x-1})}><Move size={13}/>左移 1 cm</button><button onClick={()=>onUpdate(current.id,{x:current.x+1})}>右移 1 cm</button><button onClick={()=>onUpdate(current.id,{y:current.y-1})}><RotateCw size={13}/>上移 1 cm</button><button onClick={()=>onUpdate(current.id,{y:current.y+1})}>下移 1 cm</button></div></>:<small>选择一个排版对象后编辑变换参数。</small>)}
  </div>
 </div>;
}
