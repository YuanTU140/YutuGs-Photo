import { describe, expect, it } from 'vitest';
import { addPuppetPin, convertPathAnchor, createWarpMesh, findLowestEnergyVerticalSeam, mapPointThroughPuppetPins, mapPointThroughWarpMesh, moveWarpMeshPoint, puppetWarpVectorPath, removeVerticalSeam, removeWarpMeshSplit, resizeContentAwareRgba, splitWarpMesh, warpVectorPath, type RgbaImage } from '../src/core/warp';
import type { VectorPath } from '../src/core/model';

const path:VectorPath={nodes:[{anchor:{x:0,y:0},inHandle:null,outHandle:null,kind:'corner'},{anchor:{x:10,y:0},inHandle:null,outHandle:null,kind:'corner'},{anchor:{x:10,y:10},inHandle:null,outHandle:null,kind:'corner'}],segments:[{type:'move',to:0},{type:'line',to:1},{type:'line',to:2}],closed:false,fillRule:'nonzero'};
const image=(width:number,height:number):RgbaImage=>({width,height,data:new Uint8ClampedArray(width*height*4).map((_,i)=>i%4===3?255:((Math.floor(i/4)%width)<2?20:220))});

describe('editable warp and content-aware engines',()=>{
 it('creates, splits and removes horizontal and vertical mesh divisions',()=>{
  const mesh=createWarpMesh({x:0,y:0,width:100,height:80});
  expect(splitWarpMesh(mesh,'horizontal').rows).toBe(3);
  expect(splitWarpMesh(mesh,'vertical').columns).toBe(3);
  expect(removeWarpMeshSplit(splitWarpMesh(mesh,'horizontal'),'horizontal',1).rows).toBe(2);
  expect(removeWarpMeshSplit(splitWarpMesh(mesh,'vertical'),'vertical',1).columns).toBe(2);
 });
 it('preserves non-uniform source spacing across repeated mesh splits and removal',()=>{
  let mesh=createWarpMesh({x:0,y:0,width:100,height:80});
  mesh=splitWarpMesh(mesh,'horizontal');
  mesh=splitWarpMesh(mesh,'horizontal');
  expect(mesh.rowPositions).toEqual([0,0.25,0.5,1]);
  const mapped=mapPointThroughWarpMesh({x:23,y:41},mesh);expect(mapped.x).toBeCloseTo(23);expect(mapped.y).toBeCloseTo(41);
  const reduced=removeWarpMeshSplit(mesh,'horizontal',1),restored=mapPointThroughWarpMesh({x:23,y:41},reduced);expect(restored.x).toBeCloseTo(23);expect(restored.y).toBeCloseTo(41);
 });
 it('maps vector path anchors and bezier handles through a moved mesh node',()=>{
  const mesh=moveWarpMeshPoint(splitWarpMesh(createWarpMesh({x:0,y:0,width:10,height:10}),'horizontal'),0,0,{x:-2,y:-2});
  const warped=warpVectorPath(path,mesh);
  expect(warped.nodes[0].anchor.x).toBeLessThan(0);
 });
 it('converts path anchors into smooth and symmetric handles and back to corners',()=>{
  const smooth=convertPathAnchor(path,1,'smooth');
  expect(smooth.nodes[1].kind).toBe('smooth');
  expect(smooth.nodes[1].inHandle).not.toBeNull();
  const corner=convertPathAnchor(smooth,1,'corner');
  expect(corner.nodes[1].inHandle).toBeNull();
 });
 it('uses local falloff for puppet pins and deforms vector path geometry',()=>{
  const pins=addPuppetPin([],{id:'pin',source:{x:0,y:0},target:{x:5,y:0},radius:20});
  expect(mapPointThroughPuppetPins({x:0,y:0},pins).x).toBe(5);
  expect(mapPointThroughPuppetPins({x:100,y:100},pins)).toEqual({x:100,y:100});
  expect(puppetWarpVectorPath(path,pins).nodes[0].anchor.x).toBe(5);
 });
 it('finds and removes a connected low-energy seam while preserving RGBA',()=>{
  const source=image(4,3),seam=findLowestEnergyVerticalSeam(source);
  expect(seam).toHaveLength(3);
  const result=removeVerticalSeam(source,seam);
  expect(result.width).toBe(3);
  expect(result.height).toBe(3);
  expect(result.data).toHaveLength(36);
 });
 it('content-aware resizes both axes without corrupting alpha bytes',()=>{
  const result=resizeContentAwareRgba(image(4,4),3,5);
  expect(result.width).toBe(3);
  expect(result.height).toBe(5);
  for(let i=3;i<result.data.length;i+=4)expect(result.data[i]).toBe(255);
 });
});
