import { createDocument, createId, type EditorObject, type PathNode, type PathSegment, type VectorObject, type VectorPath } from '../core/model';
import { ygs2ToNativeDocumentV3, type NativeDocumentV3Json } from '../core/nativeDocumentV3';

const number = (value: string | null, fallback = 0) => {
  const parsed = value === null ? NaN : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function parsePathData(data: string): VectorPath | null {
  const tokens=data.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g)??[];
  const nodes:PathNode[]=[],segments:PathSegment[]=[];
  let i=0,cmd='',current={x:0,y:0},start={x:0,y:0},startNode=-1,previous=-1,lastCubic:{x:number;y:number}|null=null,lastQuad:{x:number;y:number}|null=null;
  const isCmd=(s:string)=>/^[a-zA-Z]$/.test(s);
  const read=()=>{const n=Number(tokens[i++]);if(!Number.isFinite(n))throw new Error('invalid path number');return n;};
  const point=(x:number,y:number,rel:boolean)=>rel?{x:current.x+x,y:current.y+y}:{x,y};
  const add=(p:{x:number;y:number})=>{nodes.push({anchor:p,inHandle:null,outHandle:null,kind:'corner'});return nodes.length-1;};
  const appendArc=(rxInput:number,ryInput:number,rotation:number,largeArc:number,sweep:number,end:{x:number;y:number})=>{
    if(previous<0)throw new Error('arc without current point');
    if((largeArc!==0&&largeArc!==1)||(sweep!==0&&sweep!==1))throw new Error('invalid SVG arc flags');
    let rx=Math.abs(rxInput),ry=Math.abs(ryInput);
    const x1=current.x,y1=current.y,x2=end.x,y2=end.y;
    if(Math.abs(x2-x1)<1e-12&&Math.abs(y2-y1)<1e-12)return;
    if(rx<1e-12||ry<1e-12){
      const n=add(end);segments.push({type:'line',to:n});current=end;previous=n;return;
    }
    const phi=rotation*Math.PI/180,cosPhi=Math.cos(phi),sinPhi=Math.sin(phi);
    const dx=(x1-x2)/2,dy=(y1-y2)/2;
    const xp=cosPhi*dx+sinPhi*dy,yp=-sinPhi*dx+cosPhi*dy;
    const lambda=(xp*xp)/(rx*rx)+(yp*yp)/(ry*ry);
    if(lambda>1){const scale=Math.sqrt(lambda);rx*=scale;ry*=scale;}
    const numerator=Math.max(0,rx*rx*ry*ry-rx*rx*yp*yp-ry*ry*xp*xp);
    const denominator=rx*rx*yp*yp+ry*ry*xp*xp;
    const sign=largeArc===sweep?-1:1;
    const factor=denominator===0?0:sign*Math.sqrt(numerator/denominator);
    const cxp=factor*(rx*yp/ry),cyp=factor*(-ry*xp/rx);
    const cx=cosPhi*cxp-sinPhi*cyp+(x1+x2)/2;
    const cy=sinPhi*cxp+cosPhi*cyp+(y1+y2)/2;
    const ux=(xp-cxp)/rx,uy=(yp-cyp)/ry;
    const vx=(-xp-cxp)/rx,vy=(-yp-cyp)/ry;
    let theta=Math.atan2(uy,ux);
    let delta=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy);
    if(!sweep&&delta>0)delta-=Math.PI*2;
    if(sweep&&delta<0)delta+=Math.PI*2;
    const count=Math.max(1,Math.ceil(Math.abs(delta)/(Math.PI/2)));
    const step=delta/count;
    const ellipsePoint=(angle:number)=>({
      x:cx+rx*cosPhi*Math.cos(angle)-ry*sinPhi*Math.sin(angle),
      y:cy+rx*sinPhi*Math.cos(angle)+ry*cosPhi*Math.sin(angle)
    });
    const ellipseDerivative=(angle:number)=>({
      x:-rx*cosPhi*Math.sin(angle)-ry*sinPhi*Math.cos(angle),
      y:-rx*sinPhi*Math.sin(angle)+ry*cosPhi*Math.cos(angle)
    });
    for(let part=0;part<count;part++){
      const nextTheta=theta+step,k=4/3*Math.tan((nextTheta-theta)/4);
      const p1=part===0?current:ellipsePoint(theta);
      const p2=part===count-1?end:ellipsePoint(nextTheta);
      const d1=ellipseDerivative(theta),d2=ellipseDerivative(nextTheta);
      const c1={x:p1.x+k*d1.x,y:p1.y+k*d1.y};
      const c2={x:p2.x-k*d2.x,y:p2.y-k*d2.y};
      nodes[previous].outHandle=c1;
      const n=add(p2);nodes[n].inHandle=c2;
      segments.push({type:'cubic',from:previous,to:n});
      current=p2;previous=n;theta=nextTheta;
    }
  };
  try {
    while(i<tokens.length){
      if(isCmd(tokens[i]))cmd=tokens[i++];
      if(!cmd)return null;
      const rel=cmd===cmd.toLowerCase(),u=cmd.toUpperCase();
      if(u==='Z'){if(startNode<0)return null;segments.push({type:'line',to:startNode});current={...start};previous=startNode;lastCubic=null;lastQuad=null;cmd='';continue;}
      if(u==='M'||u==='L'){const p=point(read(),read(),rel),n=add(p);segments.push({type:u==='M'?'move':'line',to:n});if(u==='M'){start={...p};startNode=n;cmd=rel?'l':'L';}current=p;previous=n;lastCubic=null;lastQuad=null;}
      else if(u==='H'||u==='V'){const v=read(),p={x:u==='H'?(rel?current.x+v:v):current.x,y:u==='V'?(rel?current.y+v:v):current.y},n=add(p);segments.push({type:'line',to:n});current=p;previous=n;lastCubic=null;lastQuad=null;}
      else if(u==='C'){const c1=point(read(),read(),rel),c2=point(read(),read(),rel),end=point(read(),read(),rel);if(previous<0)return null;nodes[previous].outHandle=c1;const n=add(end);nodes[n].inHandle=c2;segments.push({type:'cubic',from:previous,to:n});current=end;previous=n;lastCubic=c2;lastQuad=null;}
      else if(u==='S'){const c1=lastCubic?{x:2*current.x-lastCubic.x,y:2*current.y-lastCubic.y}:{...current},c2=point(read(),read(),rel),end=point(read(),read(),rel);if(previous<0)return null;nodes[previous].outHandle=c1;const n=add(end);nodes[n].inHandle=c2;segments.push({type:'cubic',from:previous,to:n});current=end;previous=n;lastCubic=c2;lastQuad=null;}
      else if(u==='Q'){const controlPoint:{x:number;y:number}=point(read(),read(),rel);const end=point(read(),read(),rel),n=add(end);segments.push({type:'quadratic',to:n,control:controlPoint});current=end;previous=n;lastQuad=controlPoint;lastCubic=null;}
      else if(u==='T'){const control:{x:number;y:number}=lastQuad?{x:2*current.x-lastQuad.x,y:2*current.y-lastQuad.y}:{...current};const end=point(read(),read(),rel),n=add(end);segments.push({type:'quadratic',to:n,control});current=end;previous=n;lastQuad=control;lastCubic=null;}
      else if(u==='A'){const rx=read(),ry=read(),rotation=read(),largeArc=read(),sweep=read(),end=point(read(),read(),rel);appendArc(rx,ry,rotation,largeArc,sweep,end);lastCubic=null;lastQuad=null;}
      else return null;
    }
  } catch{return null;}
  if(!nodes.length||!segments.length)return null;
  return {nodes,segments,closed:/z\s*$/i.test(data.trim()),fillRule:'nonzero'};
}

export function importSvgText(source: string, filename: string) {
  const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (xml.querySelector('parsererror') || xml.documentElement.localName.toLowerCase() !== 'svg') throw new Error('SVG 文件无效');
  const root = xml.documentElement;
  const viewBox = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const width = number(root.getAttribute('width'), viewBox.length === 4 ? viewBox[2] : 1200);
  const height = number(root.getAttribute('height'), viewBox.length === 4 ? viewBox[3] : 800);
  if (!(width > 0 && height > 0 && width <= 30000 && height <= 30000)) throw new Error('SVG 画布尺寸无效或超过 30000 px');
  const doc = createDocument(filename.replace(/\.[^.]+$/, ''), Math.round(width), Math.round(height));
  const layer = doc.layers[0];
  const warnings: string[] = [];
  if (root.querySelector('style')) warnings.push('检测到嵌入式 CSS 样式表；本次导入解析 presentation attributes 和内联 style，复杂选择器仍需转换。');
  const multiply = (a: number[], b: number[]): [number,number,number,number,number,number] => [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
  const parseTransform = (value: string | null): [number,number,number,number,number,number] => {
    let result: number[] = [1,0,0,1,0,0]; if (!value) return result as [number,number,number,number,number,number];
    const re=/([a-zA-Z]+)\s*\(([^)]*)\)/g; let match: RegExpExecArray|null;
    while((match=re.exec(value))){const v=(match[2].match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)||[]).map(Number);let m:number[]=[1,0,0,1,0,0];const rad=(v[0]||0)*Math.PI/180;
      if(match[1]==='matrix'&&v.length===6)m=v;
      else if(match[1]==='translate')m=[1,0,0,1,v[0]||0,v[1]||0];
      else if(match[1]==='scale')m=[v[0]??1,0,0,v[1]??v[0]??1,0,0];
      else if(match[1]==='rotate'){const co=Math.cos(rad),si=Math.sin(rad),rot=[co,si,-si,co,0,0];if(v.length>2)m=multiply(multiply([1,0,0,1,v[1],v[2]],rot),[1,0,0,1,-v[1],-v[2]]);else m=rot;}
      else if(match[1]==='skewX')m=[1,0,Math.tan(rad),1,0,0];
      else if(match[1]==='skewY')m=[1,Math.tan(rad),0,1,0,0];
      result=multiply(result,m);
    } return result as [number,number,number,number,number,number];
  };
  const parseStyle = (element: Element, inherited: Record<string,string>) => {
    const next={...inherited}; const inline=(element.getAttribute('style')??'').split(';');
    for(const part of inline){const at=part.indexOf(':');if(at>0)next[part.slice(0,at).trim()]=part.slice(at+1).trim();}
    for(const key of ['fill','stroke','stroke-width','fill-rule','opacity','fill-opacity','stroke-opacity','display','visibility','font-size','font-family','font-weight','font-style','stroke-linecap','stroke-linejoin','stroke-dasharray']) if(element.hasAttribute(key))next[key]=element.getAttribute(key)!;
    return next;
  };
  const visit = (element: Element, parentMatrix: number[]=[1,0,0,1,0,0], inherited: Record<string,string>={fill:'#000000',stroke:'none','stroke-width':'1',opacity:'1','fill-opacity':'1','stroke-opacity':'1',display:'inline',visibility:'visible','font-size':'16','font-family':'Arial'}) => {
    const tag=element.localName.toLowerCase(), attrs=parseStyle(element,inherited), matrix=multiply(parentMatrix,parseTransform(element.getAttribute('transform')));
    if(attrs.display==='none'||attrs.visibility==='hidden')return;
    if(tag==='g'||tag==='a'||tag==='svg'||tag==='switch'){Array.from(element.children).forEach(child=>visit(child,matrix,attrs));return;}
    const opacity=Math.max(0,Math.min(1,number(attrs.opacity,1)));
    const paint=(key:string)=>{const value=attrs[key]??'none';if(value==='none'||value.startsWith('url('))return null;return value;};
    const fill=paint('fill'),stroke=paint('stroke'),strokeWidth=number(attrs['stroke-width'],1);
    if((attrs.fill??'').startsWith('url(')||element.hasAttribute('mask')||element.hasAttribute('clip-path'))warnings.push(`SVG ${tag} 使用渐变/图案/蒙版/裁切引用，当前对象模型尚不能无损承载该效果。`);
    const addObject=(kind:VectorObject['kind'],geometry:VectorObject['geometry'])=>{
      const object: EditorObject={id:createId('object'),name:element.getAttribute('id')||`${kind} ${layer.objectIds.length+1}`,kind,geometry,transform:matrix as import('../core/model').Matrix,opacity:opacity*number(attrs['fill-opacity'],1),visible:true,locked:false,layerId:layer.id,fill,stroke,strokeWidth} as VectorObject;
      object.strokeLinecap=(attrs['stroke-linecap'] as VectorObject['strokeLinecap'])||'butt';object.strokeLinejoin=(attrs['stroke-linejoin'] as VectorObject['strokeLinejoin'])||'miter';object.strokeDasharray=attrs['stroke-dasharray']&&attrs['stroke-dasharray']!=='none'?attrs['stroke-dasharray']:null;
      doc.objects[object.id]=object;layer.objectIds.push(object.id);
    };
    if(tag==='rect'){const x=number(element.getAttribute('x')),y=number(element.getAttribute('y')),w=number(element.getAttribute('width')),h=number(element.getAttribute('height'));if(w>0&&h>0)addObject('rect',{x,y,width:w,height:h});}
    else if(tag==='circle'||tag==='ellipse'){const rx=tag==='circle'?number(element.getAttribute('r')):number(element.getAttribute('rx')),ry=tag==='circle'?rx:number(element.getAttribute('ry'));if(rx>0&&ry>0)addObject('ellipse',{x:number(element.getAttribute('cx'))-rx,y:number(element.getAttribute('cy'))-ry,width:rx*2,height:ry*2});}
    else if(tag==='path'){const geometry=parsePathData(element.getAttribute('d')??'');if(geometry){geometry.fillRule=attrs['fill-rule']==='evenodd'?'evenodd':'nonzero';addObject('path',geometry);}else warnings.push('存在无法解析的 SVG path 数据，该路径已跳过。');}
    else if(tag==='line'){const x1=number(element.getAttribute('x1')),y1=number(element.getAttribute('y1')),x2=number(element.getAttribute('x2')),y2=number(element.getAttribute('y2'));addObject('path',{nodes:[{anchor:{x:x1,y:y1},inHandle:null,outHandle:null,kind:'corner'},{anchor:{x:x2,y:y2},inHandle:null,outHandle:null,kind:'corner'}],segments:[{type:'move',to:0},{type:'line',to:1}],closed:false,fillRule:'nonzero'});}
    else if(tag==='polyline'||tag==='polygon'){const values=(element.getAttribute('points')??'').trim().split(/[\\s,]+/).filter(Boolean).map(Number);if(values.length>=4&&values.length%2===0){const nodes=[];for(let i=0;i<values.length;i+=2)nodes.push({anchor:{x:values[i],y:values[i+1]},inHandle:null,outHandle:null,kind:'corner' as const});const segments=nodes.map((_,i)=>({type:i===0?'move' as const:'line' as const,to:i}));if(tag==='polygon')segments.push({type:'line',to:0});addObject('path',{nodes,segments,closed:tag==='polygon',fillRule:'nonzero'});}else warnings.push(`SVG ${tag} 点集无效。`);}
    else if(tag==='text'){const fontSize=number(attrs['font-size'],16);addObject('text',{x:number(element.getAttribute('x')),y:number(element.getAttribute('y')),text:element.textContent??'',fontSize,fontFamily:attrs['font-family']??'Arial',fontWeight:attrs['font-weight'],fontStyle:attrs['font-style']});}
    else if(!['defs','title','desc','metadata','style','lineargradient','radialgradient','clippath','mask','symbol'].includes(tag))warnings.push(`未导入 SVG 元素：${tag}`);
  };
  Array.from(root.children).forEach(child=>visit(child));
  if (viewBox.length === 4 && (viewBox[0] !== 0 || viewBox[1] !== 0)) warnings.push('SVG viewBox 起点偏移暂未转换。');
  return { document: doc, warnings };
}

/** Transitional SVG entry point: uses the stable SVG parser, then emits the YGS3 native schema. */
export function importSvgTextV3(source: string, filename: string): { document: NativeDocumentV3Json; warnings: string[] } {
  const imported = importSvgText(source, filename);
  return { document: ygs2ToNativeDocumentV3(imported.document), warnings: imported.warnings };
}
