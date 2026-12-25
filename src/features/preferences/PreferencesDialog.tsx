import { useEffect, useState } from 'react';
import { X, Settings2 } from 'lucide-react';

export type EditorPreferences = {
  units: 'px'|'mm'|'cm'|'in'|'pt';
  nudge: number;
  smartGuides: boolean;
  showAnchors: boolean;
  anchorSize: number;
  ligatures: boolean;
  fontPreview: boolean;
  grid: boolean;
  gridSpacing: number;
  slices: boolean;
  theme: 'gray'|'black'|'graywhite'|'white';
  uiScale: number;
  gpu: boolean;
  historyStates: number;
  autoRecover: boolean;
  preserveSvg: boolean;
  embedImages: boolean;
  richBlack: boolean;
};
export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  units:'px', nudge:1, smartGuides:true, showAnchors:true, anchorSize:6,
  ligatures:true, fontPreview:true, grid:false, gridSpacing:10, slices:true,
  theme:'black', uiScale:100, gpu:true, historyStates:50, autoRecover:true,
  preserveSvg:true, embedImages:true, richBlack:true
};
const sections = [
  {id:'general',label:'常规'}, {id:'selection',label:'选择和锚点显示'},
  {id:'type',label:'文字'}, {id:'units',label:'单位'},
  {id:'guides',label:'参考线和网格'}, {id:'smart',label:'智能参考线'},
  {id:'slices',label:'切片'}, {id:'ligatures',label:'连字'},
  {id:'ui',label:'用户界面'}, {id:'performance',label:'性能'},
  {id:'files',label:'文件处理'}, {id:'clipboard',label:'剪贴板处理'},
  {id:'black',label:'黑色外观'}
] as const;
type Section = typeof sections[number]['id'];
type Props = {open:boolean;onClose:()=>void;onApply:(value:EditorPreferences)=>void};
export default function PreferencesDialog({open,onClose,onApply}:Props) {
  const [section,setSection]=useState<Section>('general');
  const [value,setValue]=useState<EditorPreferences>(DEFAULT_EDITOR_PREFERENCES);
  useEffect(()=>{try{const saved=localStorage.getItem('yutugs-photo-preferences');if(saved)setValue({...DEFAULT_EDITOR_PREFERENCES,...JSON.parse(saved)});}catch{/* ignore invalid local preferences */}},[]);
  if(!open)return null;
  const update=<K extends keyof EditorPreferences>(key:K,next:EditorPreferences[K])=>setValue(v=>({...v,[key]:next}));
  const check=(key:keyof EditorPreferences,label:string,description?:string)=> <label className="pref-check"><input type="checkbox" checked={Boolean(value[key])} onChange={e=>update(key,e.target.checked as never)}/><span><b>{label}</b>{description&&<small>{description}</small>}</span></label>;
  const number=(key:'nudge'|'anchorSize'|'gridSpacing'|'uiScale'|'historyStates',label:string,min:number,max:number,unit='')=><label className="pref-row"><span>{label}</span><span><input type="number" min={min} max={max} value={value[key]} onChange={e=>update(key,Math.max(min,Math.min(max,Number(e.target.value)||min)) as never)}/>{unit}</span></label>;
  const select=(key:'units'|'theme',label:string,options:{value:string;label:string}[])=><label className="pref-row"><span>{label}</span><select value={value[key]} onChange={e=>update(key,e.target.value as never)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
  return <div className="pref-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section className="pref-dialog" role="dialog" aria-modal="true" aria-label="首选项"><header className="pref-header"><div><Settings2 size={18}/><b>首选项</b><small>YutuGs-Visual Communication 编辑器设置</small></div><button onClick={onClose} aria-label="关闭"><X size={18}/></button></header><div className="pref-body"><nav className="pref-nav">{sections.map(s=><button key={s.id} className={section===s.id?'active':''} onClick={()=>setSection(s.id)}>{s.label}</button>)}</nav><div className="pref-content"><h2>{sections.find(s=>s.id===section)?.label}</h2>
    {section==='general'&&<>{number('nudge','键盘微移距离',1,1000,' px')}{check('autoRecover','自动恢复','异常退出后尝试恢复工作文档')}</>}
    {section==='selection'&&<>{check('showAnchors','显示锚点与控制手柄')}{number('anchorSize','锚点显示尺寸',3,16,' px')}</>}
    {section==='type'&&<>{check('fontPreview','字体菜单预览')}{check('ligatures','启用 OpenType 连字')}</>}
    {section==='units'&&<>{select('units','常规单位',[{value:'px',label:'像素 (px)'},{value:'mm',label:'毫米 (mm)'},{value:'cm',label:'厘米 (cm)'},{value:'in',label:'英寸 (in)'},{value:'pt',label:'点 (pt)'}])}</>}
    {section==='guides'&&<>{check('grid','显示网格')}{number('gridSpacing','网格间距',1,1000,' px')}</>}
    {section==='smart'&&check('smartGuides','启用智能参考线','移动对象时显示对齐和间距提示')}
    {section==='slices'&&check('slices','显示切片边界')}
    {section==='ligatures'&&check('ligatures','启用连字替换','使用字体内置的 OpenType ligature 特性')}
    {section==='ui'&&<>{select('theme','界面主题',[{value:'gray',label:'灰'},{value:'black',label:'黑'},{value:'graywhite',label:'灰白'},{value:'white',label:'白'}])}{number('uiScale','界面缩放',80,150,'%')}</>}
    {section==='performance'&&<>{check('gpu','启用 GPU 加速（可用时）')}{number('historyStates','历史记录状态数',10,500,' 步')}</>}
    {section==='files'&&<>{check('autoRecover','自动恢复文档')}{check('embedImages','将导入图像嵌入 YGS 文档')}</>}
    {section==='clipboard'&&<>{check('preserveSvg','复制时保留 SVG 矢量数据')}{check('embedImages','复制时包含图像数据')}</>}
    {section==='black'&&<>{check('richBlack','导出印刷黑色时使用丰富黑设置')}{<p className="pref-note">此选项仅影响支持该设置的 CMYK 输出流程，不会改变 RGB 画布显示。</p>}</>}
  </div></div><footer className="pref-footer"><button className="pref-secondary" onClick={()=>{setValue(DEFAULT_EDITOR_PREFERENCES);}}>恢复默认</button><span/><button className="pref-secondary" onClick={onClose}>取消</button><button className="pref-primary" onClick={()=>{localStorage.setItem('yutugs-photo-preferences',JSON.stringify(value));onApply(value);onClose();}}>确定</button></footer></section></div>;
}
