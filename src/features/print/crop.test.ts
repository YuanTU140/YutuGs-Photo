import {describe,it,expect} from 'vitest';
import {clampCropMargins,frameToCropMargins,getCropSourceRect} from './crop';
describe('secondary print crop geometry',()=>{
 it('converts a dragged frame into four crop margins',()=>{
  expect(frameToCropMargins({left:10,top:15,width:70,height:60})).toEqual({left:10,top:15,right:20,bottom:25});
 });
 it('rejects tiny drag frames',()=>{expect(frameToCropMargins({left:5,top:5,width:1,height:40})).toBeNull();});
 it('clamps numeric margins to the supported range',()=>{expect(clampCropMargins({left:-3,top:12,right:95,bottom:101})).toEqual({left:0,top:12,right:90,bottom:90});});
 it('calculates pixel crop bounds without changing source dimensions',()=>{expect(getCropSourceRect(1000,500,{left:10,top:20,right:15,bottom:10})).toEqual({x:100,y:100,width:750,height:350});});
 it('rejects a crop that would remove almost all source pixels',()=>{expect(()=>getCropSourceRect(100,100,{left:50,top:0,right:45,bottom:0})).toThrow(/至少 5%/);});
});
