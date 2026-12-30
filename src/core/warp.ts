import type { Point, VectorPath } from './model';

export type WarpBounds = { x: number; y: number; width: number; height: number };
export type WarpMesh = { columns: number; rows: number; bounds: WarpBounds; points: Point[]; columnPositions?: number[]; rowPositions?: number[] };
export type WarpAxis = 'horizontal' | 'vertical';
export type PuppetPin = { id: string; source: Point; target: Point; radius: number };

const finitePoint = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
function assertBounds(bounds: WarpBounds) {
  if (![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) {
    throw new Error('Warp bounds must be finite and have positive dimensions');
  }
}
export function validateWarpMesh(mesh: WarpMesh): void {
  assertBounds(mesh.bounds);
  if (!Number.isInteger(mesh.columns) || !Number.isInteger(mesh.rows) || mesh.columns < 2 || mesh.rows < 2 ||
      mesh.points.length !== mesh.columns * mesh.rows || mesh.points.some(p => !finitePoint(p))) {
    throw new Error('Warp mesh dimensions or control points are invalid');
  }
  const columns=mesh.columnPositions??Array.from({length:mesh.columns},(_,i)=>i/(mesh.columns-1));
  const rows=mesh.rowPositions??Array.from({length:mesh.rows},(_,i)=>i/(mesh.rows-1));
  const validAxis=(values:number[],length:number)=>values.length===length&&values.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=1&&(i===0?v===0:v>values[i-1]))&&values.at(-1)===1;
  if(!validAxis(columns,mesh.columns)||!validAxis(rows,mesh.rows))throw new Error('Warp mesh source coordinates are invalid');
}
export function createWarpMesh(bounds: WarpBounds, columns = 2, rows = 2): WarpMesh {
  assertBounds(bounds);
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 2 || rows < 2 || columns > 64 || rows > 64) {
    throw new Error('Warp mesh must have between 2 and 64 rows and columns');
  }
  const points: Point[] = [];
  for (let row=0; row<rows; row++) for (let column=0; column<columns; column++) {
    points.push({x:bounds.x+bounds.width*column/(columns-1),y:bounds.y+bounds.height*row/(rows-1)});
  }
  return {columns,rows,bounds:{...bounds},points,columnPositions:Array.from({length:columns},(_,i)=>i/(columns-1)),rowPositions:Array.from({length:rows},(_,i)=>i/(rows-1))};
}
export function splitWarpMesh(mesh: WarpMesh, axis: WarpAxis, index?: number): WarpMesh {
  validateWarpMesh(mesh);
  const count=axis==='horizontal'?mesh.rows:mesh.columns;
  const insertAt=index??Math.floor(count/2);
  if (!Number.isInteger(insertAt)||insertAt<1||insertAt>=count) throw new Error('Split position must be between existing mesh rows or columns');
  const result: Point[]=[];
  const columnPositions=mesh.columnPositions??Array.from({length:mesh.columns},(_,i)=>i/(mesh.columns-1));
  const rowPositions=mesh.rowPositions??Array.from({length:mesh.rows},(_,i)=>i/(mesh.rows-1));
  if(axis==='horizontal'){
    for(let row=0;row<mesh.rows;row++){
      for(let col=0;col<mesh.columns;col++) result.push({...mesh.points[row*mesh.columns+col]});
      if(row===insertAt-1) for(let col=0;col<mesh.columns;col++){
        const a=mesh.points[row*mesh.columns+col],b=mesh.points[(row+1)*mesh.columns+col];
        result.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
      }
    }
    const nextRows=[...rowPositions];nextRows.splice(insertAt,0,(rowPositions[insertAt-1]+rowPositions[insertAt])/2);
    return {...mesh,rows:mesh.rows+1,rowPositions:nextRows,points:result};
  }
  for(let row=0;row<mesh.rows;row++){
    for(let col=0;col<mesh.columns;col++){
      result.push({...mesh.points[row*mesh.columns+col]});
      if(col===insertAt-1){const a=mesh.points[row*mesh.columns+col],b=mesh.points[row*mesh.columns+col+1];result.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2});}
    }
  }
  const nextColumns=[...columnPositions];nextColumns.splice(insertAt,0,(columnPositions[insertAt-1]+columnPositions[insertAt])/2);
  return {...mesh,columns:mesh.columns+1,columnPositions:nextColumns,points:result};
}
export function removeWarpMeshSplit(mesh: WarpMesh, axis: WarpAxis, index: number): WarpMesh {
  validateWarpMesh(mesh);
  const count=axis==='horizontal'?mesh.rows:mesh.columns;
  if(count<=2||!Number.isInteger(index)||index<=0||index>=count-1) throw new Error('Cannot remove this boundary or the last interior mesh split');
  const points:Point[]=[];
  if(axis==='horizontal'){
    for(let row=0;row<mesh.rows;row++)if(row!==index)for(let col=0;col<mesh.columns;col++)points.push({...mesh.points[row*mesh.columns+col]});
    const rowPositions=[...(mesh.rowPositions??Array.from({length:mesh.rows},(_,i)=>i/(mesh.rows-1)))];rowPositions.splice(index,1);
    return {...mesh,rows:mesh.rows-1,rowPositions,points};
  }
  for(let row=0;row<mesh.rows;row++)for(let col=0;col<mesh.columns;col++)if(col!==index)points.push({...mesh.points[row*mesh.columns+col]});
  const columnPositions=[...(mesh.columnPositions??Array.from({length:mesh.columns},(_,i)=>i/(mesh.columns-1)))];columnPositions.splice(index,1);
  return {...mesh,columns:mesh.columns-1,columnPositions,points};
}
export function moveWarpMeshPoint(mesh: WarpMesh, row: number, column: number, target: Point): WarpMesh {
  validateWarpMesh(mesh);
  if(!Number.isInteger(row)||!Number.isInteger(column)||row<0||row>=mesh.rows||column<0||column>=mesh.columns||!finitePoint(target)) throw new Error('Warp control point is invalid');
  const points=mesh.points.map(p=>({...p}));points[row*mesh.columns+column]={...target};
  return {...mesh,points};
}
export function mapPointThroughWarpMesh(point: Point, mesh: WarpMesh): Point {
  validateWarpMesh(mesh);
  const {x,y,width,height}=mesh.bounds;
  const u=(point.x-x)/width,v=(point.y-y)/height;
  if(u<0||u>1||v<0||v>1)return {...point};
  const columnPositions=mesh.columnPositions??Array.from({length:mesh.columns},(_,i)=>i/(mesh.columns-1));
  const rowPositions=mesh.rowPositions??Array.from({length:mesh.rows},(_,i)=>i/(mesh.rows-1));
  let col=0,row=0;
  while(col<mesh.columns-2&&u>columnPositions[col+1])col++;
  while(row<mesh.rows-2&&v>rowPositions[row+1])row++;
  const tx=(u-columnPositions[col])/(columnPositions[col+1]-columnPositions[col]);
  const ty=(v-rowPositions[row])/(rowPositions[row+1]-rowPositions[row]);
  const p00=mesh.points[row*mesh.columns+col],p10=mesh.points[row*mesh.columns+col+1];
  const p01=mesh.points[(row+1)*mesh.columns+col],p11=mesh.points[(row+1)*mesh.columns+col+1];
  const blend=(a:number,b:number,c:number,d:number)=>a*(1-tx)*(1-ty)+b*tx*(1-ty)+c*(1-tx)*ty+d*tx*ty;
  return {x:blend(p00.x,p10.x,p01.x,p11.x),y:blend(p00.y,p10.y,p01.y,p11.y)};
}
export function warpVectorPath(path: VectorPath, mesh: WarpMesh): VectorPath {
  validateWarpMesh(mesh);
  const map=(p:Point|null)=>p?mapPointThroughWarpMesh(p,mesh):null;
  return {...path,nodes:path.nodes.map(node=>({...node,anchor:map(node.anchor)!,inHandle:map(node.inHandle),outHandle:map(node.outHandle)})),
    segments:path.segments.map(segment=>segment.type==='quadratic'?{...segment,control:map(segment.control)!}:{...segment})};
}
export function convertPathAnchor(path: VectorPath, index: number, kind: 'corner'|'smooth'|'symmetric'): VectorPath {
  const node=path.nodes[index];if(!node)throw new Error('Path anchor not found');
  const nodes=path.nodes.map(item=>({...item,anchor:{...item.anchor},inHandle:item.inHandle?{...item.inHandle}:null,outHandle:item.outHandle?{...item.outHandle}:null}));
  const current=nodes[index];
  if(kind==='corner'){current.kind='corner';current.inHandle=null;current.outHandle=null;}
  else {
    const previous=nodes[(index-1+nodes.length)%nodes.length],next=nodes[(index+1)%nodes.length];
    const dx=(next?.anchor.x??current.anchor.x)-(previous?.anchor.x??current.anchor.x);
    const dy=(next?.anchor.y??current.anchor.y)-(previous?.anchor.y??current.anchor.y);
    const length=Math.hypot(dx,dy)||1,ux=dx/length,uy=dy/length;
    const incoming=current.inHandle?Math.hypot(current.anchor.x-current.inHandle.x,current.anchor.y-current.inHandle.y):Math.max(1,length/6);
    const outgoing=current.outHandle?Math.hypot(current.outHandle.x-current.anchor.x,current.outHandle.y-current.anchor.y):Math.max(1,length/6);
    current.inHandle={x:current.anchor.x-ux*incoming,y:current.anchor.y-uy*incoming};
    current.outHandle={x:current.anchor.x+ux*outgoing,y:current.anchor.y+uy*outgoing};
    if(kind==='symmetric'){const radius=Math.max(incoming,outgoing);current.inHandle={x:current.anchor.x-ux*radius,y:current.anchor.y-uy*radius};current.outHandle={x:current.anchor.x+ux*radius,y:current.anchor.y+uy*radius};}
    current.kind=kind;
  }
  return {...path,nodes};
}
export function addPuppetPin(pins: PuppetPin[], pin: PuppetPin): PuppetPin[] {
  if(!pin.id||!finitePoint(pin.source)||!finitePoint(pin.target)||!Number.isFinite(pin.radius)||pin.radius<=0)throw new Error('Puppet pin must have a valid position and positive radius');
  return [...pins.filter(item=>item.id!==pin.id),{...pin,source:{...pin.source},target:{...pin.target}}];
}
export function mapPointThroughPuppetPins(point: Point, pins: PuppetPin[]): Point {
  let dx=0,dy=0,total=0;
  for(const pin of pins){const distance=Math.hypot(point.x-pin.source.x,point.y-pin.source.y);if(distance>=pin.radius)continue;
    const t=1-distance/pin.radius,weight=t*t*(3-2*t);dx+=(pin.target.x-pin.source.x)*weight;dy+=(pin.target.y-pin.source.y)*weight;total+=weight;}
  if(total===0)return {...point};
  const scale=Math.min(1,total);return {x:point.x+dx/Math.max(1,total)*scale,y:point.y+dy/Math.max(1,total)*scale};
}
export function puppetWarpVectorPath(path: VectorPath, pins: PuppetPin[]): VectorPath {
  const map=(p:Point|null)=>p?mapPointThroughPuppetPins(p,pins):null;
  return {...path,nodes:path.nodes.map(node=>({...node,anchor:map(node.anchor)!,inHandle:map(node.inHandle),outHandle:map(node.outHandle)})),
    segments:path.segments.map(segment=>segment.type==='quadratic'?{...segment,control:map(segment.control)!}:{...segment})};
}

export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray };
function validateRgba(image:RgbaImage){if(!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.data.length!==image.width*image.height*4)throw new Error('RGBA image dimensions do not match its pixel buffer');}
function luminance(data:Uint8ClampedArray,index:number){const alpha=data[index+3]/255;return (0.299*data[index]+0.587*data[index+1]+0.114*data[index+2])*alpha+255*(1-alpha);}
function energyAt(image:RgbaImage,x:number,y:number){const l=(xx:number,yy:number)=>luminance(image.data,(Math.max(0,Math.min(image.height-1,yy))*image.width+Math.max(0,Math.min(image.width-1,xx)))*4);return Math.abs(l(x+1,y)-l(x-1,y))+Math.abs(l(x,y+1)-l(x,y-1));}
export function findLowestEnergyVerticalSeam(image:RgbaImage):number[]{
  validateRgba(image);
  const {width,height}=image;
  const scale=Math.min(1,384/Math.max(width,height));
  if(scale<1){
    const smallWidth=Math.max(1,Math.round(width*scale)),smallHeight=Math.max(1,Math.round(height*scale));
    const smallData=new Uint8ClampedArray(smallWidth*smallHeight*4);
    for(let y=0;y<smallHeight;y++)for(let x=0;x<smallWidth;x++){
      const sx=Math.min(width-1,Math.floor((x+0.5)*width/smallWidth)),sy=Math.min(height-1,Math.floor((y+0.5)*height/smallHeight));
      const from=(sy*width+sx)*4,to=(y*smallWidth+x)*4;smallData.set(image.data.subarray(from,from+4),to);
    }
    const coarse=findLowestEnergyVerticalSeam({width:smallWidth,height:smallHeight,data:smallData});
    const seam:number[]=new Array(height);let previousX=0;
    for(let y=0;y<height;y++){
      const sampleY=height<=1?0:y*(smallHeight-1)/(height-1),lo=Math.floor(sampleY),hi=Math.min(smallHeight-1,lo+1),t=sampleY-lo;
      const coarseX=coarse[lo]*(1-t)+coarse[hi]*t;
      const mapped=Math.round(coarseX*(width-1)/Math.max(1,smallWidth-1));
      const x=y===0?mapped:Math.max(previousX-1,Math.min(previousX+1,mapped));
      seam[y]=Math.max(0,Math.min(width-1,x));previousX=seam[y];
    }
    return seam;
  }
  const previous=new Float64Array(width),current=new Float64Array(width),back=new Int32Array(width*height);
  for(let x=0;x<width;x++)previous[x]=energyAt(image,x,0);
  for(let y=1;y<height;y++){for(let x=0;x<width;x++){let best=x,cost=previous[x];if(x>0&&previous[x-1]<cost){best=x-1;cost=previous[x-1];}if(x+1<width&&previous[x+1]<cost){best=x+1;cost=previous[x+1];}current[x]=cost+energyAt(image,x,y);back[y*width+x]=best;}previous.set(current);}
  let x=0;for(let i=1;i<width;i++)if(previous[i]<previous[x])x=i;
  const seam=new Array<number>(height);for(let y=height-1;y>=0;y--){seam[y]=x;if(y>0)x=back[y*width+x];}return seam;
}
export function removeVerticalSeam(image:RgbaImage,seam:number[]):RgbaImage{
  validateRgba(image);if(image.width<=1||seam.length!==image.height||seam.some(x=>!Number.isInteger(x)||x<0||x>=image.width))throw new Error('Vertical seam is invalid for this image');
  const data=new Uint8ClampedArray((image.width-1)*image.height*4);
  for(let y=0;y<image.height;y++){const cut=seam[y];if(y&&Math.abs(cut-seam[y-1])>1)throw new Error('Vertical seam must be 8-connected');for(let x=0;x<image.width-1;x++){const sourceX=x<cut?x:x+1,si=(y*image.width+sourceX)*4,di=(y*(image.width-1)+x)*4;data.set(image.data.subarray(si,si+4),di);}}
  return {width:image.width-1,height:image.height,data};
}
function transposeRgba(image:RgbaImage):RgbaImage{const data=new Uint8ClampedArray(image.data.length);for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++){const a=(y*image.width+x)*4,b=(x*image.height+y)*4;data.set(image.data.subarray(a,a+4),b);}return {width:image.height,height:image.width,data};}
function insertVerticalSeam(image:RgbaImage,seam:number[]):RgbaImage{
  const data=new Uint8ClampedArray((image.width+1)*image.height*4);
  for(let y=0;y<image.height;y++){const cut=seam[y];for(let x=0;x<image.width;x++){const si=(y*image.width+x)*4,di=(y*(image.width+1)+(x<=cut?x:x+1))*4;data.set(image.data.subarray(si,si+4),di);}const left=(y*image.width+cut)*4,right=(y*image.width+Math.min(image.width-1,cut+1))*4,di=(y*(image.width+1)+cut+1)*4;for(let c=0;c<4;c++)data[di+c]=Math.round((image.data[left+c]+image.data[right+c])/2);}
  return {width:image.width+1,height:image.height,data};
}
function resizeWidth(image:RgbaImage,target:number):RgbaImage{let result=image;while(result.width!==target){const seam=findLowestEnergyVerticalSeam(result);result=target<result.width?removeVerticalSeam(result,seam):insertVerticalSeam(result,seam);}return result;}
export function resizeContentAwareRgba(image:RgbaImage,targetWidth:number,targetHeight:number):RgbaImage{
  validateRgba(image);const steps=Math.abs(targetWidth-image.width)+Math.abs(targetHeight-image.height);if(!Number.isInteger(targetWidth)||!Number.isInteger(targetHeight)||targetWidth<1||targetHeight<1||targetWidth>8192||targetHeight>8192||steps>2048||steps*Math.min(384,image.width)*Math.min(384,image.height)>140_000_000)throw new Error('内容识别缩放目标超出单次计算预算，请缩小本次尺寸变化后再试');
  let result=resizeWidth({width:image.width,height:image.height,data:new Uint8ClampedArray(image.data)},targetWidth);
  if(result.height!==targetHeight){const transposed=transposeRgba(result),resized=resizeWidth(transposed,targetHeight);result=transposeRgba(resized);}
  return result;
}
