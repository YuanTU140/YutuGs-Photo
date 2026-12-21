export type CropMargins={left:number;top:number;right:number;bottom:number};
export type CropFrame={left:number;top:number;width:number;height:number};
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));
export function clampCropMargins(value:CropMargins):CropMargins{
 return {left:clamp(Number(value.left)||0,0,90),top:clamp(Number(value.top)||0,0,90),right:clamp(Number(value.right)||0,0,90),bottom:clamp(Number(value.bottom)||0,0,90)};
}
export function frameToCropMargins(frame:CropFrame):CropMargins|null{
 const left=clamp(frame.left,0,100),top=clamp(frame.top,0,100),width=clamp(frame.width,0,100-left),height=clamp(frame.height,0,100-top);
 if(width<2||height<2)return null;
 return {left,top,right:100-left-width,bottom:100-top-height};
}
export function getCropSourceRect(width:number,height:number,margins:CropMargins){
 const m=clampCropMargins(margins);
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new Error('图片尺寸无效');
 if(m.left+m.right>=95||m.top+m.bottom>=95)throw new Error('裁切边距过大，请保留至少 5% 的图像');
 const x=Math.round(width*m.left/100),y=Math.round(height*m.top/100);
 const w=Math.max(1,Math.round(width*(100-m.left-m.right)/100)),h=Math.max(1,Math.round(height*(100-m.top-m.bottom)/100));
 return {x,y,width:w,height:h};
}
