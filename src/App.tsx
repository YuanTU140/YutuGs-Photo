import { Fragment, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import readmeText from '../README.md?raw';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { writePsd } from 'ag-psd';
import { bitmapToCanvas, readPsdInWorker, releasePsdBitmaps } from './io/psdWorker';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
import { MousePointer2, PenTool, Square, Circle, Hand, ZoomIn, ZoomOut, Layers3, PanelLeft, PanelRight, Undo2, Redo2, Brush, Eraser, Pipette, PaintBucket, Type, Move, Plus, Crop, CircleDashed, SquareDashed, Hexagon, Blend, MoveHorizontal, Move3d, Ruler, Triangle, Star, Wand2, SlidersHorizontal, Minus, Spline, Orbit, AlignLeft, AlignRight, AlignHorizontalJustifyCenter, AlignStartVertical, AlignEndVertical, AlignVerticalJustifyCenter, AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween } from 'lucide-react';
import PreferencesDialog, { type EditorPreferences } from './features/preferences/PreferencesDialog';
import { createDocument, createId, identityMatrix } from './core/model';
import type { EditorObject, Id, Point, RasterAsset } from './core/model';
import { applyCurvesRgba, applyLevelsRgba, desaturateRgba, featherAlphaRgba, invertRgba, resampleRgba, type RgbaPixels } from './core/rasterEffects';
import { addPathAnchorAt, convertPathAnchorAt, createThreePointCurvePath, constrainPenHandle, fitFreehandPath, removePathAnchorAt, setPathNodeDirection, setPathNodeHandle, smoothPathNodes } from './features/tools/penTools';
import type { EditorCommand } from './core/commands';
import RasterAdjustmentDialog, { type RasterAdjustmentSettings } from './features/raster/RasterAdjustmentDialog';
import DocumentImageSizeDialog from './features/raster/DocumentImageSizeDialog';
import { applyDocumentImageSize, type DocumentImageSizeOptions } from './core/documentImageSize';
import { blendRgbaWithSelectionMask, eraseRgbaWithSelectionMask, featherSelectionMask, rasterizeSelectionMask, type PixelSelection } from './core/selectionMask';
import { rasterizePathSelectionMask } from './core/vectorSelection';
import { createHistory, dispatch, redo, undo } from './core/history';
import type { HistoryState } from './core/history';
import { defaultViewport, panBy, screenToDocument, zoomAt } from './core/viewport';
import type { Viewport } from './core/viewport';
import { applyMatrix, getLocalBounds, getObjectBounds, hitTest, invertMatrix, multiplyMatrices, unionBounds } from './core/geometry';
import { createInteractiveTransform } from './core/transform';
import { identityProjective, multiplyProjective, projectiveFromRectToQuad, projectiveToCssMatrix3d, projectiveIdentity, applyProjective, invertProjective, affineToProjective } from './core/projective';
import { emptySelection, getSelectionBounds, selectByPoint, selectInRectangle } from './core/selection';
import type { SelectionState } from './core/model';
import SvgArtboard from './renderer/SvgArtboard';
import { importSvgText } from './io/svg';
import { auditPsdLayerTree, normalizePsdOpacity, serializePsdDescriptor } from './io/psd';
import { encodeYgs, decodeYgs } from './persistence/ygs';
import AiWorkspace from './features/ai/AiWorkspace';
import PrintColorWorkspace from './features/print/PrintColorWorkspace';
import ColorPickerControl from './features/print/ColorPickerControl';
import GradientFillControl from './features/print/GradientFillControl';
import type { GradientValue } from './features/print/GradientFillControl';

import AppControlPanel from './features/updates/AppControlPanel';
import ExportDialog from './features/export/ExportDialog';
import SecondaryPrintWorkspace from './features/print/SecondaryPrintWorkspace';
import PackagingAuditWorkspace from './features/audit/PackagingAuditWorkspace';
import { packagingTemplates, getTemplateLabel, type BagType } from './lib/packagingTemplates';
import { booleanPath } from './core/pathBoolean';
import { findInDocument, replaceInDocument } from './core/findReplace';
import { getEditableLayerTarget, getLayerAncestryState, getLayerDepth } from './core/layerTree';
import { snapPointToGuides } from './core/guides';
import { formatDocumentValue, toDocumentPixels } from './core/units';
import { DEFAULT_SHORTCUTS, eventToShortcut, findShortcutConflicts, type ShortcutBinding } from './core/shortcuts';
import { canvasBlob, compositeCanvas, encodeRasterEps, encodeRasterPdf, renderSvgCanvas } from './io/portableFormats';
import { getNativeEngineInfo } from './nativeBridge';
import { auditYgs2DocumentForV3Migration, nativeDocumentV3ToCanvasProjection, ygs2ToNativeDocumentV3 } from './core/nativeDocumentV3';
import { nativeSessionIdForTab } from './core/nativeSessionBinding';
import { NativeDocumentV3SessionManager } from './core/nativeEditorV3';
import { decodeNativeYgs3, encodeNativeYgs3 } from './persistence/ygs3';
import type { NativeSessionSnapshotV3 } from './core/nativeEditorV3';
import { toNativeEditCommandsV3 } from './core/nativeCommandBridge';
import { convertPathAnchor as convertWarpPathAnchor, createWarpMesh, splitWarpMesh, removeWarpMeshSplit, addPuppetPin, moveWarpMeshPoint, resizeContentAwareRgba } from './core/warp';

type HistoryAction = { type: 'undo' } | { type: 'redo' } | { type: 'command'; command: EditorCommand } | { type: 'replace'; document: ReturnType<typeof createDocument> } | { type: 'restore'; state: HistoryState };
function historyReducer(state: HistoryState, action: HistoryAction) {
  switch (action.type) {
    case 'undo': return undo(state);
    case 'redo': return redo(state);
    case 'replace': return createHistory(action.document);
    case 'restore': return action.state;
    case 'command': return dispatch(state, action.command);
  }
}
type TransformHandle = import('./core/transform').TransformHandle;
type ProjectiveHandle = `p-${'nw'|'ne'|'se'|'sw'}`;
type DragState = { kind: 'move'|'mirror'|'marquee'|'resize'|'rotate'|'projective'|'draw'|'crop'|'pan'|'stroke'|'node'|'pen-handle'|'convert-point'|'guide'|'artboard'|'gradient'|'warp-node'|'puppet-pin'; pointerId: number; start: Point; current: Point; ids: Id[]; initial: Record<string, EditorObject['transform']>; initialProjectives?: Record<string, NonNullable<EditorObject['projectiveTransform']>>; corner?: 'nw'|'ne'|'se'|'sw'; bounds: NonNullable<ReturnType<typeof getSelectionBounds>> | null; handle?: TransformHandle; additive: boolean; tool?: string; viewportStart?: Viewport; points?: Point[]; objectId?: Id; nodeIndex?: number; nodeHandle?: 'anchor'|'in'|'out'; nodeMatrix?: EditorObject['transform']; nodeProjective?: EditorObject['projectiveTransform']; initialGeometry?: import('./core/model').VectorPath; breakHandle?: boolean; warpRow?: number; warpColumn?: number; puppetPinId?: string; initialWarpMesh?: import('./core/model').VectorWarpMesh; initialPuppetPins?: import('./core/model').PuppetWarpPin[] };
function isProjectiveHandle(handle: TransformHandle | ProjectiveHandle | undefined): handle is ProjectiveHandle {
  return typeof handle === 'string' && handle.startsWith('p-');
}
const HANDLE_POINTS: TransformHandle[] = ['nw','n','ne','e','se','s','sw','w'];
function pointFromEvent(event: {clientX:number;clientY:number}, element: HTMLElement, viewport: Viewport, offset: Point = {x:0,y:0}) {
  const rect=element.getBoundingClientRect();
  const point=screenToDocument({x:event.clientX-rect.left,y:event.clientY-rect.top},viewport);
  return {x:point.x-offset.x,y:point.y-offset.y};
}
function makePolylinePath(points:Point[],closed=false):import('./core/model').VectorPath { const nodes=points.map(anchor=>({anchor,inHandle:null,outHandle:null,kind:'corner' as const}));return {nodes,segments:nodes.map((_,i)=>({type:i===0?'move':'line',to:i} as import('./core/model').PathSegment)),closed,fillRule:'nonzero'}; }
function buildPenPreviewD(nodes:import('./core/model').PathNode[],live?:{anchor:Point;handle:Point|null},closed=false):string { if(!nodes.length)return ''; let d=`M ${nodes[0].anchor.x} ${nodes[0].anchor.y}`; for(let i=1;i<nodes.length;i++){const previous=nodes[i-1],current=nodes[i];if(previous.outHandle||current.inHandle){const c1=previous.outHandle??previous.anchor,c2=current.inHandle??current.anchor;d+=` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${current.anchor.x} ${current.anchor.y}`;}else d+=` L ${current.anchor.x} ${current.anchor.y}`;} if(live){const previous=nodes[nodes.length-1];if(previous){const c1=previous.outHandle??previous.anchor,c2=live.handle??live.anchor;if(previous.outHandle||live.handle)d+=` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${live.anchor.x} ${live.anchor.y}`;else d+=` L ${live.anchor.x} ${live.anchor.y}`;}}else if(closed&&nodes.length>1){const last=nodes[nodes.length-1],first=nodes[0],c1=last.outHandle??last.anchor,c2=first.inHandle??first.anchor;if(last.outHandle||first.inHandle)d+=` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${first.anchor.x} ${first.anchor.y}`;else d+=` L ${first.anchor.x} ${first.anchor.y}`;}return d;}
function colorHexChannels(color:string){const match=/^#?([0-9a-f]{6})$/i.exec(color.trim());if(!match)return null;const value=match[1];return [parseInt(value.slice(0,2),16),parseInt(value.slice(2,4),16),parseInt(value.slice(4,6),16)];}
function colorDisplayValues(color:string){const rgb=colorHexChannels(color);if(!rgb)return null;const [r,g,b]=rgb.map(v=>v/255);const k=1-Math.max(r,g,b);const cmyk=k>=0.999?[0,0,0,100]:[Math.round((1-r-k)/(1-k)*100),Math.round((1-g-k)/(1-k)*100),Math.round((1-b-k)/(1-k)*100),Math.round(k*100)];return {hex:'#'+color.replace('#','').toUpperCase(),rgb:rgb.join(', '),cmyk:cmyk.join(', ')};}
function displayDocumentUnit(value:number,unit:'px'|'mm'|'cm'|'pt',dpi:number){const safeDpi=Number.isFinite(dpi)&&dpi>0?dpi:300;const converted=unit==='px'?value:unit==='mm'?value*25.4/safeDpi:unit==='cm'?value*2.54/safeDpi:value*72/safeDpi;return Number(converted.toFixed(2))+' '+unit;}
function formatPropertyColor(label:string,color:string|null|undefined,colorMode:'RGB'|'CMYK'|'Grayscale',gradient?:{startColor:string;endColor:string}|null){if(gradient){const first=colorDisplayValues(gradient.startColor),last=colorDisplayValues(gradient.endColor);if(!first||!last)return label+'渐变：'+gradient.startColor+' → '+gradient.endColor;return colorMode==='CMYK'?label+'渐变 CMYK：('+first.cmyk+') → ('+last.cmyk+')':colorMode==='Grayscale'?label+'渐变灰度：'+Math.round((0.299*Number(first.rgb.split(',')[0])+0.587*Number(first.rgb.split(',')[1])+0.114*Number(first.rgb.split(',')[2]))/2.55)+'% → '+Math.round((0.299*Number(last.rgb.split(',')[0])+0.587*Number(last.rgb.split(',')[1])+0.114*Number(last.rgb.split(',')[2]))/2.55)+'%':label+'渐变 RGB：('+first.rgb+') → ('+last.rgb+')';}if(!color||color==='none')return label+'：无';const values=colorDisplayValues(color);if(!values)return label+'：'+color;return colorMode==='CMYK'?label+' CMYK：('+values.cmyk+')':colorMode==='Grayscale'?label+' 灰度：'+Math.round((0.299*Number(values.rgb.split(',')[0])+0.587*Number(values.rgb.split(',')[1])+0.114*Number(values.rgb.split(',')[2]))/2.55)+'%':label+' RGB：('+values.rgb+')';}
export default function App() {
  const [documentTabs,setDocumentTabs]=useState(()=>{const id=createId('tab');return [{id,nativeSessionId:nativeSessionIdForTab(id),history:createHistory(createDocument()),viewport:defaultViewport(),activeArtboardId:null as Id|null,selection:emptySelection()}];});
  const [activeDocumentTabId,setActiveDocumentTabId]=useState(documentTabs[0].id);
  const activeDocumentTabIdRef=useRef(activeDocumentTabId);
  const [history,dispatchHistory]=useReducer(historyReducer,documentTabs[0].history);
  const nativeSessionManagerRef=useRef(new NativeDocumentV3SessionManager());
  const nativeSessionDocumentIdsRef=useRef(new Map<string,string>());
  const nativeSessionNoLossTabsRef=useRef(new Set<string>());
  const nativeSessionInitializationPromisesRef=useRef(new Map<string,Promise<void>>());
  const [nativeSessionStates,setNativeSessionStates]=useState<Record<string,'initializing'|'ready'|'blocked'|'error'>>({});
  const historyRef=useRef(history);
  const setLocalSelectionRef=useRef<(value:SelectionState|((current:SelectionState)=>SelectionState))=>void>(()=>{});
  const selectionRef=useRef<SelectionState>(emptySelection());
  const nativeCommandQueueRef=useRef<Promise<void>>(Promise.resolve());
  const commitHistoryState=(next:HistoryState)=>{historyRef.current=next;dispatchHistory({type:'restore',state:next});};
  const syncHistoryFromNativeSnapshot=(snapshot:NativeSessionSnapshotV3,operation:'command'|'undo'|'redo')=>{
    const current=historyRef.current;
    const document=nativeDocumentV3ToCanvasProjection(snapshot.document);
    const next:HistoryState=operation==='command'
      ?{...current,document,past:[...current.past,current.document].slice(-current.limit),future:[]}
      :operation==='undo'
        ?{...current,document,past:current.past.slice(0,-1),future:[current.document,...current.future]}
        :{...current,document,past:[...current.past,current.document].slice(-current.limit),future:current.future.slice(1)};
    commitHistoryState(next);
    setLocalSelectionRef.current(current=>{const ids=snapshot.selection;const active= current.activeObjectId&&ids.includes(current.activeObjectId)?current.activeObjectId:ids.at(-1)??null;return {...current,objectIds:ids,activeObjectId:active};});
  };
  const syncNativeSessionToHistory=async(tabId:string,sessionId:string,document:HistoryState['document'])=>{
    const audit=auditYgs2DocumentForV3Migration(document);
    const existing=nativeSessionManagerRef.current.get(sessionId);
    if(!audit.canBecomeCanonical){
      if(existing)await nativeSessionManagerRef.current.closeTab(sessionId);
      setNativeSessionStates(current=>({...current,[tabId]:'blocked'}));
      return;
    }
    const nativeDocument=ygs2ToNativeDocumentV3(document);
    const selectedIds=selectionRef.current.objectIds.filter(id=>nativeDocument.objects.some(object=>object.id===id));
    const controller=existing
      ?(await existing.replace(nativeDocument),existing)
      :await nativeSessionManagerRef.current.openTab(sessionId,nativeDocument);
    if(selectedIds.length)await controller.selectObjects(selectedIds);
    const snapshot=controller.snapshot;
    const projected=nativeDocumentV3ToCanvasProjection(snapshot.document);
    commitHistoryState({...historyRef.current,document:projected});
    setLocalSelectionRef.current(current=>({
      ...current,objectIds:selectedIds,
      activeObjectId:current.activeObjectId&&selectedIds.includes(current.activeObjectId)?current.activeObjectId:selectedIds.at(-1)??null,
    }));
    setNativeSessionStates(current=>({...current,[tabId]:'ready'}));
  };
  const enqueueNativeCommandTask=(task:()=>Promise<void>)=>{
    const queued=nativeCommandQueueRef.current.then(task);
    nativeCommandQueueRef.current=queued.catch(()=>undefined);
    return queued;
  };
  const setHistory=(action:HistoryAction)=>{
    const tab=documentTabs.find(item=>item.id===activeDocumentTabIdRef.current);
    if(!tab){const next=historyReducer(historyRef.current,action);commitHistoryState(next);return;}
    void enqueueNativeCommandTask(async()=>{
      const initialization=nativeSessionInitializationPromisesRef.current.get(tab.id);
      if(initialization)await initialization.catch(()=>undefined);
      const controller=nativeSessionManagerRef.current.get(tab.nativeSessionId);
      if(action.type==='command'&&controller){
        try{
          const commands=toNativeEditCommandsV3(action.command,controller.document);
          if(commands!==null){
            if(!commands.length)return;
            const snapshot=await controller.applyBatch(commands);
            syncHistoryFromNativeSnapshot(snapshot,'command');
            return;
          }
        }catch(error){
          setNativeSessionStates(current=>({...current,[tab.id]:'error'}));
          window.alert(`YGS3 原生命令提交失败：${error instanceof Error?error.message:String(error)}`);
          return;
        }
      }
      if(action.type==='undo'&&controller&&controller.canUndo){
        try{await controller.undo();syncHistoryFromNativeSnapshot(controller.snapshot,'undo');return;}
        catch(error){setNativeSessionStates(current=>({...current,[tab.id]:'error'}));window.alert(`YGS3 撤销失败：${error instanceof Error?error.message:String(error)}`);return;}
      }
      if(action.type==='redo'&&controller&&controller.canRedo){
        try{await controller.redo();syncHistoryFromNativeSnapshot(controller.snapshot,'redo');return;}
        catch(error){setNativeSessionStates(current=>({...current,[tab.id]:'error'}));window.alert(`YGS3 重做失败：${error instanceof Error?error.message:String(error)}`);return;}
      }
      if(controller&&nativeSessionNoLossTabsRef.current.has(tab.id)){
        if(action.type==='undo'||action.type==='redo'){
          window.alert('该 CDR 文档包含必须保留的 YGS3 原生数据；当前没有可执行的 Rust 原生历史记录，已阻止兼容历史覆盖原始对象。');
          return;
        }
        if(action.type==='command'){
          window.alert('该操作尚未接入 Rust YGS3 原生命令。为防止 CDR 中的未知对象或高级属性丢失，本次操作已安全阻止。');
          return;
        }
      }
      const next=historyReducer(historyRef.current,action);
      commitHistoryState(next);
      try{await syncNativeSessionToHistory(tab.id,tab.nativeSessionId,next.document);}
      catch{setNativeSessionStates(current=>({...current,[tab.id]:'error'}));}
    });
  };
  const savedDocumentRef = useRef(history.document);
  const closeRequestInProgressRef = useRef(false);
  const requestApplicationCloseRef = useRef<() => Promise<void>>(async () => {});
  const [viewport, setViewport] = useState(defaultViewport());
  const [activeTool, setActiveTool] = useState('select');
  const [selection, setLocalSelection] = useState<SelectionState>(emptySelection);
  selectionRef.current=selection;
  setLocalSelectionRef.current=setLocalSelection;
  const setSelection=(next:SelectionState)=>{
    const tab=documentTabs.find(item=>item.id===activeDocumentTabIdRef.current);
    if(!tab){setLocalSelection(next);return;}
    void enqueueNativeCommandTask(async()=>{
      const initialization=nativeSessionInitializationPromisesRef.current.get(tab.id);
      if(initialization)await initialization.catch(()=>undefined);
      const controller=nativeSessionManagerRef.current.get(tab.nativeSessionId);
      if(!controller){setLocalSelection(next);return;}
      try{
        const snapshot=await controller.selectObjects(next.objectIds);
        const ids=snapshot.selection;
        const active=next.activeObjectId&&ids.includes(next.activeObjectId)?next.activeObjectId:ids.at(-1)??null;
        setLocalSelection({...next,objectIds:ids,activeObjectId:active});
      }catch{
        setNativeSessionStates(current=>({...current,[tab.id]:'error'}));
        setLocalSelection(next);
      }
    });
  };
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [activeArtboardId, setActiveArtboardId] = useState<Id | null>(null);
  const [showAiWorkspace, setShowAiWorkspace] = useState(false);
  const [aiDeploymentMode, setAiDeploymentMode] = useState<'local'|'cloud'|null>(null);
  const [showPrintWorkspace, setShowPrintWorkspace] = useState(false);
  const [showSecondaryPrintWorkspace, setShowSecondaryPrintWorkspace] = useState(false);
  const [showPackagingAuditWorkspace, setShowPackagingAuditWorkspace] = useState(false);
  useEffect(() => {
    const syncWorkspaceTray = () => {
      const workspaces = [
        ...(showPackagingAuditWorkspace ? ["packaging-audit"] : []),
        ...(showAiWorkspace ? [aiDeploymentMode === "cloud" ? "ai-workspace-cloud" : "ai-workspace"] : []),
      ];
      void invoke<boolean>("update_workspace_tray", { workspaces }).catch(() => {
        // Native tray is available in the installed desktop app, not browser previews.
      });
    };
    syncWorkspaceTray();
    const timer = window.setInterval(syncWorkspaceTray, 3000);
    return () => {
      window.clearInterval(timer);
      void invoke<boolean>("update_workspace_tray", { workspaces: [] }).catch(() => {});
    };
  }, [showPackagingAuditWorkspace, showAiWorkspace, aiDeploymentMode]);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showPackagingDialog, setShowPackagingDialog] = useState(false);
  const [rasterDialog,setRasterDialog]=useState<{mode:RasterAdjustmentSettings['kind'];sourceUrl:string;width:number;height:number;selectionMask?:Uint8Array}|null>(null);
  const [documentImageSizeOpen,setDocumentImageSizeOpen]=useState(false);
  const [pixelSelection,setPixelSelection]=useState<PixelSelection|null>(null);
  const [pixelSelectionFeatherRadius,setPixelSelectionFeatherRadius]=useState(0);
  const [packagingType, setPackagingType] = useState<BagType>('常规编织袋');
  const [packagingTemplateId, setPackagingTemplateId] = useState('woven-20kg-45x75-m8');
  const [packagingBleed, setPackagingBleed] = useState(3);
  const [showRulers, setShowRulers] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showPixelGrid, setShowPixelGrid] = useState(false);
  const [showArtboardNames, setShowArtboardNames] = useState(true);
  const [guidesLocked, setGuidesLocked] = useState(false);
  const [selectedGuideId, setSelectedGuideId] = useState<Id | null>(null);
  const [snapGuides, setSnapGuides] = useState(true);
  const [newGuideOpen,setNewGuideOpen]=useState(false);
  const [guideOrientation,setGuideOrientation]=useState<'horizontal'|'vertical'>('vertical');
  const [guidePosition,setGuidePosition]=useState('0');
  const [guideUnit,setGuideUnit]=useState<'px'|'mm'|'cm'|'in'|'pt'|'%'>('px');
  const [guideScope,setGuideScope]=useState<'artboard'|'canvas'>('artboard');
  const [guideColor,setGuideColor]=useState('#00A8FF');
  const [fillEditorOpen,setFillEditorOpen]=useState(false);
  const [fillEditorPosition,setFillEditorPosition]=useState<{left:number;top:number}|null>(null);
  const fillEditorDragRef=useRef<{pointerId:number;startX:number;startY:number;left:number;top:number}|null>(null);
  const [appearanceSource,setAppearanceSource]=useState<Partial<Pick<import('./core/model').VectorObject,'fill'|'stroke'|'strokeWidth'|'opacity'|'gradient'|'strokeGradient'|'filter'|'compositeMode'|'spotInkId'>>|null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  const [findIncludeNames, setFindIncludeNames] = useState(true);
  const [findIncludeText, setFindIncludeText] = useState(true);
  const [findMatches, setFindMatches] = useState<ReturnType<typeof findInDocument>>([]);
  const [findIndex, setFindIndex] = useState(-1);
  const [shortcutBindings, setShortcutBindings] = useState<ShortcutBinding[]>(()=>{try{const saved=window.localStorage.getItem('yutugs-shortcut-bindings-v1');if(saved){const parsed=JSON.parse(saved) as ShortcutBinding[];if(Array.isArray(parsed)&&parsed.every(item=>item&&typeof item.action==='string'&&typeof item.keys==='string'&&typeof item.label==='string'))return parsed;}}catch{/* Ignore invalid or unavailable local settings. */}return DEFAULT_SHORTCUTS;});
  const [shortcutSettingsOpen, setShortcutSettingsOpen] = useState(false);
  useEffect(()=>{try{window.localStorage.setItem('yutugs-shortcut-bindings-v1',JSON.stringify(shortcutBindings));}catch{/* Browser storage may be disabled; shortcuts remain active for this session. */}},[shortcutBindings]);
  const [preferencesOpen,setPreferencesOpen]=useState(false);
  const [polygonPoints,setPolygonPoints]=useState<Point[]>([]);
  const [shapeDialog,setShapeDialog]=useState<'polygon'|'star'|null>(null);
  const [pendingShape,setPendingShape]=useState<'polygon'|'star'|null>(null);
  const [polygonSides,setPolygonSides]=useState(6);
  const [polygonRadius,setPolygonRadius]=useState(17.639);
  const [starPoints,setStarPoints]=useState(5);
  const [starOuterRadius,setStarOuterRadius]=useState(17.639);
  const [starInnerRadius,setStarInnerRadius]=useState(6.737);
  const [shapeFlyoutOpen,setShapeFlyoutOpen]=useState(false);
  const [commonShapeFlyoutOpen,setCommonShapeFlyoutOpen]=useState(false);
  const [strokePanelOpen,setStrokePanelOpen]=useState(false);
  const [strokePanelPosition,setStrokePanelPosition]=useState({top:0,left:0});
  const strokePanelTriggerRef=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(!strokePanelOpen)return;const updatePosition=()=>{const rect=strokePanelTriggerRef.current?.getBoundingClientRect();if(!rect)return;const panelHeight=Math.min(window.innerHeight*0.72,620);setStrokePanelPosition({top:Math.min(rect.bottom+6,Math.max(8,window.innerHeight-panelHeight-8)),left:Math.max(8,Math.min(rect.left,Math.max(8,window.innerWidth-286)))});};updatePosition();window.addEventListener('resize',updatePosition);window.addEventListener('scroll',updatePosition,true);return()=>{window.removeEventListener('resize',updatePosition);window.removeEventListener('scroll',updatePosition,true);};},[strokePanelOpen]);
  const [shortcutCaptureAction, setShortcutCaptureAction] = useState<string | null>(null);
  const menuShortcutActionsRef=useRef<Record<string,{label:string;run:()=>void;disabled?:boolean}>>({});
  const [showGoldenGuides, setShowGoldenGuides] = useState(false);
  const [showNewDocDialog,setShowNewDocDialog]=useState(false);
  const [clipboardObjects,setClipboardObjects]=useState<EditorObject[]>([]);
  const [newDocMode,setNewDocMode]=useState<'photo'|'illustration'>('photo');
  const [newDocCategory,setNewDocCategory]=useState<'Photo'|'Print'|'Art & Illustration'|'Web'|'Mobile'|'Film & Video'>('Photo');
  const [newDocOrientation,setNewDocOrientation]=useState<'landscape'|'portrait'>('landscape');
  const [newDocBitDepth,setNewDocBitDepth]=useState<8|16|32>(8);
  const [newDocProfile,setNewDocProfile]=useState('sRGB IEC61966-2.1');
  const [newDocPixelAspect,setNewDocPixelAspect]=useState<'square'|'1.33'|'0.9'|'custom'>('square');
  const [newDocPixelAspectCustom,setNewDocPixelAspectCustom]=useState(1);
  const [newDocBleed,setNewDocBleed]=useState({top:3,right:3,bottom:3,left:3});
  const [newDocRasterPpi,setNewDocRasterPpi]=useState<72|150|300>(300);
  const [newDocPreviewMode,setNewDocPreviewMode]=useState<'default'|'pixel'|'overprint'>('default');
  const [newDocArtboardColumns,setNewDocArtboardColumns]=useState(2);
  const [newDocArtboardSpacing,setNewDocArtboardSpacing]=useState(40);
  const [newDocPixelGrid,setNewDocPixelGrid]=useState(false);
  const [newDocName,setNewDocName]=useState('未命名设计');
  const [newDocWidth,setNewDocWidth]=useState(1920);
  const [newDocHeight,setNewDocHeight]=useState(1080);
  const [newDocUnits,setNewDocUnits]=useState<'px'|'mm'|'cm'|'in'>('px');
  const [newDocDpi,setNewDocDpi]=useState(300);
  const [newDocColor,setNewDocColor]=useState<'RGB'|'CMYK'|'Grayscale'>('RGB');
  const [newDocArtboards,setNewDocArtboards]=useState(1);
  const [newDocBackground,setNewDocBackground]=useState<'white'|'transparent'|'black'|'custom'>('white');
  const [newDocCustomBackground,setNewDocCustomBackground]=useState('#ffffff');
  const [activeColor,setActiveColor]=useState('#8d6bea');
  const [activeStrokeColor,setActiveStrokeColor]=useState('#000000');
  const [activeColorTarget,setActiveColorTarget]=useState<'fill'|'stroke'>('fill');
  const [artboardDragPreview,setArtboardDragPreview]=useState<{id:Id;x:number;y:number}|null>(null);
  const [brushSize,setBrushSize]=useState(12);
  const [penPoints,setPenPoints]=useState<Point[]>([]);
  const lastPenClickRef=useRef<{time:number;point:Point}|null>(null);
  const [penNodes,setPenNodes]=useState<import('./core/model').PathNode[]>([]);
  const [penPathSelection,setPenPathSelection]=useState<{path:import('./core/model').VectorPath;artboardId:Id;inverted:boolean;active:boolean}|null>(null);
  const [penHandlePreview,setPenHandlePreview]=useState<Point|null>(null);
  const [penFlyoutOpen,setPenFlyoutOpen]=useState(false);
  const [penContextMenu,setPenContextMenu]=useState<{x:number;y:number;family:'photoshop'|'illustrator'}|null>(null);
  const [objectContextMenu,setObjectContextMenu]=useState<{x:number;y:number;ids:Id[]}|null>(null);
  const [selectionFlyoutOpen,setSelectionFlyoutOpen]=useState(false);
  const [contextTransformEditor,setContextTransformEditor]=useState<{kind:'scale'|'rotate'|'skew';value:string}|null>(null);
  const [contentAwareEditor,setContentAwareEditor]=useState<{objectId:Id;width:string;height:string}|null>(null);
  const [contentAwareBusy,setContentAwareBusy]=useState(false);
  const [puppetAddMode,setPuppetAddMode]=useState(false);
  const [curve3Points,setCurve3Points]=useState<Point[]>([]);
  const [curve3PreviewPoint,setCurve3PreviewPoint]=useState<Point|null>(null);
  const [nodePreview,setNodePreview]=useState<{id:Id;geometry:import('./core/model').VectorPath}|null>(null);
  const [warpPreview,setWarpPreview]=useState<{id:Id;mesh?:import('./core/model').VectorWarpMesh;pins?:import('./core/model').PuppetWarpPin[]}|null>(null);
  const [fontFamily]=useState('Arial');
  const [installedFonts,setInstalledFonts]=useState<string[]>(['Arial','Microsoft YaHei','SimHei','SimSun','Times New Roman','Georgia','Verdana']);
  const [,setFontLoadState]=useState('正在读取系统字体…');
  const [,setFontRefreshing]=useState(false);
  const [nativeEngineLabel,setNativeEngineLabel]=useState('Rust 原生核心连接中');
  const [fontSize]=useState(48);
  const [fontWeight]=useState('400');
  const [fontStyle]=useState('normal');
  const [textEditor,setTextEditor]=useState<{id:Id;value:string;screenX:number;screenY:number;fontSize:number;fontFamily:string;fontWeight:string;fontStyle:string;color:string}|null>(null);
  const textEditorCommitted=useRef(false);
  const textEditorRef=useRef<HTMLTextAreaElement>(null);
  const infiniteCanvas = false;
  const infiniteCanvasOffset=500000;
  const infiniteCanvasExtent=1000000;
  const openInputRef = useRef<HTMLInputElement>(null);
  const svgInputRef = useRef<HTMLInputElement>(null);
  const anyFileInputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<DragState|null>(null);
  const [cropSelection,setCropSelection]=useState<{x:number;y:number;width:number;height:number}|null>(null);
  const [rightPanelMode,setRightPanelMode]=useState<'properties'|'transform'|'guides'|'layers'|'pathfinder'|'align'>('transform');
  const [alignSpacingPx,setAlignSpacingPx]=useState<number|null>(null);
  const [rightPanelExpanded,setRightPanelExpanded]=useState(false);
  const [helpOpen,setHelpOpen]=useState(false);
  const [dockDrag,setDockDrag]=useState<{side:'left'|'right';pointerId:number;startX:number;startY:number;offsetX:number;offsetY:number}|null>(null);
  const [leftDockOffset,setLeftDockOffset]=useState(0);
  const [rightDockOffset,setRightDockOffset]=useState(0);
  const [leftDockX,setLeftDockX]=useState(0);
  const [rightDockX,setRightDockX]=useState(0);
  const [openSubmenu,setOpenSubmenu]=useState<string|null>(null);
  const [activeLayerId,setActiveLayerId]=useState<Id|null>(null);
  const [layerSearch,setLayerSearch]=useState('');
  const [previewTransforms,setPreviewTransforms]=useState<Record<string,EditorObject['transform']>>({});
  const [previewProjectives,setPreviewProjectives]=useState<Record<string,NonNullable<EditorObject['projectiveTransform']>>>({});
  const [transformMode,setTransformMode]=useState<'free'|'perspective'|'distort'>('free');
  const stageRef=useRef<HTMLDivElement>(null);
  const dragRef=useRef<DragState|null>(null);
  const pendingMirrorRef=useRef<DragState|null>(null);
  const lastMoveRef=useRef<{ids:Id[];moved:boolean;start:Point;current:Point;bounds:DragState['bounds'];initialProjectives?:Record<string,NonNullable<EditorObject['projectiveTransform']>>}|null>(null);
  const outlineCopyDragRef=useRef<{pointerId:number;sourceId:Id}|null>(null);
  const spacePressed=useRef(false);
  const doc = history.document;
  // Rust YGS3 is authoritative for the native command families already bridged.
  // The YGS2 projection remains a compatibility renderer for commands not yet migrated.
  useEffect(() => {
    let cancelled = false;
    const nativeDocument = ygs2ToNativeDocumentV3(doc);
    const migrationAudit = auditYgs2DocumentForV3Migration(doc);
    void invoke<void>('validate_native_document_v3', { document: nativeDocument })
      .then(() => {
        if (cancelled) return;
        setNativeEngineLabel(
          migrationAudit.canBecomeCanonical
            ? 'YGS3 结构校验通过 · 原生编辑命令由 Rust 会话执行'
            : `YGS3 结构校验通过 · ${migrationAudit.blockers.length} 项兼容数据待迁移 · 暂不启用原生会话`,
        );
      })
      .catch(error => {
        if (!cancelled) setNativeEngineLabel(`YGS3 结构校验异常：${error instanceof Error ? error.message : String(error)}`);
      });
    return () => { cancelled = true; };
  }, [doc]);
  // Each document tab owns one Rust YGS3 session. A document replacement
  // updates that same session; unsupported data closes it rather than keeping
  // a stale or lossy snapshot attached to the tab.
  useEffect(()=>{
    for(const tab of documentTabs){
      const documentId=tab.history.document.id;
      if(nativeSessionDocumentIdsRef.current.get(tab.id)===documentId)continue;
      nativeSessionDocumentIdsRef.current.set(tab.id,documentId);
      const previousTask=nativeSessionInitializationPromisesRef.current.get(tab.id)??Promise.resolve();
      const task=previousTask.then(async()=>{
        const migrationAudit=auditYgs2DocumentForV3Migration(tab.history.document);
        const existing=nativeSessionManagerRef.current.get(tab.nativeSessionId);
        if(!migrationAudit.canBecomeCanonical){
          if(existing)await nativeSessionManagerRef.current.closeTab(tab.nativeSessionId);
          setNativeSessionStates(current=>({...current,[tab.id]:'blocked'}));
          return;
        }
        const nativeDocument=ygs2ToNativeDocumentV3(tab.history.document);
        setNativeSessionStates(current=>({...current,[tab.id]:'initializing'}));
        const controller=existing
          ?(await existing.replace(nativeDocument),existing)
          :await nativeSessionManagerRef.current.openTab(tab.nativeSessionId,nativeDocument);
        if(activeDocumentTabIdRef.current===tab.id){
          const projected=nativeDocumentV3ToCanvasProjection(controller.snapshot.document);
          commitHistoryState({...historyRef.current,document:projected});
        }
        setNativeSessionStates(current=>({...current,[tab.id]:'ready'}));
      }).catch(()=>setNativeSessionStates(current=>({...current,[tab.id]:'error'})));
      nativeSessionInitializationPromisesRef.current.set(tab.id,task);
    }
  },[documentTabs]);
  useEffect(()=>{setDocumentTabs(current=>current.map(tab=>tab.id===activeDocumentTabIdRef.current?{...tab,history:historyRef.current,viewport,activeArtboardId,selection}:tab));},[activeDocumentTabId,history,viewport,activeArtboardId,selection]);
  useEffect(()=>{setPenPathSelection(null);},[activeDocumentTabId]);
  useEffect(()=>{if(activeTool!=='node')setPuppetAddMode(false);},[activeTool]);
  const switchDocumentTab=(id:string)=>{
    if(id===activeDocumentTabIdRef.current)return;
    const target=documentTabs.find(tab=>tab.id===id);
    if(!target)return;
    void enqueueNativeCommandTask(async()=>{
      const previousId=activeDocumentTabIdRef.current;
      setDocumentTabs(current=>current.map(tab=>tab.id===previousId?{...tab,history:historyRef.current,viewport,activeArtboardId,selection}:tab));
      activeDocumentTabIdRef.current=id;
      setActiveDocumentTabId(id);
      commitHistoryState(target.history);
      setViewport(target.viewport);
      setActiveArtboardId(target.activeArtboardId);
      setLocalSelection(target.selection);
      setPenPoints([]);setPenNodes([]);setTextEditor(null);setDrag(null);setPixelSelection(null);setPixelSelectionFeatherRadius(0);
    });
  };
  const addDocumentTab=(document:ReturnType<typeof createDocument>)=>{
    void enqueueNativeCommandTask(async()=>{
      const previousId=activeDocumentTabIdRef.current;
      const id=createId('tab');
      const nextTab={id,nativeSessionId:nativeSessionIdForTab(id),history:createHistory(document),viewport:defaultViewport(),activeArtboardId:document.artboards[0]?.id??null,selection:emptySelection()};
      setDocumentTabs(current=>[...current.map(tab=>tab.id===previousId?{...tab,history:historyRef.current,viewport,activeArtboardId,selection}:tab),nextTab]);
      activeDocumentTabIdRef.current=nextTab.id;
      setActiveDocumentTabId(nextTab.id);
      commitHistoryState(nextTab.history);
      setViewport(nextTab.viewport);setActiveArtboardId(nextTab.activeArtboardId);setLocalSelection(emptySelection());
      setPenPoints([]);setPenNodes([]);setTextEditor(null);setDrag(null);setPixelSelection(null);setPixelSelectionFeatherRadius(0);
    });
  };
  const openImportedCdrAsNativeTab=async(file:File,bytes:number[])=>{
    await enqueueNativeCommandTask(async()=>{
      const previousId=activeDocumentTabIdRef.current;
      const id=createId('tab');
      const sessionId=nativeSessionIdForTab(id);
      const imported=await invoke<{session:NativeSessionSnapshotV3;report:{pages:number;layers:number;editableObjects:number;preservedUnknownObjects:number;warnings:string[]}}>(
        'import_cdr_to_native_document_v3_session',
        {sessionId,bytes,fileName:file.name},
      );
      if(imported.session.sessionId!==sessionId)throw new Error('CDR 导入返回的 YGS3 会话 ID 与当前文档标签不一致');
      const projected=nativeDocumentV3ToCanvasProjection(imported.session.document);
      const nextHistory=createHistory(projected);
      nativeSessionManagerRef.current.adoptTab(sessionId,imported.session);
      nativeSessionDocumentIdsRef.current.set(id,imported.session.document.id);
      nativeSessionNoLossTabsRef.current.add(id);
      const nextTab={id,nativeSessionId:sessionId,history:nextHistory,viewport:defaultViewport(),activeArtboardId:projected.artboards[0]?.id??null,selection:emptySelection()};
      setDocumentTabs(current=>[...current.map(tab=>tab.id===previousId?{...tab,history:historyRef.current,viewport,activeArtboardId,selection}:tab),nextTab]);
      activeDocumentTabIdRef.current=id;
      setActiveDocumentTabId(id);
      commitHistoryState(nextHistory);
      setViewport(nextTab.viewport);
      setActiveArtboardId(nextTab.activeArtboardId);
      setLocalSelection(emptySelection());
      setNativeSessionStates(current=>({...current,[id]:'ready'}));
      setPenPoints([]);setPenNodes([]);setTextEditor(null);setDrag(null);setPixelSelection(null);setPixelSelectionFeatherRadius(0);
      const report=imported.report;
      const details=[
        `页面：${report.pages}；图层：${report.layers}`,
        `可编辑对象：${report.editableObjects}；保留的暂不支持对象：${report.preservedUnknownObjects}`,
        ...report.warnings,
      ];
      if(report.warnings.length||report.preservedUnknownObjects>0){
        window.alert(`CDR 已导入 YGS3 文档并载入画布：${file.name}\\n\\n${details.join('\\n')}\\n\\n暂不支持直接显示的对象仍保存在 Rust YGS3 原生文档中，不会因画布兼容投影而被删除。`);
      }
    });
  };
  const closeDocumentTab=async(id:string)=>{
    const target=documentTabs.find(tab=>tab.id===id);
    if(!target)return;
    await nativeCommandQueueRef.current;
    const pendingInitialization=nativeSessionInitializationPromisesRef.current.get(id);
    if(pendingInitialization)await pendingInitialization.catch(()=>undefined);
    const controller=nativeSessionManagerRef.current.get(target.nativeSessionId);
    const nativeSnapshot=controller?await controller.refresh():null;
    const isActive=id===activeDocumentTabIdRef.current;
    const dirty=nativeSnapshot
      ?nativeSnapshot.isDirty
      :(isActive?historyRef.current.past.length>0:target.history.past.length>0);
    if(dirty&&!window.confirm('该文档可能包含未保存的修改，确定关闭吗？'))return;
    void enqueueNativeCommandTask(async()=>{
      const currentActive=activeDocumentTabIdRef.current;
      const latestTabs=documentTabs.map(tab=>tab.id===currentActive?{...tab,history:historyRef.current,viewport,activeArtboardId,selection}:tab);
      const targetIndex=latestTabs.findIndex(tab=>tab.id===id);
      await nativeSessionManagerRef.current.closeTab(target.nativeSessionId).catch(()=>false);
      nativeSessionDocumentIdsRef.current.delete(id);
      nativeSessionNoLossTabsRef.current.delete(id);
      nativeSessionInitializationPromisesRef.current.delete(id);
      setNativeSessionStates(current=>{const next={...current};delete next[id];return next;});
      const remaining=latestTabs.filter(tab=>tab.id!==id);
      if(!remaining.length){
        const blank=createHistory(createDocument());
        const onlyId=createId('tab');
        const only={id:onlyId,nativeSessionId:nativeSessionIdForTab(onlyId),history:blank,viewport:defaultViewport(),activeArtboardId:null,selection:emptySelection()};
        setDocumentTabs([only]);
        activeDocumentTabIdRef.current=only.id;setActiveDocumentTabId(only.id);commitHistoryState(blank);
        setViewport(defaultViewport());setActiveArtboardId(null);setLocalSelection(emptySelection());
        return;
      }
      setDocumentTabs(remaining);
      if(id===currentActive){
        const next=remaining[Math.max(0,targetIndex-1)];
        activeDocumentTabIdRef.current=next.id;setActiveDocumentTabId(next.id);commitHistoryState(next.history);
        setViewport(next.viewport);setActiveArtboardId(next.activeArtboardId);setLocalSelection(next.selection);
      }
    });
  };
  const workspaceModalOpen = showSecondaryPrintWorkspace || showPackagingAuditWorkspace || showPrintWorkspace || showAiWorkspace;
  const artboard = doc.artboards.find(item => item.id === activeArtboardId) ?? doc.artboards[0];
  const listedGuides = useMemo(() => (doc.guides ?? []).filter(guide => guide.scope === 'canvas' || !guide.artboardId || guide.artboardId === artboard.id), [doc.guides, artboard.id]);
  const visibleGuides = useMemo(() => listedGuides.map(guide => guide.scope === 'canvas' ? { ...guide, position: guide.position - (guide.axis === 'x' ? artboard.x : artboard.y) } : guide), [listedGuides, artboard.x, artboard.y]);
  const artboardGuides = useMemo(() => listedGuides.filter(guide => guide.scope !== 'canvas'), [listedGuides]);
  useEffect(() => { setGuidesLocked(Boolean(doc.guides?.length && doc.guides.every(guide => guide.locked))); }, [doc.guides]);
  const stagePoint=(event:{clientX:number;clientY:number},element:HTMLElement)=>pointFromEvent(event,element,viewport,{x:artboard.x,y:artboard.y});
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void getCurrentWindow().onDragDropEvent(async event => {
      if (event.payload.type !== 'drop') return;
      for (const path of event.payload.paths) {
        try {
          const dropped = await invoke<{ name: string; bytes: number[] }>('read_dropped_file', { path });
          const extension = dropped.name.split('.').pop()?.toLowerCase() ?? '';
          const mime = extension === 'svg' ? 'image/svg+xml' : extension === 'png' ? 'image/png' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'pdf' ? 'application/pdf' : 'application/octet-stream';
          await importAnyFile(new File([new Uint8Array(dropped.bytes)], dropped.name, { type: mime }));
        } catch (error) {
          window.alert(`无法读取拖入文件：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }).then(stop => { unlisten = stop; }).catch(() => undefined);
    return () => unlisten?.();
  }, []);
  // Explicitly focus the in-canvas editor after it has mounted. Relying on
  // autoFocus alone is unreliable when the canvas stage handles pointer input.
  useEffect(()=>{
    if(!textEditor)return;
    const editor=textEditorRef.current;
    if(!editor)return;
    editor.focus({preventScroll:true});
    editor.select();
  },[textEditor?.id]);
  const artboardLayers = useMemo(()=>artboard.layerIds.map(id=>doc.layers.find(layer=>layer.id===id)).filter((layer):layer is NonNullable<typeof layer>=>Boolean(layer)),[doc.layers,artboard.layerIds]);
  const activeLayer = artboardLayers.find(layer=>layer.id===activeLayerId) ?? artboardLayers.at(-1) ?? null;
  const getTargetLayer=()=>getEditableLayerTarget(doc.layers,artboard.layerIds,activeLayerId);
  const visibleLayerRows = artboardLayers.filter(layer=>layer.name.toLowerCase().includes(layerSearch.toLowerCase()));
  const objects = useMemo(()=>Object.values(doc.objects).filter(object=>artboard.layerIds.includes(object.layerId)).map(object=>{const state=getLayerAncestryState(doc.layers,object.layerId);return {...object,visible:object.visible&&state.valid&&state.visible,locked:object.locked||!state.valid||state.locked};}),[doc.objects,doc.layers,artboard.layerIds]);
  const selectedObjects=useMemo(()=>selection.objectIds.map(id=>doc.objects[id]).filter((item):item is EditorObject=>Boolean(item)),[selection.objectIds,doc.objects]);
  useEffect(()=>{const selected=selection.activeObjectId?doc.objects[selection.activeObjectId]:null;if(selected)setActiveLayerId(selected.layerId);},[selection.activeObjectId,doc.objects]);
  const selectionBounds=useMemo(()=>getSelectionBounds(objects,selection.objectIds),[objects,selection.objectIds]);
  const applyWarpGridOperation=(operation:'horizontal'|'vertical'|'cross'|'remove')=>{
    const patches: Array<{id:Id;patch:Partial<EditorObject>}>=[]; 
    for(const object of selectedObjects){
      if(object.kind==='image'||object.kind==='text')continue;
      const bounds=getLocalBounds(object);if(!bounds)continue;
      let mesh=object.warpMesh??createWarpMesh({x:bounds.minX,y:bounds.minY,width:Math.max(1,bounds.width),height:Math.max(1,bounds.height)});
      try{
        if(operation==='remove'&&!object.warpMesh)continue;
        if(operation==='horizontal')mesh=splitWarpMesh(mesh,'horizontal');
        else if(operation==='vertical')mesh=splitWarpMesh(mesh,'vertical');
        else if(operation==='cross'){mesh=splitWarpMesh(mesh,'horizontal');mesh=splitWarpMesh(mesh,'vertical');}
        else {
          if(mesh.rows>2)mesh=removeWarpMeshSplit(mesh,'horizontal',Math.floor(mesh.rows/2));
          if(mesh.columns>2)mesh=removeWarpMeshSplit(mesh,'vertical',Math.floor(mesh.columns/2));
        }
        patches.push({id:object.id,patch:{warpMesh:mesh}});
      }catch(error){console.warn('网格变形操作未应用：',error);}
    }
    if(patches.length){setHistory({type:'command',command:{type:'object.update.batch',patches}});setObjectContextMenu(null);}
  };
  const convertSelectedWarpAnchors=()=>{
    const patches:Array<{id:Id;patch:Partial<EditorObject>}>=[]; 
    for(const object of selectedObjects){
      if(object.kind!=='path')continue;
      let geometry=object.geometry as import('./core/model').VectorPath;
      geometry.nodes.forEach((node,index)=>{const next=node.kind==='corner'?'smooth':node.kind==='smooth'?'symmetric':'corner';geometry=convertWarpPathAnchor(geometry,index,next);});
      patches.push({id:object.id,patch:{geometry}});
    }
    if(patches.length){setHistory({type:'command',command:{type:'object.update.batch',patches}});setObjectContextMenu(null);}
  };
  const openContentAwareEditor=()=>{
    const target=selectedObjects.find((item):item is import('./core/model').RasterObject=>item.kind==='image');
    if(!target){window.alert('内容识别缩放目前针对位图对象，请先选择一个位图对象。');return;}
    const asset=doc.assets[target.assetId];if(!asset?.dataUrl){window.alert('所选位图缺少可读取的像素数据。');return;}
    setContentAwareEditor({objectId:target.id,width:String(asset.width),height:String(asset.height)});setObjectContextMenu(null);
  };
  const applyContentAwareResize=async()=>{
    if(!contentAwareEditor||contentAwareBusy)return;
    const target=doc.objects[contentAwareEditor.objectId];
    if(!target||target.kind!=='image')return;
    const source=doc.assets[target.assetId],width=Number(contentAwareEditor.width),height=Number(contentAwareEditor.height);
    if(!source?.dataUrl||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1){window.alert('请输入有效的目标像素宽度和高度。');return;}
    setContentAwareBusy(true);
    try{
      const image=new Image();image.src=source.dataUrl;await image.decode();
      const inputCanvas=document.createElement('canvas');inputCanvas.width=source.width;inputCanvas.height=source.height;
      const inputContext=inputCanvas.getContext('2d',{willReadFrequently:true});if(!inputContext)throw new Error('无法读取位图像素');
      inputContext.drawImage(image,0,0,source.width,source.height);
      const pixels=inputContext.getImageData(0,0,source.width,source.height);
      const resized=resizeContentAwareRgba({width:source.width,height:source.height,data:pixels.data},width,height);
      const outputCanvas=document.createElement('canvas');outputCanvas.width=width;outputCanvas.height=height;
      const outputContext=outputCanvas.getContext('2d');if(!outputContext)throw new Error('无法创建输出画布');
      const output=outputContext.createImageData(width,height);output.data.set(resized.data);outputContext.putImageData(output,0,0);
      const blob:Blob=await new Promise((resolve,reject)=>outputCanvas.toBlob(value=>value?resolve(value):reject(new Error('PNG 编码失败')),'image/png'));
      const reader=new FileReader();const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error??new Error('无法读取处理后的位图'));reader.readAsDataURL(blob);});
      const assetId=createId('content-aware'),asset:RasterAsset={id:assetId,mimeType:'image/png',byteLength:blob.size,contentHash:'',storageKey:`embedded:${assetId}`,width,height,dataUrl};
      setHistory({type:'command',command:{type:'raster.assets.replace',replacements:[{objectId:target.id,asset}]}});
      setContentAwareEditor(null);
    }catch(error){window.alert('内容识别缩放失败：'+(error instanceof Error?error.message:String(error)));}
    finally{setContentAwareBusy(false);}
  };
  const startPuppetWarp=()=>{setPuppetAddMode(true);
    const patches:Array<{id:Id;patch:Partial<EditorObject>}>=[]; 
    for(const object of selectedObjects){
      if(object.kind==='image'||object.kind==='text')continue;
      const bounds=getLocalBounds(object);if(!bounds)continue;
      const center={x:(bounds.minX+bounds.maxX)/2,y:(bounds.minY+bounds.maxY)/2};
      const radius=Math.max(12,Math.hypot(bounds.width,bounds.height)*0.55);
      const pins=addPuppetPin(object.puppetPins??[],{id:createId('puppet-pin'),source:center,target:center,radius});
      patches.push({id:object.id,patch:{puppetPins:pins}});
    }
    if(patches.length){setHistory({type:'command',command:{type:'object.update.batch',patches}});setObjectContextMenu(null);}
  };
  const selectedRotation=selectedObjects.length===1?(()=>{const object=selectedObjects[0],combined=multiplyProjective(object.projectiveTransform??identityProjective(),affineToProjective(object.transform));return Math.atan2(combined[3],combined[0])*180/Math.PI;})():0;
  const zoomLabel = useMemo(() => `${Math.round(viewport.zoom * 100)}%`, [viewport.zoom]);
  const getActiveNativeController = async () => {
    const tab = documentTabs.find(item => item.id === activeDocumentTabIdRef.current);
    if (!tab) return undefined;
    const initialization = nativeSessionInitializationPromisesRef.current.get(tab.id);
    if (initialization) await initialization;
    return nativeSessionManagerRef.current.get(tab.nativeSessionId);
  };
  const downloadBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const saveDocument = async () => {
    const controller = await getActiveNativeController();
    if (controller) {
      const snapshot = await controller.refresh();
      downloadBlob(await encodeNativeYgs3(snapshot.document), `${snapshot.document.name || '未命名设计'}.ygs3`);
      return;
    }
    const tab = documentTabs.find(item => item.id === activeDocumentTabIdRef.current);
    if (tab && nativeSessionNoLossTabsRef.current.has(tab.id)) throw new Error('当前 YGS3 文档会话不可用，已阻止降级保存。');
    downloadBlob(await encodeYgs(doc), `${doc.name || '未命名设计'}.ygs`);
  };
  const saveDocumentAs = async () => {
    const controller = await getActiveNativeController();
    const tab = documentTabs.find(item => item.id === activeDocumentTabIdRef.current);
    if (!controller && tab && nativeSessionNoLossTabsRef.current.has(tab.id)) {
      throw new Error('当前 YGS3 文档会话不可用，已阻止降级另存为。');
    }
    const extension = controller ? 'ygs3' : 'ygs';
    const suggested = `${doc.name || '未命名设计'}.${extension}`;
    const name = window.prompt(controller ? '另存为 YGS3 原生文档（文件名）' : '另存为 YGS 文档（文件名）', suggested);
    if (!name?.trim()) return;
    const cleanName = name.trim().replace(/\.(?:ygs3|ygs)$/i, '');
    const blob = controller
      ? await encodeNativeYgs3((await controller.refresh()).document)
      : await encodeYgs({ ...doc, name: cleanName });
    downloadBlob(blob, `${cleanName}.${extension}`);
  };
  const saveDocumentToSelectedPath = async (): Promise<'saved' | 'cancelled' | 'failed'> => {
    try {
      const tab = documentTabs.find(item => item.id === activeDocumentTabIdRef.current);
      const controller = await getActiveNativeController();
      if (!controller && tab && nativeSessionNoLossTabsRef.current.has(tab.id)) {
        throw new Error('当前 YGS3 文档会话不可用，已阻止使用旧版投影保存。');
      }
      const blob = controller
        ? await encodeNativeYgs3((await controller.refresh()).document)
        : await encodeYgs(doc);
      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      const fileName = controller
        ? `${controller.snapshot.document.name || '未命名设计'}.ygs3`
        : `${doc.name || '未命名设计'}.ygs`;
      const savedPath = await invoke<string | null>('save_document_file', { fileName, bytes });
      if (savedPath) {
        if (controller) await controller.markSaved();
        savedDocumentRef.current = doc;
        return 'saved';
      }
      return 'cancelled';
    } catch (error) {
      window.alert(`保存文件失败，应用未退出。请检查保存位置和磁盘空间后重试。\n${error instanceof Error ? error.message : String(error)}`);
      return 'failed';
    }
  };
  const requestApplicationClose = async () => {
    // Prevent double clicks from opening multiple native Save As dialogs.
    if (closeRequestInProgressRef.current) return;
    closeRequestInProgressRef.current = true;
    try {
      // A fresh blank document has no history and closes immediately. Only a
      // document that has actually been edited requires a successful Save As.
      await nativeCommandQueueRef.current;
      const nativeController = await getActiveNativeController();
      const nativeSnapshot = nativeController ? await nativeController.refresh() : null;
      const hasUnsavedChanges = nativeSnapshot
        ? nativeSnapshot.isDirty
        : history.past.length > 0 && history.document !== savedDocumentRef.current;
      if (hasUnsavedChanges) {
        const saveResult = await saveDocumentToSelectedPath();
        if (saveResult === 'failed') {
          closeRequestInProgressRef.current = false;
          return; // A real write error keeps the application open.
        }
        // If the user cancels Save As, discard unsaved edits and continue exiting.
      }
      // Exit the native application process directly. Calling Window.close()
      // here re-enters onCloseRequested on some Windows/Tauri builds and can
      // leave the window alive after the user has chosen to discard changes.
      await invoke('exit_application');
    } catch (error) {
      closeRequestInProgressRef.current = false;
      window.alert(`关闭应用失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // Keep the latest close handler without repeatedly tearing down and
  // re-registering the native listener on every history/render update.
  requestApplicationCloseRef.current = requestApplicationClose;

  // Intercept the operating-system close request as well as the custom
  // title-bar X and File > Exit menu item through the same save/discard flow.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onCloseRequested(event => {
      event.preventDefault();
      void requestApplicationCloseRef.current();
    }).then(stopListening => {
      if (disposed) stopListening();
      else unlisten = stopListening;
    }).catch(error => {
      console.error('无法注册窗口关闭保存保护：', error);
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const handleDroppedFiles = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) await importAnyFile(file);
  };
  const openDocument = async (file: File) => { try { setHistory({type:'replace',document:await decodeYgs(file)}); setSelection(emptySelection());setPenPoints([]);setPenNodes([]); } catch(error) { window.alert(`无法打开 YGS 文件：${error instanceof Error?error.message:String(error)}`); } };
  const openNativeYgs3Document = async (file: File) => {
    await enqueueNativeCommandTask(async () => {
      const document = await decodeNativeYgs3(file);
      const previousId = activeDocumentTabIdRef.current;
      const id = createId('tab');
      const sessionId = nativeSessionIdForTab(id);
      let controller: Awaited<ReturnType<NativeDocumentV3SessionManager['openTab']>> | undefined;
      try {
        controller = await nativeSessionManagerRef.current.openTab(sessionId, document);
        const snapshot = await controller.refresh();
        const projected = nativeDocumentV3ToCanvasProjection(snapshot.document);
        const nextHistory = createHistory(projected);
        nativeSessionDocumentIdsRef.current.set(id, snapshot.document.id);
        nativeSessionNoLossTabsRef.current.add(id);
        const nextTab = { id, nativeSessionId: sessionId, history: nextHistory, viewport: defaultViewport(), activeArtboardId: projected.artboards[0]?.id ?? null, selection: emptySelection() };
        setDocumentTabs(current => [...current.map(tab => tab.id === previousId ? { ...tab, history: historyRef.current, viewport, activeArtboardId, selection } : tab), nextTab]);
        activeDocumentTabIdRef.current = id;
        setActiveDocumentTabId(id);
        commitHistoryState(nextHistory);
        setViewport(nextTab.viewport);
        setActiveArtboardId(nextTab.activeArtboardId);
        setLocalSelection(emptySelection());
        setNativeSessionStates(current => ({ ...current, [id]: 'ready' }));
        setPenPoints([]); setPenNodes([]); setTextEditor(null); setDrag(null); setPixelSelection(null); setPixelSelectionFeatherRadius(0);
      } catch (error) {
        if (controller) await nativeSessionManagerRef.current.closeTab(sessionId).catch(() => false);
        nativeSessionDocumentIdsRef.current.delete(id);
        nativeSessionNoLossTabsRef.current.delete(id);
        throw error;
      }
    });
  };
  const addArtboard = () => {
    const layerId = createId('layer'), artboardId = createId('artboard');
    const newArtboard = { id: artboardId, name: `画板 ${doc.artboards.length + 1}`, x: artboard.x + artboard.width + 80, y: artboard.y, width: artboard.width, height: artboard.height, background: '#ffffff' as const, layerIds: [layerId] };
    const newLayer = { id: layerId, name: '图层 1', visible: true, locked: false, opacity: 1, objectIds: [], parentId: null, blendMode: 'normal', kind: 'vector' as const };
    setHistory({ type: 'command', command: { type: 'artboard.add', artboard: newArtboard, layer: newLayer } });
    setActiveArtboardId(artboardId);
    setSelection({ objectIds: [], activeObjectId: null, artboardId });
  };
  const getHandleAt=(screen:Point):TransformHandle|ProjectiveHandle|undefined=>{
    if(!selectionBounds)return;
    const x1=(selectionBounds.minX+artboard.x)*viewport.zoom+viewport.panX,x2=(selectionBounds.maxX+artboard.x)*viewport.zoom+viewport.panX;
    const y1=(selectionBounds.minY+artboard.y)*viewport.zoom+viewport.panY,y2=(selectionBounds.maxY+artboard.y)*viewport.zoom+viewport.panY;
    const cx=(x1+x2)/2,cy=(y1+y2)/2;
    if(transformMode!=='free'){
      const corners:{key:'nw'|'ne'|'se'|'sw';point:Point}[]=[{key:'nw',point:{x:x1,y:y1}},{key:'ne',point:{x:x2,y:y1}},{key:'se',point:{x:x2,y:y2}},{key:'sw',point:{x:x1,y:y2}}];
      for(const item of corners)if(Math.hypot(screen.x-item.point.x,screen.y-item.point.y)<12)return `p-${item.key}`;
      return;
    }
    const pts:Record<import('./core/transform').TransformHandle,Point>={nw:{x:x1,y:y1},n:{x:cx,y:y1},ne:{x:x2,y:y1},e:{x:x2,y:cy},se:{x:x2,y:y2},s:{x:cx,y:y2},sw:{x:x1,y:y2},w:{x:x1,y:cy},rotate:{x:cx,y:y1-36}};
    for(const key of [...HANDLE_POINTS,'rotate'] as import('./core/transform').TransformHandle[])if(Math.hypot(screen.x-pts[key].x,screen.y-pts[key].y)<10)return key;
    return;
  };
  const onStageClick=(event:React.MouseEvent<HTMLDivElement>)=>{
    if(activeTool!=='text'||textEditor||!stageRef.current)return;
    const rect=stageRef.current.getBoundingClientRect(),screen={x:event.clientX-rect.left,y:event.clientY-rect.top};
    const raw=screenToDocument(screen,viewport),point={x:raw.x-artboard.x,y:raw.y-artboard.y};
    const hit=hitTest(objects,point,8/viewport.zoom),existing=hit?doc.objects[hit.id]:null;
    if(existing?.kind==='text'){
      const g=existing.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string;fontWeight?:string;fontStyle?:string};
      const affine=applyMatrix({x:g.x,y:g.y},existing.transform),world=existing.projectiveTransform?applyProjective(affine,existing.projectiveTransform):affine;
      setSelection({objectIds:[existing.id],activeObjectId:existing.id,artboardId:artboard.id});textEditorCommitted.current=false;
      setTextEditor({id:existing.id,value:g.text,screenX:viewport.panX+(artboard.x+world.x)*viewport.zoom,screenY:viewport.panY+(artboard.y+world.y)*viewport.zoom,fontSize:g.fontSize,fontFamily:g.fontFamily,fontWeight:g.fontWeight??'400',fontStyle:g.fontStyle??'normal',color:(existing as import('./core/model').VectorObject).fill??activeColor});
      return;
    }
    const layer=getTargetLayer();
    if(!layer){window.alert('当前画板没有可编辑图层，请先解锁一个图层。');return;}
    const object:EditorObject={id:createId('text'),name:'新建文字',kind:'text',geometry:{x:point.x,y:point.y,text:'',fontSize,fontFamily,fontWeight,fontStyle},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:activeColor,stroke:null,strokeWidth:1};
    setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});textEditorCommitted.current=false;
    setTextEditor({id:object.id,value:'',screenX:screen.x,screenY:screen.y,fontSize,fontFamily,fontWeight,fontStyle,color:activeColor});
  };
  const onPointerDown=(event:React.PointerEvent<HTMLDivElement>)=>{
    if(event.button===0)lastMoveRef.current=null;if(penContextMenu)setPenContextMenu(null);
    if(!stageRef.current)return;
    const rect=stageRef.current.getBoundingClientRect(),screen={x:event.clientX-rect.left,y:event.clientY-rect.top};
    if(event.button===0&&puppetAddMode&&selection.objectIds.length===1&&stageRef.current&&!(event.target instanceof Element&&(event.target.hasAttribute('data-puppet-pin')||event.target.hasAttribute('data-warp-row')))){
      const selected=doc.objects[selection.objectIds[0]],world=stagePoint(event,stageRef.current);
      if(selected&&selected.kind!=='image'&&selected.kind!=='text'&&hitTest(objects,world,2/viewport.zoom)?.id===selected.id){
        const unprojected=selected.projectiveTransform?applyProjective(world,invertProjective(selected.projectiveTransform)):world,local=applyMatrix(unprojected,invertMatrix(selected.transform)),bounds=getLocalBounds(selected);
        if(bounds){const pin=addPuppetPin(selected.puppetPins??[],{id:createId('puppet-pin'),source:local,target:local,radius:Math.max(12,Math.hypot(bounds.width,bounds.height)*0.55)});setHistory({type:'command',command:{type:'object.update.batch',patches:[{id:selected.id,patch:{puppetPins:pin}}]}});event.preventDefault();return;}
      }
    }
    if(event.button===0&&event.target instanceof Element){
      const warpRow=event.target.getAttribute('data-warp-row'),warpColumn=event.target.getAttribute('data-warp-column'),puppetPinId=event.target.getAttribute('data-puppet-pin');
      const targetId=selection.objectIds.length===1?selection.objectIds[0]:null,target=targetId?doc.objects[targetId]:null;
      if(target&&target.kind!=='image'&&target.kind!=='text'&&(warpRow!==null&&warpColumn!==null&&target.warpMesh||puppetPinId&&target.puppetPins)){
        const world=stagePoint(event,stageRef.current),unprojected=target.projectiveTransform?applyProjective(world,invertProjective(target.projectiveTransform)):world,local=applyMatrix(unprojected,invertMatrix(target.transform));
        const next:DragState=warpRow!==null&&warpColumn!==null&&target.warpMesh
          ?{kind:'warp-node',pointerId:event.pointerId,start:local,current:local,ids:[target.id],initial:{[target.id]:target.transform},bounds:selectionBounds,additive:false,warpRow:Number(warpRow),warpColumn:Number(warpColumn),initialWarpMesh:structuredClone(target.warpMesh)}
          :{kind:'puppet-pin',pointerId:event.pointerId,start:local,current:local,ids:[target.id],initial:{[target.id]:target.transform},bounds:selectionBounds,additive:false,puppetPinId:puppetPinId!,initialPuppetPins:structuredClone(target.puppetPins??[])};
        dragRef.current=next;setDrag(next);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;
      }
    }
    const shouldPan=event.button===1||(spacePressed.current&&(event.button===0||event.button===2))||(activeTool==='hand'&&event.button===0);
    if(shouldPan){event.preventDefault();const next:DragState={kind:'pan',pointerId:event.pointerId,start:screen,current:screen,ids:[],initial:{},bounds:null,additive:false,viewportStart:viewport};dragRef.current=next;setDrag(next);stageRef.current.setPointerCapture(event.pointerId);return;}
    if(event.button===2&&event.altKey&&activeTool==='select'){
      lastMoveRef.current=null;
      const point=stagePoint(event,stageRef.current),hit=hitTest(objects,point,8/viewport.zoom),source=hit?doc.objects[hit.id]:null;
      if(source&&source.kind!=='image'){outlineCopyDragRef.current={pointerId:event.pointerId,sourceId:source.id};stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;}
      return;
    }
    if(event.button===2&&event.altKey&&['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator'].includes(activeTool)){
      const raw=screenToDocument(screen,viewport),p={x:raw.x-artboard.x,y:raw.y-artboard.y};
      const target=selection.objectIds.map(id=>doc.objects[id]).find((o):o is import('./core/model').VectorObject=>Boolean(o&&o.kind==='path'));
      if(target){const geometry=target.geometry as import('./core/model').VectorPath,local=target.projectiveTransform?applyProjective(p,invertProjective(target.projectiveTransform)):p,nodePoint=applyMatrix(local,invertMatrix(target.transform));let best=-1,distance=12/viewport.zoom;geometry.nodes.forEach((node,index)=>{const d=Math.hypot(node.anchor.x-nodePoint.x,node.anchor.y-nodePoint.y);if(d<distance){distance=d;best=index;}});if(best>=0){const state:DragState={kind:'node',pointerId:event.pointerId,start:nodePoint,current:nodePoint,ids:[target.id],initial:{},bounds:null,additive:false,objectId:target.id,nodeIndex:best,nodeHandle:'anchor',nodeMatrix:target.transform,nodeProjective:target.projectiveTransform,initialGeometry:structuredClone(geometry)};dragRef.current=state;setDrag(state);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;}}
      return;
    }
    if(event.button!==0)return;
    const rawPoint=screenToDocument(screen,viewport);const locatedBoard=doc.artboards.find(board=>rawPoint.x>=board.x&&rawPoint.x<=board.x+board.width&&rawPoint.y>=board.y&&rawPoint.y<=board.y+board.height);if(activeTool==='artboard-move'){if(!locatedBoard)return;setActiveArtboardId(locatedBoard.id);setSelection({objectIds:[],activeObjectId:null,artboardId:locatedBoard.id});const moving:DragState={kind:'artboard',pointerId:event.pointerId,start:rawPoint,current:rawPoint,ids:[],initial:{},bounds:null,additive:false,objectId:locatedBoard.id};dragRef.current=moving;setDrag(moving);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;}if(locatedBoard&&locatedBoard.id!==artboard.id){setActiveArtboardId(locatedBoard.id);setSelection({objectIds:[],activeObjectId:null,artboardId:locatedBoard.id});setPenPoints([]);setPenNodes([]);return;}const point={x:rawPoint.x-artboard.x,y:rawPoint.y-artboard.y};
    if(event.ctrlKey){const workPath=penPathSelection?.artboardId===artboard.id?penPathSelection.path:null;const selectedPath=!workPath?selection.objectIds.map(id=>doc.objects[id]).find((item):item is import('./core/model').VectorObject=>Boolean(item&&item.kind==='path')):null;const geometry=workPath??(selectedPath?selectedPath.geometry as import('./core/model').VectorPath:null);if(geometry){const nodePoint=selectedPath&&!workPath?applyMatrix(selectedPath.projectiveTransform?applyProjective(point,invertProjective(selectedPath.projectiveTransform)):point,invertMatrix(selectedPath.transform)):point;let best=-1,bestHandle:'anchor'|'in'|'out'='anchor',distance=12/viewport.zoom;geometry.nodes.forEach((node,index)=>{for(const [handle,p] of [['anchor',node.anchor],['in',node.inHandle],['out',node.outHandle]] as const){if(!p)continue;const d=Math.hypot(p.x-nodePoint.x,p.y-nodePoint.y);if(d<distance){distance=d;best=index;bestHandle=handle;}}});if(best>=0){const state:DragState={kind:'node',pointerId:event.pointerId,start:nodePoint,current:nodePoint,ids:selectedPath&&!workPath?[selectedPath.id]:[],initial:{},bounds:null,additive:false,objectId:workPath?'__pen-selection__':selectedPath!.id,nodeIndex:best,nodeHandle:bestHandle,nodeMatrix:selectedPath&&!workPath?selectedPath.transform:identityMatrix(),nodeProjective:selectedPath&&!workPath?selectedPath.projectiveTransform:undefined,initialGeometry:structuredClone(geometry)};dragRef.current=state;setDrag(state);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;}}}
    const penPathTool=['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool);
    if(penPathTool){
      const previous=lastPenClickRef.current,now=Date.now();
      if(penNodes.length>=2&&previous&&now-previous.time<=360&&Math.hypot(point.x-previous.point.x,point.y-previous.point.y)<=6/viewport.zoom){
        lastPenClickRef.current=null;finishPenPath();return;
      }
      lastPenClickRef.current={time:now,point};
    }
    if(activeTool==='pen-ps-convert-point'){
      if(penPathSelection?.artboardId===artboard.id){const updated=convertPathAnchorAt(penPathSelection.path,point,14/viewport.zoom);if(updated)setPenPathSelection(current=>current?{...current,path:updated}:current);else window.alert('请点击闭合路径上的锚点以转换角点和平滑点。');return;}
      const target=selection.objectIds.map(id=>doc.objects[id]).find((o):o is import('./core/model').VectorObject=>Boolean(o&&o.kind==='path'));
      if(!target){window.alert('请先选择一条矢量路径，再使用转换点工具。');return;}
      const geometry=target.geometry as import('./core/model').VectorPath;
      const unprojected=target.projectiveTransform?applyProjective(point,invertProjective(target.projectiveTransform)):point;
      const nodePoint=applyMatrix(unprojected,invertMatrix(target.transform));
      let best=-1,bestDistance=14/viewport.zoom;
      geometry.nodes.forEach((node,index)=>{const distance=Math.hypot(node.anchor.x-nodePoint.x,node.anchor.y-nodePoint.y);if(distance<bestDistance){best=index;bestDistance=distance;}});
      if(best<0){window.alert('请点击或拖动一个现有锚点。');return;}
      const state:DragState={kind:'convert-point',pointerId:event.pointerId,start:geometry.nodes[best].anchor,current:point,ids:[target.id],initial:{},bounds:null,additive:false,objectId:target.id,nodeIndex:best,nodeMatrix:target.transform,nodeProjective:target.projectiveTransform,initialGeometry:structuredClone(geometry)};
      dragRef.current=state;setDrag(state);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;
    }
    const penEditTool=['pen-ps-add-anchor','pen-ps-delete-anchor','pen-ai-add-anchor','pen-ai-delete-anchor'].includes(activeTool);
    if(penEditTool){
      if(penPathSelection?.artboardId===artboard.id){const geometry=penPathSelection.path;const tolerance=14/viewport.zoom;const updated=activeTool.endsWith('add-anchor')?addPathAnchorAt(geometry,point,tolerance):removePathAnchorAt(geometry,point,tolerance);if(updated)setPenPathSelection(current=>current?{...current,path:updated}:current);else window.alert(activeTool.endsWith('add-anchor')?'请点击闭合路径线段附近以添加锚点。':'请点击一个现有锚点以删除。');return;}
      const target=selection.objectIds.map(id=>doc.objects[id]).find((o):o is import('./core/model').VectorObject=>Boolean(o&&o.kind==='path'));
      if(!target){window.alert('请先选择一条矢量路径，再使用锚点编辑工具。');return;}
      const unprojected=target.projectiveTransform?applyProjective(point,invertProjective(target.projectiveTransform)):point;
      const nodePoint=applyMatrix(unprojected,invertMatrix(target.transform));
      const geometry=target.geometry as import('./core/model').VectorPath;
      const tolerance=14/viewport.zoom;
      const updated=activeTool.endsWith('add-anchor')?addPathAnchorAt(geometry,nodePoint,tolerance):activeTool.endsWith('delete-anchor')?removePathAnchorAt(geometry,nodePoint,tolerance):convertPathAnchorAt(geometry,nodePoint,tolerance);
      if(updated)setHistory({type:'command',command:{type:'object.update',id:target.id,patch:{geometry:updated}}});
      else window.alert(activeTool.endsWith('add-anchor')?'请点击现有路径线段附近以添加锚点。':'请点击一个现有锚点以编辑。');
      return;
    }
    if(activeTool==='curve3-corel'){
      const next=[...curve3Points,point];
      if(next.length<3){setCurve3Points(next);setCurve3PreviewPoint(null);return;}
      const layer=getTargetLayer();
      if(layer){const geometry=createThreePointCurvePath(next[0],next[1],next[2]);const object:EditorObject={id:createId('curve3'),name:'三点曲线',kind:'path',geometry,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:'none',stroke:activeStrokeColor,strokeWidth:2};setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});}
      setCurve3Points([]);setCurve3PreviewPoint(null);return;
    }
    const guideHit=visibleGuides.filter(guide=>guide.visible!==false&&!guide.locked).find(guide=>Math.abs((guide.axis==='x'?point.x:point.y)-guide.position)<=6/viewport.zoom);
    if(guideHit){setSelectedGuideId(guideHit.id);const next:DragState={kind:'guide',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive:false,objectId:guideHit.id};dragRef.current=next;setDrag(next);stageRef.current.setPointerCapture(event.pointerId);return;}
    if(['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)&&event.altKey&&event.button===0){const workPath=penPathSelection?.artboardId===artboard.id?penPathSelection.path:null;const target=!workPath?selection.objectIds.map(id=>doc.objects[id]).find((item):item is import('./core/model').VectorObject=>Boolean(item&&item.kind==='path')):null;const geometry=workPath??(target?target.geometry as import('./core/model').VectorPath:null);if(geometry){const nodePoint=target&&!workPath?applyMatrix(target.projectiveTransform?applyProjective(point,invertProjective(target.projectiveTransform)):point,invertMatrix(target.transform)):point;let best=-1,distance=12/viewport.zoom;geometry.nodes.forEach((node,index)=>{const d=Math.hypot(node.anchor.x-nodePoint.x,node.anchor.y-nodePoint.y);if(d<distance){distance=d;best=index;}});if(best>=0){const state:DragState={kind:'convert-point',pointerId:event.pointerId,start:geometry.nodes[best].anchor,current:nodePoint,ids:target&&!workPath?[target.id]:[],initial:{},bounds:null,additive:false,objectId:workPath?'__pen-selection__':target!.id,nodeIndex:best,nodeMatrix:target&&!workPath?target.transform:identityMatrix(),nodeProjective:target&&!workPath?target.projectiveTransform:undefined,initialGeometry:structuredClone(geometry),breakHandle:true};dragRef.current=state;setDrag(state);stageRef.current.setPointerCapture(event.pointerId);event.preventDefault();return;}}}
    const additive=event.shiftKey;
    let next:DragState|null=null;
    if(activeTool==='marquee-rect'||activeTool==='marquee-ellipse'){next={kind:'marquee',pointerId:event.pointerId,start:point,current:point,ids:selection.objectIds,initial:{},bounds:null,additive,tool:activeTool};}
    if(activeTool==='crop'){next={kind:'crop',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive};}
    if(activeTool==='polygon'||activeTool==='star'){
      if(!pendingShape)return;
      next={kind:'draw',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive,tool:pendingShape};
    }
    if(activeTool==='shape-builder'&&selection.objectIds.length===2){applyBoolean('union');return;}
    if(activeTool==='width'&&selection.objectIds.length){for(const id of selection.objectIds){const target=doc.objects[id];if(target&&target.kind!=='image')setHistory({type:'command',command:{type:'object.update',id,patch:{strokeWidth:Math.max(0.5,brushSize/2)}}});}return;}
    if(activeTool==='text')return;
    if(activeTool==='appearance-eyedropper'){const hit=hitTest(objects,point,8/viewport.zoom);const target=hit?doc.objects[hit.id]:null;if(!target||target.kind==='image'){window.alert('请点击矢量对象以复制或应用外观属性。');return;}if(!appearanceSource){setAppearanceSource({fill:target.fill,stroke:target.stroke,strokeWidth:target.strokeWidth,opacity:target.opacity,gradient:target.gradient??null,strokeGradient:target.strokeGradient??null,filter:target.filter??null,compositeMode:target.compositeMode??'normal',spotInkId:target.spotInkId??null});setSelection({objectIds:[target.id],activeObjectId:target.id,artboardId:artboard.id});return;}setHistory({type:'command',command:{type:'object.update',id:target.id,patch:appearanceSource}});setSelection({objectIds:[target.id],activeObjectId:target.id,artboardId:artboard.id});setAppearanceSource(null);setActiveTool('select');return;}
    if(activeTool==='eyedropper'){sampleColorAtPointer(point);return;}
    if(activeTool==='bucket'){const hit=hitTest(objects,point,8/viewport.zoom);const object=hit?doc.objects[hit.id]:null;if(object&&object.kind!=='image')setHistory({type:'command',command:{type:'object.update',id:object.id,patch:{fill:activeColor}}});return;}
    if(activeTool==='gradient'){const hit=hitTest(objects,point,8/viewport.zoom),target=hit?doc.objects[hit.id]:null;if(!target||target.kind==='image')return;setSelection({objectIds:[target.id],activeObjectId:target.id,artboardId:artboard.id});next={kind:'gradient',pointerId:event.pointerId,start:point,current:point,ids:[target.id],initial:{},bounds:null,additive:false,objectId:target.id};}
    if(['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)){
      if(penNodes.length>=3&&penPoints.length>=3&&Math.hypot(point.x-penPoints[0].x,point.y-penPoints[0].y)<=12/viewport.zoom){finishPenPath(true);return;}
      if(event.shiftKey){setPenNodes(nodes=>{const next=[...nodes];if(next.length)next[next.length-1]={...next[next.length-1],outHandle:null};next.push({anchor:point,inHandle:null,outHandle:null,kind:'corner'});return next;});setPenPoints(points=>[...points,point]);return;}
      next={kind:'pen-handle',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive:false};
    }
    if(activeTool==='node'&&selection.objectIds.length){const handle=getHandleAt(screen);if(handle&&selectionBounds){const initial=Object.fromEntries(selection.objectIds.map(id=>[id,doc.objects[id].transform]));const initialProjectives=Object.fromEntries(selection.objectIds.map(id=>[id,doc.objects[id].projectiveTransform??identityProjective()]));if(isProjectiveHandle(handle)){next={kind:'projective',pointerId:event.pointerId,start:point,current:point,ids:[...selection.objectIds],initial,initialProjectives,bounds:selectionBounds,corner:handle.slice(2) as 'nw'|'ne'|'se'|'sw',additive:event.shiftKey};}else next={kind:handle==='rotate'?'rotate':'resize',pointerId:event.pointerId,start:point,current:point,ids:[...selection.objectIds],initial,initialProjectives,bounds:selectionBounds,handle,additive:event.shiftKey};}}
    if(!next&&(activeTool==='node'||activeTool==='pen-ai-anchor')){if(penPathSelection?.artboardId===artboard.id){const geometry=penPathSelection.path;let best=-1,bestHandle:'anchor'|'in'|'out'='anchor',distance=10/viewport.zoom;geometry.nodes.forEach((node,index)=>{for(const [handle,p] of [['anchor',node.anchor],['in',node.inHandle],['out',node.outHandle]] as const){if(!p)continue;const d=Math.hypot(p.x-point.x,p.y-point.y);if(d<distance){distance=d;best=index;bestHandle=handle;}}});if(best>=0)next={kind:'node',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive:false,objectId:'__pen-selection__',nodeIndex:best,nodeHandle:bestHandle,nodeMatrix:identityMatrix(),initialGeometry:structuredClone(geometry)};}else{const target=selection.objectIds.map(id=>doc.objects[id]).find((o):o is import('./core/model').VectorObject=>Boolean(o&&o.kind==='path'));if(target){const geometry=target.geometry as import('./core/model').VectorPath,unprojected=target.projectiveTransform?applyProjective(point,invertProjective(target.projectiveTransform)):point,nodePoint=applyMatrix(unprojected,invertMatrix(target.transform));let best=-1,bestHandle:'anchor'|'in'|'out'='anchor',distance=10/viewport.zoom;geometry.nodes.forEach((node,index)=>{for(const [handle,p] of [['anchor',node.anchor],['in',node.inHandle],['out',node.outHandle]] as const){if(!p)continue;const d=Math.hypot(p.x-nodePoint.x,p.y-nodePoint.y);if(d<distance){distance=d;best=index;bestHandle=handle;}}});if(best>=0)next={kind:'node',pointerId:event.pointerId,start:nodePoint,current:nodePoint,ids:[target.id],initial:{},bounds:null,additive:false,objectId:target.id,nodeIndex:best,nodeHandle:bestHandle,nodeMatrix:target.transform,nodeProjective:target.projectiveTransform,initialGeometry:structuredClone(geometry)};}}if(!next){const hit=hitTest(objects,point,8/viewport.zoom);if(hit){const found=selectByPoint(selection,objects,point,{additive:event.shiftKey,toggle:event.shiftKey,tolerance:8/viewport.zoom,artboardId:artboard.id});setSelection(found);if(found.objectIds.includes(hit.id)&&!event.shiftKey){const initial=Object.fromEntries(found.objectIds.map(id=>[id,doc.objects[id].transform]));next={kind:'move',pointerId:event.pointerId,start:point,current:point,ids:found.objectIds,initial,initialProjectives:Object.fromEntries(found.objectIds.map(id=>[id,doc.objects[id].projectiveTransform??identityProjective()])),bounds:getSelectionBounds(objects,found.objectIds),additive:false};}}} }
    if((activeTool==='brush'||activeTool==='eraser')){next={kind:'stroke',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive:false,tool:activeTool,points:[point]};}
    if(activeTool==='pen-ps-freeform'||activeTool==='pen-ps-content-aware'){next={kind:'stroke',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive:false,tool:activeTool,points:[point]};}
    if((activeTool==='select'||activeTool==='node')&&selection.objectIds.length){
      const handle=getHandleAt(screen);
      if(handle&&selectionBounds){
        const initial=Object.fromEntries(selection.objectIds.map(id=>[id,doc.objects[id].transform]));
        const initialProjectives=Object.fromEntries(selection.objectIds.map(id=>[id,doc.objects[id].projectiveTransform??identityProjective()]));
        if(isProjectiveHandle(handle)){const corner=handle.slice(2) as 'nw'|'ne'|'se'|'sw';next={kind:'projective',pointerId:event.pointerId,start:point,current:point,ids:[...selection.objectIds],initial,initialProjectives,bounds:selectionBounds,corner,additive};}
        else next={kind:handle==='rotate'?'rotate':'resize',pointerId:event.pointerId,start:point,current:point,ids:[...selection.objectIds],initial,initialProjectives,bounds:selectionBounds,handle,additive};
      }
    }
    if(!next&&activeTool==='select'){
      const hit=hitTest(objects,point,6/viewport.zoom);
      const found=hit&&selection.objectIds.includes(hit.id)&&!additive?selection:selectByPoint(selection,objects,point,{additive,toggle:additive,tolerance:6/viewport.zoom,artboardId:artboard.id});
      setSelection(found);
      const ids=found.objectIds;
      if(hit&&ids.includes(hit.id)&&!additive){const initial=Object.fromEntries(ids.map(id=>[id,doc.objects[id].transform]));next={kind:event.ctrlKey?'mirror':'move',pointerId:event.pointerId,start:point,current:point,ids,initial,initialProjectives:Object.fromEntries(ids.map(id=>[id,doc.objects[id].projectiveTransform??identityProjective()])),bounds:getSelectionBounds(objects,ids),additive};}
      else if(!hit)next={kind:'marquee',pointerId:event.pointerId,start:point,current:point,ids:selection.objectIds,initial:{},bounds:null,additive};
    } else if(!next&&(['rect','ellipse','triangle','star','line-segment','arc','spiral','rect-grid','polar-grid'].includes(activeTool))) next={kind:'draw',pointerId:event.pointerId,start:point,current:point,ids:[],initial:{},bounds:null,additive,tool:activeTool};
    if(next){dragRef.current=next;setDrag(next);stageRef.current.setPointerCapture(event.pointerId);}
  };
  const onPointerMove=(event:React.PointerEvent<HTMLDivElement>)=>{
    const current=dragRef.current;if(!current||current.pointerId!==event.pointerId||!stageRef.current){if(activeTool==='curve3-corel'&&curve3Points.length===2&&stageRef.current){setCurve3PreviewPoint(stagePoint(event,stageRef.current));}return;}
    let point=current.kind==='pan'?{x:event.clientX-stageRef.current.getBoundingClientRect().left,y:event.clientY-stageRef.current.getBoundingClientRect().top}:current.kind==='artboard'?screenToDocument({x:event.clientX-stageRef.current.getBoundingClientRect().left,y:event.clientY-stageRef.current.getBoundingClientRect().top},viewport):stagePoint(event,stageRef.current);if(current.kind==='pen-handle'&&event.shiftKey)point=constrainPenHandle(current.start,point);if(snapGuides&&current.kind!=='pan'&&current.kind!=='guide'&&current.kind!=='node'&&current.kind!=='pen-handle'&&current.kind!=='artboard'){point=snapPointToGuides(point,doc.guides??[],6/viewport.zoom).point;}if(current.kind==='pan'&&current.viewportStart){setViewport(panBy(current.viewportStart,{x:point.x-current.start.x,y:point.y-current.start.y}));}if(current.kind==='move'&&current.bounds){const dx=infiniteCanvas?point.x-current.start.x:Math.max(-current.bounds.minX,Math.min(artboard.width-current.bounds.maxX,point.x-current.start.x));const dy=infiniteCanvas?point.y-current.start.y:Math.max(-current.bounds.minY,Math.min(artboard.height-current.bounds.maxY,point.y-current.start.y));point={x:current.start.x+dx,y:current.start.y+dy};}let updated:DragState={...current,current:point};
    if((current.kind==='warp-node'||current.kind==='puppet-pin')&&current.ids[0]){
      const target=doc.objects[current.ids[0]];
      if(target&&target.kind!=='image'&&target.kind!=='text'){
        const unprojected=target.projectiveTransform?applyProjective(point,invertProjective(target.projectiveTransform)):point,local=applyMatrix(unprojected,invertMatrix(target.transform));
        if(current.kind==='warp-node'&&current.initialWarpMesh&&current.warpRow!==undefined&&current.warpColumn!==undefined){
          const mesh=moveWarpMeshPoint(current.initialWarpMesh,current.warpRow,current.warpColumn,local);setWarpPreview({id:target.id,mesh});updated={...updated,current:local};
        }else if(current.kind==='puppet-pin'&&current.initialPuppetPins&&current.puppetPinId){
          const pins=current.initialPuppetPins.map(pin=>pin.id===current.puppetPinId?{...pin,target:local}:pin);setWarpPreview({id:target.id,pins});updated={...updated,current:local};
        }
      }
    }
    if(current.kind==='warp-node'||current.kind==='puppet-pin'){
      if(warpPreview&&warpPreview.id===current.ids[0]){
        const patch=warpPreview.mesh?{warpMesh:warpPreview.mesh}:warpPreview.pins?{puppetPins:warpPreview.pins}:{};
        setHistory({type:'command',command:{type:'object.update.batch',patches:[{id:warpPreview.id,patch}]}});
      }
      setWarpPreview(null);dragRef.current=null;setDrag(null);stageRef.current?.releasePointerCapture(event.pointerId);return;
    }
    if(current.kind==='artboard'&&current.objectId){const board=doc.artboards.find(item=>item.id===current.objectId);if(board)setArtboardDragPreview({id:board.id,x:board.x+point.x-current.start.x,y:board.y+point.y-current.start.y});}if(current.kind==='stroke'){const pts=current.points??[current.start],last=pts[pts.length-1];if(Math.hypot(point.x-last.x,point.y-last.y)>=1.2/viewport.zoom)updated={...updated,points:[...pts,point]};}if(current.kind==='node'&&current.initialGeometry&&current.objectId&&current.nodeIndex!==undefined){let geometry=structuredClone(current.initialGeometry);const node=geometry.nodes[current.nodeIndex],unprojected=current.nodeProjective?applyProjective(point,invertProjective(current.nodeProjective)):point,nodePoint=current.nodeMatrix?applyMatrix(unprojected,invertMatrix(current.nodeMatrix)):unprojected;if(current.nodeHandle==='out'||current.nodeHandle==='in'){geometry=setPathNodeHandle(geometry,current.nodeIndex,current.nodeHandle,nodePoint,event.altKey);updated={...updated,breakHandle:event.altKey};}else {const dx=nodePoint.x-node.anchor.x,dy=nodePoint.y-node.anchor.y;node.anchor=nodePoint;if(node.inHandle)node.inHandle={x:node.inHandle.x+dx,y:node.inHandle.y+dy};if(node.outHandle)node.outHandle={x:node.outHandle.x+dx,y:node.outHandle.y+dy};}setNodePreview({id:current.objectId,geometry});}if(current.kind==='convert-point'&&current.initialGeometry&&current.objectId&&current.nodeIndex!==undefined){const unprojected=current.nodeProjective?applyProjective(point,invertProjective(current.nodeProjective)):point,nodePoint=current.nodeMatrix?applyMatrix(unprojected,invertMatrix(current.nodeMatrix)):unprojected;if(Math.hypot(nodePoint.x-current.start.x,nodePoint.y-current.start.y)>2/viewport.zoom){let geometry=setPathNodeDirection(current.initialGeometry,current.nodeIndex,nodePoint);if(current.breakHandle)geometry={...geometry,nodes:geometry.nodes.map((item,index)=>index===current.nodeIndex?{...item,kind:'corner' as const}:item)};setNodePreview({id:current.objectId,geometry});}}if(current.kind==='pen-handle')setPenHandlePreview(point);dragRef.current=updated;setDrag(updated);
    if(current.kind==='move'||current.kind==='mirror'||current.kind==='resize'||current.kind==='rotate'){const transforms:Record<string,NonNullable<EditorObject['projectiveTransform']>>={};const worldProjective=current.kind==='mirror'&&current.bounds?affineToProjective([1,0,0,-1,point.x-current.start.x,current.bounds.minY+current.bounds.maxY+(point.y-current.start.y)]):affineToProjective(createInteractiveTransform(identityMatrix(),current.kind==='mirror'?'move':current.kind,current.start,point,current.bounds,current.handle));for(const id of current.ids)transforms[id]=multiplyProjective(worldProjective,current.initialProjectives?.[id]??identityProjective());setPreviewProjectives(transforms);}
     if(current.kind==='projective'&&current.bounds&&current.corner){
      const b=current.bounds;const quad:[Point,Point,Point,Point]=[{x:b.minX,y:b.minY},{x:b.maxX,y:b.minY},{x:b.maxX,y:b.maxY},{x:b.minX,y:b.maxY}];
      const index=({nw:0,ne:1,se:2,sw:3} as const)[current.corner];const origin={...quad[index]};quad[index]=point;
      if(transformMode==='perspective'){const opposite=(index+2)%4;quad[opposite]={x:quad[opposite].x-(point.x-origin.x),y:quad[opposite].y-(point.y-origin.y)};}
      try{const warp=projectiveFromRectToQuad(b,quad);const result:Record<string,NonNullable<EditorObject['projectiveTransform']>>={};for(const id of current.ids)result[id]=multiplyProjective(warp,current.initialProjectives?.[id]??identityProjective());setPreviewProjectives(result);}catch{/* Keep the last valid preview while the quadrilateral is temporarily degenerate. */}
    }
  };
  const onPointerUp=(event:React.PointerEvent<HTMLDivElement>)=>{
    const outlineDrag=outlineCopyDragRef.current;
    if(outlineDrag&&outlineDrag.pointerId===event.pointerId){
      outlineCopyDragRef.current=null;lastMoveRef.current=null;
      if(stageRef.current){const point=stagePoint(event,stageRef.current),hit=hitTest(objects,point,8/viewport.zoom),target=hit?doc.objects[hit.id]:null,source=doc.objects[outlineDrag.sourceId];
        if(target&&source&&target.id!==source.id&&target.kind!=='image'&&source.kind!=='image'){
          const sourceVector=source as import('./core/model').VectorObject;
          setHistory({type:'command',command:{type:'object.update',id:target.id,patch:{stroke:sourceVector.stroke,strokeWidth:sourceVector.strokeWidth,strokeGradient:sourceVector.strokeGradient??null}}});
          setSelection({objectIds:[target.id],activeObjectId:target.id,artboardId:artboard.id});
        }
      }
      event.preventDefault();return;
    }
    let current=dragRef.current;if(!current||current.pointerId!==event.pointerId)return;
    if(stageRef.current){let point=current.kind==='pan'?{x:event.clientX-stageRef.current.getBoundingClientRect().left,y:event.clientY-stageRef.current.getBoundingClientRect().top}:current.kind==='artboard'?screenToDocument({x:event.clientX-stageRef.current.getBoundingClientRect().left,y:event.clientY-stageRef.current.getBoundingClientRect().top},viewport):stagePoint(event,stageRef.current);if(current.kind==='pen-handle'&&event.shiftKey)point=constrainPenHandle(current.start,point);if(current.kind==='pan'&&current.viewportStart){setViewport(panBy(current.viewportStart,{x:point.x-current.start.x,y:point.y-current.start.y}));}if(current.kind==='move'&&current.bounds){const dx=infiniteCanvas?point.x-current.start.x:Math.max(-current.bounds.minX,Math.min(artboard.width-current.bounds.maxX,point.x-current.start.x));const dy=infiniteCanvas?point.y-current.start.y:Math.max(-current.bounds.minY,Math.min(artboard.height-current.bounds.maxY,point.y-current.start.y));point={x:current.start.x+dx,y:current.start.y+dy};}current={...current,current:point};}
    if(current.kind==='artboard'&&current.objectId){const board=doc.artboards.find(item=>item.id===current.objectId);if(board){const dx=current.current.x-current.start.x,dy=current.current.y-current.start.y;if(dx||dy)setHistory({type:'command',command:{type:'artboard.move',id:board.id,x:board.x+dx,y:board.y+dy}});}}setArtboardDragPreview(null);
    if(current.kind==='guide'&&current.objectId){const guide=(doc.guides??[]).find(item=>item.id===current.objectId);if(guide){const localPosition=guide.axis==='x'?current.current.x:current.current.y;const position=guide.scope==='canvas'?localPosition+(guide.axis==='x'?artboard.x:artboard.y):Math.max(0,localPosition);setHistory({type:'command',command:{type:'guide.update',id:guide.id,patch:{position}}});}}
    if(current.kind==='gradient'&&current.objectId){const target=doc.objects[current.objectId];if(target&&target.kind!=='image'){const dx=current.current.x-current.start.x,dy=current.current.y-current.start.y;const angle=(Math.atan2(dy,dx)*180/Math.PI+360)%360;const existing=target.gradient;setHistory({type:'command',command:{type:'object.update',id:target.id,patch:{gradient:{startColor:activeColor,endColor:existing?.endColor??'#ffffff',angle}}}});setSelection({objectIds:[target.id],activeObjectId:target.id,artboardId:artboard.id});}}
    if(current.kind==='stroke'){const pts=[...(current.points??[current.start]),current.current].filter((p,i,arr)=>i===0||Math.hypot(p.x-arr[i-1].x,p.y-arr[i-1].y)>0.1);if(pts.length>1){const layer=getTargetLayer();if(layer){const erasing=current.tool==='eraser',freePen=current.tool==='pen-ps-freeform'||current.tool==='pen-ps-content-aware',smoothed=current.tool==='pen-ps-content-aware';const closeFreehand=freePen&&pts.length>3&&Math.hypot(pts[0].x-pts[pts.length-1].x,pts[0].y-pts[pts.length-1].y)<=10/viewport.zoom;const pathPoints=closeFreehand?pts.slice(0,-1):pts;const geometry=freePen?(fitFreehandPath(pathPoints,1.5,closeFreehand)??makePolylinePath(pathPoints)):makePolylinePath(pts);const object:EditorObject={id:createId(erasing?'eraser':freePen?'free-pen':'brush'),name:erasing?'橡皮擦笔迹':freePen?(smoothed?'内容感知描摹路径':'自由钢笔路径'):'画笔笔迹',kind:'path',geometry,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:null,stroke:erasing?'#000000':freePen?activeStrokeColor:activeColor,strokeWidth:erasing?brushSize*2:freePen?2:brushSize,compositeMode:erasing?'erase':'normal'};setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});}}}
    if(current.kind==='node'&&current.initialGeometry&&current.objectId&&current.nodeIndex!==undefined){let geometry=structuredClone(current.initialGeometry);const node=geometry.nodes[current.nodeIndex],unprojected=current.nodeProjective?applyProjective(current.current,invertProjective(current.nodeProjective)):current.current,nodePoint=current.nodeMatrix?applyMatrix(unprojected,invertMatrix(current.nodeMatrix)):unprojected;if(current.nodeHandle==='out'||current.nodeHandle==='in'){geometry=setPathNodeHandle(geometry,current.nodeIndex,current.nodeHandle,nodePoint,Boolean(current.breakHandle||event.altKey));}else {const dx=nodePoint.x-node.anchor.x,dy=nodePoint.y-node.anchor.y;node.anchor=nodePoint;if(node.inHandle)node.inHandle={x:node.inHandle.x+dx,y:node.inHandle.y+dy};if(node.outHandle)node.outHandle={x:node.outHandle.x+dx,y:node.outHandle.y+dy};}if(current.objectId==='__pen-selection__')setPenPathSelection(previous=>previous?{...previous,path:geometry}:previous);else setHistory({type:'command',command:{type:'object.update',id:current.objectId,patch:{geometry}}});}if(current.kind==='convert-point'&&current.initialGeometry&&current.objectId&&current.nodeIndex!==undefined){const unprojected=current.nodeProjective?applyProjective(current.current,invertProjective(current.nodeProjective)):current.current,nodePoint=current.nodeMatrix?applyMatrix(unprojected,invertMatrix(current.nodeMatrix)):unprojected;const moved=Math.hypot(nodePoint.x-current.start.x,nodePoint.y-current.start.y)>2/viewport.zoom;let geometry=moved?setPathNodeDirection(current.initialGeometry,current.nodeIndex,nodePoint):convertPathAnchorAt(current.initialGeometry,current.start,14/viewport.zoom);if(geometry&&moved&&current.breakHandle)geometry={...geometry,nodes:geometry.nodes.map((item,index)=>index===current.nodeIndex?{...item,kind:'corner'}:item)};if(geometry){if(current.objectId==='__pen-selection__')setPenPathSelection(previous=>previous?{...previous,path:geometry}:previous);else setHistory({type:'command',command:{type:'object.update',id:current.objectId,patch:{geometry}}});}}if(current.kind==='pen-handle'){const dx=current.current.x-current.start.x,dy=current.current.y-current.start.y,hasHandle=Math.hypot(dx,dy)>2/viewport.zoom;const node:import('./core/model').PathNode={anchor:current.start,inHandle:hasHandle?{x:current.start.x-dx,y:current.start.y-dy}:null,outHandle:hasHandle?current.current:null,kind:hasHandle?'symmetric':'corner'};setPenNodes(nodes=>[...nodes,node]);setPenPoints(points=>[...points,current.start]);setPenHandlePreview(null);}
    if(current.kind==='mirror'){pendingMirrorRef.current=current;dragRef.current=null;setDrag(null);setPreviewTransforms({});return;}if(current.kind==='move'&&current.ids.length){lastMoveRef.current={ids:[...current.ids],moved:Math.hypot(current.current.x-current.start.x,current.current.y-current.start.y)>2/viewport.zoom,start:current.start,current:current.current,bounds:current.bounds,initialProjectives:current.initialProjectives};}if(current.kind==='move'||current.kind==='resize'||current.kind==='rotate'){const worldMatrix=createInteractiveTransform(identityMatrix(),current.kind,current.start,current.current,current.bounds,current.handle);const worldProjective=affineToProjective(worldMatrix);const transforms=current.ids.map(id=>({id,matrix:multiplyProjective(worldProjective,current.initialProjectives?.[id]??identityProjective())}));if(transforms.length)setHistory({type:'command',command:{type:'object.projective.batch',transforms}});}
    if(current.kind==='projective'&&current.bounds&&current.corner){const b=current.bounds;const quad:[Point,Point,Point,Point]=[{x:b.minX,y:b.minY},{x:b.maxX,y:b.minY},{x:b.maxX,y:b.maxY},{x:b.minX,y:b.maxY}];const index=({nw:0,ne:1,se:2,sw:3} as const)[current.corner];const origin={...quad[index]};quad[index]=current.current;if(transformMode==='perspective'){const opposite=(index+2)%4;quad[opposite]={x:quad[opposite].x-(current.current.x-origin.x),y:quad[opposite].y-(current.current.y-origin.y)};}try{const warp=projectiveFromRectToQuad(b,quad);const transforms=current.ids.map(id=>({id,matrix:multiplyProjective(warp,current.initialProjectives?.[id]??identityProjective())}));setHistory({type:'command',command:{type:'object.projective.batch',transforms}});}catch(error){window.alert(error instanceof Error?error.message:String(error));}}
    if(current.kind==='marquee'){
      let ids=selectInRectangle(objects,current.start,current.current);
      if(current.tool==='marquee-ellipse'){const cx=(current.start.x+current.current.x)/2,cy=(current.start.y+current.current.y)/2,rx=Math.max(1,Math.abs(current.current.x-current.start.x)/2),ry=Math.max(1,Math.abs(current.current.y-current.start.y)/2);ids=ids.filter(id=>{const b=getObjectBounds(doc.objects[id]);if(!b)return false;const x=(b.minX+b.maxX)/2,y=(b.minY+b.maxY)/2;return ((x-cx)/rx)**2+((y-cy)/ry)**2<=1;});}
      const nextObjectIds=current.tool==='marquee-rect'||current.tool==='marquee-ellipse'?current.ids.length?current.ids:ids:current.additive?[...new Set([...current.ids,...ids])]:ids;
      setSelection({objectIds:nextObjectIds,activeObjectId:nextObjectIds.at(-1)??null,artboardId:artboard.id});
      if(current.tool==='marquee-rect'||current.tool==='marquee-ellipse'){setPixelSelection({shape:current.tool==='marquee-ellipse'?'ellipse':'rect',x:Math.min(current.start.x,current.current.x),y:Math.min(current.start.y,current.current.y),width:Math.abs(current.current.x-current.start.x),height:Math.abs(current.current.y-current.start.y)});setPixelSelectionFeatherRadius(0);}
    }
    if(current.kind==='crop'){const x=Math.max(0,Math.min(current.start.x,current.current.x)),y=Math.max(0,Math.min(current.start.y,current.current.y)),width=Math.min(artboard.width-x,Math.abs(current.current.x-current.start.x)),height=Math.min(artboard.height-y,Math.abs(current.current.y-current.start.y));if(width>8&&height>8)setCropSelection({x,y,width,height});}
    if(current.kind==='draw'){
      const x=Math.min(current.start.x,current.current.x),y=Math.min(current.start.y,current.current.y),width=Math.abs(current.current.x-current.start.x),height=Math.abs(current.current.y-current.start.y);
      const tool=current.tool??'rect';
      const minSize=tool==='line-segment'?0.5:2;
      if(Math.hypot(width,height)>minSize){
        const layer=getTargetLayer();
        if(layer){
          let object:EditorObject;
          if(tool==='rect'||tool==='ellipse'){
            object={id:createId(tool),name:tool==='rect'?'矩形':'椭圆',kind:tool,geometry:{x,y,width:Math.max(width,1),height:Math.max(height,1)},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:activeColor,stroke:activeStrokeColor,strokeWidth:2};
          } else {
            let pts:Point[]=[];
            let closed=false;
            let name='矢量路径';
            if(tool==='line-segment'){pts=[current.start,current.current];name='直线段';}
            else if(tool==='arc'){
              const rx=Math.max(1,width/2),ry=Math.max(1,height/2),cx=x+rx,cy=y+ry;
              pts=Array.from({length:49},(_,i)=>{const a=(-90+i*90/48)*Math.PI/180;return {x:cx+rx*Math.cos(a),y:cy+ry*Math.sin(a)};});name='弧形';
            } else if(tool==='spiral'){
              const cx=x+width/2,cy=y+height/2,outer=Math.max(1,Math.min(width,height)/2),turns=3.5;
              pts=Array.from({length:181},(_,i)=>{const t=i/180,a=t*turns*Math.PI*2,r=outer*(1-0.88*t);return {x:cx+Math.cos(a)*r,y:cy+Math.sin(a)*r};});name='螺旋线';
            } else if(tool==='rect-grid'){
              const rows=5,cols=5;
              for(let r=0;r<=rows;r++){const yy=y+height*r/rows;pts.push({x,y:yy},{x:x+width,y:yy});}
              for(let c=0;c<=cols;c++){const xx=x+width*c/cols;pts.push({x:xx,y},{x:xx,y:y+height});}
              name='矩形网格';
            } else if(tool==='polar-grid'){
              const cx=x+width/2,cy=y+height/2,rx=Math.max(1,width/2),ry=Math.max(1,height/2);
              for(let ring=1;ring<=4;ring++){const scale=ring/4;for(let i=0;i<=96;i++){const a=i/96*Math.PI*2;pts.push({x:cx+Math.cos(a)*rx*scale,y:cy+Math.sin(a)*ry*scale});}}
              for(let ray=0;ray<16;ray++){const a=ray/16*Math.PI*2;pts.push({x:cx,y:cy},{x:cx+Math.cos(a)*rx,y:cy+Math.sin(a)*ry});}
              name='极坐标网格';
            } else {
              const isStar=tool==='star',count=tool==='triangle'?3:isStar?starPoints:tool==='polygon'?polygonSides:10;
              const outer=isStar?Math.max(1,starOuterRadius):Math.min(width,height)/2;
              const inner=isStar?Math.max(1,Math.min(starInnerRadius,starOuterRadius-0.1)):outer*0.42;
              pts=Array.from({length:count*(isStar?2:1)},(_,i)=>{const angle=-Math.PI/2+i*Math.PI/count*(isStar?1:2),r=isStar?(i%2===0?outer:inner):outer;return {x:x+width/2+Math.cos(angle)*r,y:y+height/2+Math.sin(angle)*r};});
              closed=true;name=tool==='triangle'?'三角形':isStar?'星形':'多边形';
            }
            const nodes=pts.map(anchor=>({anchor,inHandle:null,outHandle:null,kind:'corner' as const}));
            const segments:import('./core/model').PathSegment[]=[];
            if(tool==='rect-grid'||tool==='polar-grid'){
              let cursor=0;
              if(tool==='rect-grid'){
                for(let r=0;r<=5;r++){segments.push({type:'move',to:cursor++},{type:'line',to:cursor++});}
                for(let c=0;c<=5;c++){segments.push({type:'move',to:cursor++},{type:'line',to:cursor++});}
              } else {
                for(let ring=0;ring<4;ring++){segments.push({type:'move',to:cursor});for(let i=1;i<=96;i++)segments.push({type:'line',to:cursor+i});cursor+=97;}
                for(let ray=0;ray<16;ray++){segments.push({type:'move',to:cursor++},{type:'line',to:cursor++});}
              }
            } else {
              segments.push({type:'move',to:0},...nodes.slice(1).map((_,i)=>({type:'line' as const,to:i+1})));
              if(closed)segments.push({type:'line',to:0});
            }
            object={id:createId(tool),name,kind:'path',geometry:{nodes,segments,closed,fillRule:'nonzero'},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:closed?activeColor:null,stroke:activeStrokeColor,strokeWidth:2};
          }
          setHistory({type:'command',command:{type:'object.add',object}});
          setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});
        }
      }
    }
    dragRef.current=null;setDrag(null);setPreviewTransforms({});setPreviewProjectives({});setNodePreview(null);
  };
  const cancelDrag=()=>{const current=dragRef.current;if(current?.kind==='pan'&&current.viewportStart)setViewport(current.viewportStart);setArtboardDragPreview(null);dragRef.current=null;setDrag(null);setPreviewTransforms({});setPreviewProjectives({});setNodePreview(null);setPenHandlePreview(null);};
  const finishPenPath=(closed=false)=>{const finalNodes=['curvature-illustrator','pen-ps-curvature'].includes(activeTool)?smoothPathNodes(penNodes,closed):penNodes;if(finalNodes.length<(closed?3:2)){setPenPoints([]);setPenNodes([]);setPenHandlePreview(null);return;}const layer=getTargetLayer();if(!layer){setPenPoints([]);setPenNodes([]);setPenHandlePreview(null);return;}const segments:import('./core/model').PathSegment[]=[{type:'move',to:0}];for(let i=1;i<finalNodes.length;i++){const previous=finalNodes[i-1],current=finalNodes[i];if(previous.outHandle||current.inHandle)segments.push({type:'cubic',from:i-1,to:i});else segments.push({type:'line',to:i});}if(closed){const last=finalNodes[finalNodes.length-1],first=finalNodes[0];if(last.outHandle||first.inHandle)segments.push({type:'cubic',from:finalNodes.length-1,to:0});}const geometry:import('./core/model').VectorPath={nodes:finalNodes,segments,closed,fillRule:'nonzero'};if(closed&&['pen-photoshop','pen-ps-curvature'].includes(activeTool)){setPenPathSelection({path:geometry,artboardId:artboard.id,inverted:false,active:false});setPixelSelection(null);setPenPoints([]);setPenNodes([]);setPenHandlePreview(null);lastPenClickRef.current=null;return;}const object:EditorObject={id:createId('path'),name:closed?'闭合钢笔路径':'钢笔路径',kind:'path',geometry,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:closed?activeColor:'none',stroke:activeStrokeColor,strokeWidth:2};setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});setPenPoints([]);setPenNodes([]);setPenHandlePreview(null);lastPenClickRef.current=null;};
  const applyPenSelectionAsLayerMask=async()=>{if(!penPathSelection?.active||penPathSelection.artboardId!==artboard.id){window.alert('请先使用 Ctrl+Enter 将闭合钢笔路径转换为选区。');return;}const target=selection.objectIds.map(id=>doc.objects[id]).find((item):item is import('./core/model').RasterObject=>Boolean(item&&item.kind==='image'));if(!target){window.alert('请先在图层面板中选择需要抠图的位图图层。');return;}const source=doc.assets[target.assetId];if(!source?.dataUrl){window.alert('目标图层缺少可读取的原始图像数据。');return;}try{const mask=rasterizePathSelectionMask(source.width,source.height,target,penPathSelection.path,penPathSelection.inverted);const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;const context=canvas.getContext('2d');if(!context)throw new Error('无法创建图层蒙版画布');const image=context.createImageData(source.width,source.height);for(let i=0;i<mask.length;i++){const offset=i*4,value=mask[i];image.data[offset]=value;image.data[offset+1]=value;image.data[offset+2]=value;image.data[offset+3]=255;}context.putImageData(image,0,0);const blob:Blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('图层蒙版 PNG 编码失败')),'image/png'));const reader=new FileReader();const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error??new Error('无法读取图层蒙版'));reader.readAsDataURL(blob);});const assetId=createId('mask');const asset:RasterAsset={id:assetId,mimeType:'image/png',byteLength:blob.size,contentHash:'',storageKey:`embedded:${assetId}`,width:source.width,height:source.height,dataUrl};setHistory({type:'command',command:{type:'raster.mask.update',objectId:target.id,asset}});setActiveLayerId(target.layerId);}catch(error){window.alert('生成图层蒙版失败：'+(error instanceof Error?error.message:String(error)));}};
  const deleteSelectedPixels=async()=>{const target=selection.objectIds.map(id=>doc.objects[id]).find((item):item is import('./core/model').RasterObject=>Boolean(item&&item.kind==='image'));if(!target){window.alert('请先在图层面板中选中需要删除像素的位图图层。');return;}const source=doc.assets[target.assetId];if(!source?.dataUrl){window.alert('当前位图没有可读取的原始像素数据。');return;}if(!penPathSelection?.active&&!pixelSelection){window.alert('请先用闭合钢笔路径按 Ctrl+Enter 建立选区。');return;}try{const activePathSelection=penPathSelection?.active&&penPathSelection.artboardId===artboard.id?penPathSelection:null;if(penPathSelection?.active&&!activePathSelection&&!pixelSelection)throw new Error('当前钢笔选区不属于活动画板，请切换到选区所在画板。');const mask=activePathSelection?rasterizePathSelectionMask(source.width,source.height,target,activePathSelection.path,activePathSelection.inverted):pixelSelection?rasterizeSelectionMask(source.width,source.height,target,pixelSelection):null;if(!mask||mask.length!==source.width*source.height)throw new Error('选区蒙版与位图尺寸不匹配');const image=new Image();image.src=source.dataUrl;await image.decode();const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw new Error('无法创建像素编辑画布');context.drawImage(image,0,0,source.width,source.height);const pixels=context.getImageData(0,0,source.width,source.height);pixels.data.set(eraseRgbaWithSelectionMask(pixels.data,mask));context.putImageData(pixels,0,0);const blob:Blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('透明 PNG 编码失败')),'image/png'));const reader=new FileReader();const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error??new Error('无法读取处理后的图像'));reader.readAsDataURL(blob);});const assetId=createId('raster-delete');const asset:RasterAsset={id:assetId,mimeType:'image/png',byteLength:blob.size,contentHash:'',storageKey:`embedded:${assetId}`,width:source.width,height:source.height,dataUrl};setHistory({type:'command',command:{type:'raster.assets.replace',replacements:[{objectId:target.id,asset}]}});setPixelSelection(null);setPenPathSelection(null);setActiveLayerId(target.layerId);}catch(error){window.alert('删除选区像素失败：'+(error instanceof Error?error.message:String(error)));}};
  const cancelPenPath=()=>{setPenPoints([]);setPenNodes([]);setPenHandlePreview(null);lastPenClickRef.current=null;};
  const finishPolygon=()=>{if(polygonPoints.length<3){setPolygonPoints([]);return;}const layer=getTargetLayer();if(layer){const nodes=polygonPoints.map(anchor=>({anchor,inHandle:null,outHandle:null,kind:'corner' as const}));const object:EditorObject={id:createId('polygon'),name:'多边形',kind:'path',geometry:{nodes,segments:[{type:'move',to:0},...nodes.slice(1).map((_,i)=>({type:'line' as const,to:i+1})),{type:'line',to:0}],closed:true,fillRule:'nonzero'},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:activeColor,stroke:activeStrokeColor,strokeWidth:2};setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});}setPolygonPoints([]);};
  const commitTextEditor=()=>{if(!textEditor||textEditorCommitted.current)return;textEditorCommitted.current=true;const object=doc.objects[textEditor.id];if(object?.kind==='text'){const geometry={...(object.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string;fontWeight?:string;fontStyle?:string}),text:textEditor.value,fontSize:textEditor.fontSize,fontFamily:textEditor.fontFamily,fontWeight:textEditor.fontWeight,fontStyle:textEditor.fontStyle};setHistory({type:'command',command:{type:'object.update',id:textEditor.id,patch:{name:textEditor.value.trim()?textEditor.value.slice(0,24):'新建文字',geometry,fill:textEditor.color}}});}setTextEditor(null);};
  const cancelTextEditor=()=>{if(textEditor){setHistory({type:'command',command:{type:'object.delete',ids:[textEditor.id]}});setSelection(emptySelection());}textEditorCommitted.current=true;setTextEditor(null);};
  const applySelectionAffine=(operation:import('./core/model').Matrix)=>{if(!selectionBounds||!selection.objectIds.length)return;const cx=(selectionBounds.minX+selectionBounds.maxX)/2,cy=(selectionBounds.minY+selectionBounds.maxY)/2;const around=multiplyMatrices([1,0,0,1,cx,cy],multiplyMatrices(operation,[1,0,0,1,-cx,-cy]));const worldProjective=affineToProjective(around);const transforms=selection.objectIds.map(id=>({id,matrix:multiplyProjective(worldProjective,doc.objects[id].projectiveTransform??identityProjective())}));setHistory({type:'command',command:{type:'object.projective.batch',transforms}});};
  const nudge=(dx:number,dy:number)=>applySelectionAffine([1,0,0,1,dx,dy]);
  const rotateSelection=(degrees:number)=>{const radians=degrees*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);applySelectionAffine([c,s,-s,c,0,0]);};
  const scaleSelection=(sx:number,sy:number)=>applySelectionAffine([sx,0,0,sy,0,0]);
  const deleteSelection=()=>{if(selection.objectIds.length){setHistory({type:'command',command:{type:'object.delete',ids:selection.objectIds}});setSelection(emptySelection());}};
  const copySelection=()=>{const copied=selection.objectIds.map(id=>doc.objects[id]).filter((item):item is EditorObject=>Boolean(item));setClipboardObjects(copied.map(item=>structuredClone(item)));};
  const pasteClipboard=()=>{if(!clipboardObjects.length)return;const targetLayer=getTargetLayer();if(!targetLayer){window.alert('当前画板没有可编辑图层');return;}const added:Id[]=[];for(const source of clipboardObjects){const clone=structuredClone(source);clone.id=createId('object');clone.name=`${source.name} 副本`;clone.layerId=targetLayer.id;clone.transform=[source.transform[0],source.transform[1],source.transform[2],source.transform[3],source.transform[4]+24,source.transform[5]+24];setHistory({type:'command',command:{type:'object.add',object:clone}});added.push(clone.id);}setSelection({objectIds:added,activeObjectId:added.at(-1)??null,artboardId:artboard.id});};
  const duplicateSelection=()=>{copySelection();const selected=selection.objectIds.map(id=>doc.objects[id]).filter((item):item is EditorObject=>Boolean(item));const added:Id[]=[];for(const source of selected){const clone=structuredClone(source);clone.id=createId('object');clone.name=`${source.name} 副本`;clone.transform=[source.transform[0],source.transform[1],source.transform[2],source.transform[3],source.transform[4]+24,source.transform[5]+24];setHistory({type:'command',command:{type:'object.add',object:clone}});added.push(clone.id);}setSelection({objectIds:added,activeObjectId:added.at(-1)??null,artboardId:artboard.id});};
  const cutSelection=()=>{copySelection();deleteSelection();};
  const importSvgFile=async(file:File)=>{try{const source=await file.text();const result=importSvgText(source,file.name);const native=await invoke<{warnings:string[];importedObjects:number}>('import_svg_to_native_document_v3',{source,fileName:file.name});const warnings=Array.from(new Set([...native.warnings,...result.warnings]));setHistory({type:'replace',document:result.document});setActiveArtboardId(null);setSelection(emptySelection());if(warnings.length)window.alert(`SVG 已导入；YGS3 原生解析与画布兼容层报告以下限制：\n\n${warnings.join('\\n')}`);}catch(error){window.alert(`SVG 导入失败：${error instanceof Error?error.message:String(error)}`);}};
  const newDocument=()=>setShowNewDocDialog(true);
  const createNewDocument=()=>{if(!Number.isFinite(newDocWidth)||!Number.isFinite(newDocHeight)||!Number.isFinite(newDocDpi)||newDocWidth<1||newDocHeight<1||newDocDpi<1)return;const widthMm=newDocUnits==='mm'?newDocWidth:newDocUnits==='cm'?newDocWidth*10:newDocUnits==='in'?newDocWidth*25.4:newDocWidth*25.4/newDocDpi;const heightMm=newDocUnits==='mm'?newDocHeight:newDocUnits==='cm'?newDocHeight*10:newDocUnits==='in'?newDocHeight*25.4:newDocHeight*25.4/newDocDpi;const width=Math.max(1,Math.round(widthMm*newDocDpi/25.4)),height=Math.max(1,Math.round(heightMm*newDocDpi/25.4));const next=createDocument(newDocName.trim()||'未命名设计',width,height);next.units=newDocUnits;next.resolutionDpi=newDocDpi;next.colorMode=newDocColor;next.artboards[0].background=newDocBackground==='transparent'?'transparent':newDocBackground==='black'?'#000000':newDocBackground==='custom'?newDocCustomBackground:'#ffffff';next.documentSetup={applicationMode:newDocMode,presetCategory:newDocCategory,orientation:newDocOrientation,bitDepth:newDocBitDepth,pixelAspectRatio:newDocPixelAspect,pixelAspectCustom:newDocPixelAspect==='custom'?newDocPixelAspectCustom:undefined,colorProfileName:newDocProfile,artboardColumns:newDocArtboardColumns,artboardSpacing:newDocArtboardSpacing,bleedMm:newDocBleed,rasterEffectsPpi:newDocRasterPpi,previewMode:newDocPreviewMode,alignNewObjectsToPixelGrid:newDocPixelGrid};const gap=newDocArtboardSpacing;for(let i=1;i<newDocArtboards;i++){const layerId=createId('layer'),boardId=createId('artboard'),column=i%newDocArtboardColumns,row=Math.floor(i/newDocArtboardColumns);next.artboards.push({id:boardId,name:`画板 ${i+1}`,x:column*(width+gap),y:row*(height+gap),width,height,background:next.artboards[0].background,layerIds:[layerId]});next.layers.push({id:layerId,name:'图层 1',visible:true,locked:false,opacity:1,objectIds:[],parentId:null,blendMode:'normal',kind:'vector'});}if(newDocMode==='illustration'){next.packaging=undefined;}addDocumentTab(next);setShowNewDocDialog(false);};
  const resizeArtboard=()=>{const width=Number(window.prompt('画布宽度（px）',String(artboard.width)));if(!Number.isFinite(width)||width<1)return;const height=Number(window.prompt('画布高度（px）',String(artboard.height)));if(!Number.isFinite(height)||height<1)return;setHistory({type:'command',command:{type:'artboard.resize',id:artboard.id,width:Math.round(width),height:Math.round(height)}});};
  const buildSvg=(onlyLayerId?:string)=>{const esc=(v:string)=>v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');const wrapProjective=(node:string,object:EditorObject)=>object.projectiveTransform&&!projectiveIdentity(object.projectiveTransform)?`<g style="transform:${projectiveToCssMatrix3d(object.projectiveTransform)};transform-origin:0 0;transform-box:view-box">${node}</g>`:node;const nodes:string[]=[],maskDefs:string[]=[];for(const layerId of (onlyLayerId?[onlyLayerId]:artboard.layerIds)){for(const object of objects.filter(o=>o.layerId===layerId&&o.visible)){if(object.kind==='image'){const asset=doc.assets[object.assetId];if(asset?.dataUrl){let maskAttribute='';if(object.maskAssetId){const maskAsset=doc.assets[object.maskAssetId];const layer=doc.layers.find(item=>item.id===object.layerId);const maskMeta=layer?.psd?.userMask;if(maskAsset?.dataUrl&&!maskMeta?.disabled){const maskId=`ygs-mask-${esc(object.id)}`,bounds=maskMeta?.bounds??{left:object.x,top:object.y,right:object.x+maskAsset.width,bottom:object.y+maskAsset.height};const mx=Number(bounds.left),my=Number(bounds.top),mw=Math.max(1,Number(bounds.right)-mx),mh=Math.max(1,Number(bounds.bottom)-my);maskDefs.push(`<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}"><rect x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}" fill="${maskMeta?.defaultColor===0?'black':'white'}"/><image href="${maskAsset.dataUrl}" x="${mx}" y="${my}" width="${mw}" height="${mh}" preserveAspectRatio="none"/></mask>`);maskAttribute=` mask="url(#${maskId})"`;}}nodes.push(wrapProjective(`<image data-object-id="${object.id}" href="${asset.dataUrl}" x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}" transform="matrix(${object.transform.join(' ')})" opacity="${object.opacity}"${maskAttribute}/>`,object));}continue;}const v=object as import('./core/model').VectorObject;const transform=`matrix(${object.transform.join(' ')})`;const paint=`data-object-id="${esc(object.id)}" ${v.spotInkId?`data-spot-ink="${esc(v.spotInkId)}"`:''} fill="${esc(v.fill??'none')}" stroke="${esc(v.stroke??'none')}" stroke-width="${v.strokeWidth}" stroke-linecap="${v.strokeLinecap??'round'}" stroke-linejoin="${v.strokeLinejoin??'round'}" stroke-dasharray="${v.strokeDasharray??''}" stroke-miterlimit="${v.strokeMiterlimit??4}" opacity="${object.opacity}" transform="${transform}"`;if(v.kind==='rect'||v.kind==='ellipse'){const g=v.geometry as {x:number;y:number;width:number;height:number};nodes.push(wrapProjective(v.kind==='rect'?`<rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" ${paint}/>`:`<ellipse cx="${g.x+g.width/2}" cy="${g.y+g.height/2}" rx="${g.width/2}" ry="${g.height/2}" ${paint}/>`,object));}else if(v.kind==='text'){const g=v.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string;fontWeight?:string;fontStyle?:string};nodes.push(wrapProjective(`<text x="${g.x}" y="${g.y}" font-size="${g.fontSize}" letter-spacing="${(g as {letterSpacing?:number}).letterSpacing??0}" font-family="${esc(g.fontFamily)}" font-weight="${g.fontWeight??'400'}" font-style="${g.fontStyle??'normal'}" ${paint}>${esc(g.text)}</text>`,object));}else{const g=v.geometry as import('./core/model').VectorPath;const d=g.segments.map(seg=>{const end=g.nodes[seg.to]?.anchor;if(!end)return '';if(seg.type==='move')return `M ${end.x} ${end.y}`;if(seg.type==='line')return `L ${end.x} ${end.y}`;if(seg.type==='quadratic'&&seg.control)return `Q ${seg.control.x} ${seg.control.y} ${end.x} ${end.y}`;if(seg.type==='cubic'&&seg.from!==undefined){const a=g.nodes[seg.from],c1=a.outHandle??a.anchor,c2=g.nodes[seg.to].inHandle??end;return `C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;}return '';}).join(' ')+(g.closed?' Z':'');nodes.push(wrapProjective(`<path d="${d}" ${paint} fill-rule="${g.fillRule}"/>`,object));}}}const svg=`<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${artboard.width}" height="${artboard.height}" viewBox="0 0 ${artboard.width} ${artboard.height}"><rect width="100%" height="100%" fill="${onlyLayerId?'none':artboard.background==='transparent'?'none':artboard.background}"/><defs>${maskDefs.join('')}</defs>${nodes.join('')}</svg>`;return svg;};
  const saveExportBlob=async(name:string,blob:Blob)=>{
    const extension=name.split('.').pop()?.toLowerCase()||'bin';
    const fileName=name.replace(/\\.[^.]+$/,'');
    const bytes=Array.from(new Uint8Array(await blob.arrayBuffer()));
    const saved=await invoke<string|null>('save_export_file',{fileName,extension,bytes});
    if(saved) window.alert(`文件已保存：\\n${saved}`);
  };
  const exportSvg=async()=>saveExportBlob(`${doc.name||'untitled'}.svg`,new Blob([buildSvg()],{type:'image/svg+xml;charset=utf-8'}));
  const exportRaster=async(format:'png'|'jpg')=>{try{const svg=buildSvg();const image=new Image();const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));image.onload=()=>{const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(artboard.width));canvas.height=Math.max(1,Math.round(artboard.height));const ctx=canvas.getContext('2d');if(!ctx){URL.revokeObjectURL(url);return;}if(format==='jpg'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);}ctx.drawImage(image,0,0,canvas.width,canvas.height);URL.revokeObjectURL(url);canvas.toBlob(blob=>{if(blob)void saveExportBlob(`${doc.name||'untitled'}.${format}`,blob);},format==='jpg'?'image/jpeg':'image/png',0.92);};image.onerror=()=>{URL.revokeObjectURL(url);window.alert('位图导出失败：无法渲染当前 SVG。');};image.src=url;}catch(error){window.alert(`导出失败：${String(error)}`);}};
  const exportPdf=async()=>{try{const canvas=compositeCanvas(await renderSvgCanvas(buildSvg(),artboard.width,artboard.height));const blob=await encodeRasterPdf(canvas);await saveExportBlob(`${doc.name||'untitled'}.pdf`,blob);}catch(error){window.alert(`PDF 导出失败：${error instanceof Error?error.message:String(error)}`);}};
  const exportPsd=async()=>{
    try{
      const makeLayer=async(layer:import('./core/model').Layer):Promise<any>=>{
        const children=doc.layers.filter(item=>item.parentId===layer.id);
        const base={name:layer.name,opacity:layer.opacity,hidden:!layer.visible,blendMode:layer.blendMode as any};
        if(children.length)return {...base,children:await Promise.all(children.map(makeLayer))};
        const canvas=await renderSvgCanvas(buildSvg(layer.id),artboard.width,artboard.height);
        return {...base,canvas,left:0,top:0};
      };
      const roots=doc.layers.filter(layer=>artboard.layerIds.includes(layer.id)&&!layer.parentId);
      const children=await Promise.all(roots.map(makeLayer));
      const buffer=writePsd({width:Math.round(artboard.width),height:Math.round(artboard.height),children});
      await saveExportBlob(`${doc.name||'untitled'}.psd`,new Blob([buffer],{type:'image/vnd.adobe.photoshop'}));
      window.alert('已导出带独立图层/图层组的 PSD。当前 YGS 矢量对象会栅格化到对应 PSD 图层；文字编辑属性、智能对象、调整层参数和部分特殊图层效果不会原样转换。');
    }catch(error){window.alert(`PSD 图层导出失败：${error instanceof Error?error.message:String(error)}`);}
  };
  const exportEps=async()=>{try{const canvas=compositeCanvas(await renderSvgCanvas(buildSvg(),artboard.width,artboard.height));await saveExportBlob(`${doc.name||'untitled'}.eps`,encodeRasterEps(canvas));window.alert('EPS 已导出。当前 EPS 使用嵌入式 RGB 位图，适用于版面置入和预览，不是可编辑矢量 PostScript。');}catch(error){window.alert(`EPS 导出失败：${error instanceof Error?error.message:String(error)}`);}};
  const addRasterBlob=async(blob:Blob,name:string)=>{const bitmap=await createImageBitmap(blob);const reader=new FileReader();const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});const layer=getTargetLayer();if(!layer){bitmap.close();throw new Error('当前画板没有可编辑图层');}const assetId=createId('asset'),objectId=createId('image');const asset={id:assetId,mimeType:blob.type||'image/png',byteLength:blob.size,contentHash:'',storageKey:`embedded:${assetId}`,width:bitmap.width,height:bitmap.height,dataUrl};const object:EditorObject={id:objectId,name,kind:'image',assetId,x:0,y:0,width:bitmap.width,height:bitmap.height,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id};bitmap.close();setHistory({type:'replace',document:{...doc,assets:{...doc.assets,[assetId]:asset},objects:{...doc.objects,[object.id]:object},layers:doc.layers.map(l=>l.id===layer.id?{...l,objectIds:[...new Set([...l.objectIds,object.id])]}:l)}});setSelection({objectIds:[objectId],activeObjectId:objectId,artboardId:artboard.id});};
  const importPdfFile=async(file:File)=>{const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;const bytes=new Uint8Array(await file.arrayBuffer());const pdf=await pdfjs.getDocument({data:bytes,disableFontFace:false,useSystemFonts:true,isEvalSupported:false}).promise;const page=await pdf.getPage(1);const viewport=page.getViewport({scale:1.5});const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);const ctx=canvas.getContext('2d');if(!ctx)throw new Error('无法创建 PDF 页面画布');await page.render({canvasContext:ctx,viewport}).promise;const blob=await canvasBlob(canvas,'image/png');await addRasterBlob(blob,`${file.name} · 第 1 页`);if(pdf.numPages>1)window.alert(`PDF 共 ${pdf.numPages} 页，当前导入第 1 页作为位图对象。需要逐页导入时请分别选择页面。`);};
  const importPsdFile=async(file:File)=>{
    let decodedPsd: Awaited<ReturnType<typeof readPsdInWorker>> | null = null;
    try {
    const psd=await readPsdInWorker(file);
    decodedPsd = psd;
    if(!psd.width||!psd.height||psd.width>10000||psd.height>10000||psd.width*psd.height>100000000)throw new Error('PSD 文档尺寸无效或超过 10000 × 10000 / 1 亿像素安全上限');
    const sourceLayers=psd.children??[];
    const audit=auditPsdLayerTree(sourceLayers);
    const next=createDocument(file.name.replace(/\\.psd$/i,''),psd.width,psd.height);
    const board=next.artboards[0];board.background='transparent';board.layerIds=[];
    next.layers=[];next.objects={};next.assets={};
    const sourceDataUrl:string|null=file.size<=16*1024*1024?await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);}):null;
    let processedLayerCount=0;
    const addLayer=async(source:any,parentId:string|null):Promise<void>=>{
      processedLayerCount++;
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      const id=createId('psd-layer'),hasChildren=Array.isArray(source.children),children=hasChildren?source.children:[];
      const sourceBitmap=source.__ygsBitmap as ImageBitmap|undefined;
      const isText=Boolean(source.text&&typeof source.text.text==='string');
      const hasPixels=!hasChildren&&!isText&&Boolean(sourceBitmap&&sourceBitmap.width&&sourceBitmap.height);
      const isAdjustment=Boolean(source.adjustment||source.adjustmentLayer);
      const mask=source.mask??source.realMask??null;
      const sourceBounds={left:Number(source.left??0),top:Number(source.top??0),right:Number(source.right??source.left??0),bottom:Number(source.bottom??source.top??0)};
      const layer:import('./core/model').Layer={id,name:String(source.name||'未命名图层'),visible:!source.hidden,locked:Boolean(source.transparencyProtected||source.positionProtected||source.compositeProtected),opacity:normalizePsdOpacity(source.opacity),objectIds:[],parentId,blendMode:String(source.blendMode||'normal'),kind:(hasChildren?'group':isAdjustment?'adjustment':isText?'vector':'pixel'),psd:{
        sourceLayerId:Number.isInteger(source.id)?Number(source.id):null,
        sectionType:source.sectionDivider?.type??(hasChildren?'open_folder':'pixel'),
        blendKey:source.blendModeKey??null,clipping:Boolean(source.clipping),
        transparencyProtected:Boolean(source.transparencyProtected),positionProtected:Boolean(source.positionProtected),
        compositeProtected:Boolean(source.compositeProtected),sourceBounds,
        userMask:mask?{bounds:{left:Number(mask.left??source.left??0),top:Number(mask.top??source.top??0),right:Number(mask.right??source.right??0),bottom:Number(mask.bottom??source.bottom??0)},
          defaultColor:Number(mask.defaultColor??0),disabled:Boolean(mask.disabled),inverted:Boolean(mask.invert??mask.inverted),
          relative:Boolean(mask.relative),density:Number.isFinite(mask.density)?Number(mask.density)/255:null,
          feather:Number.isFinite(mask.feather)?Number(mask.feather):null,channelAssetId:null}:null,
        vectorMask:serializePsdDescriptor(source.vectorMask),effects:serializePsdDescriptor(source.effects),
        textEngineData:typeof source.text?.engineData==='string'?source.text.engineData:null,
        smartObject:serializePsdDescriptor(source.placedLayer??source.smartObject),
        adjustment:serializePsdDescriptor(source.adjustment??source.adjustmentLayer),
        fillData:serializePsdDescriptor(source.fill),
        additionalChannels:[],taggedBlocks:[],unknownData:[],
      }};
      next.layers.push(layer);board.layerIds.push(id);
      if(hasPixels){
        const canvas=bitmapToCanvas(sourceBitmap!);
        const layerWidth=canvas.width,layerHeight=canvas.height;
        let blob:Blob;
        try {
          blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('PSD 图层图像编码失败')),'image/png'));
        } finally {
          // The PNG Blob is independent; release the full RGBA backing store before Base64 conversion.
          canvas.width=0;
          canvas.height=0;
        }
        const reader=new FileReader();
        const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
        const assetId=createId('asset'),objectId=createId('image');
        next.assets[assetId]={id:assetId,mimeType:'image/png',byteLength:blob.size,contentHash:'',storageKey:'embedded:'+assetId,width:layerWidth,height:layerHeight,dataUrl};
        const maskBitmap=((source.mask as any)?.__ygsBitmap??(source.realMask as any)?.__ygsBitmap) as ImageBitmap|undefined;
        let maskAssetId:string|undefined;
        if(maskBitmap&&maskBitmap.width>0&&maskBitmap.height>0){
          const maskCanvas=bitmapToCanvas(maskBitmap);
          const maskContext=maskCanvas.getContext('2d',{willReadFrequently:true});
          if(!maskContext)throw new Error(`PSD 图层“${layer.name}”的蒙版像素无法读取`);
          const maskPixels=maskContext.getImageData(0,0,maskCanvas.width,maskCanvas.height);
          const maskInfo=(source.mask??source.realMask) as any;
          const rawDensity=maskInfo?.userMaskDensity??maskInfo?.density;const density=Number.isFinite(rawDensity)?Math.max(0,Math.min(1,Number(rawDensity)/255)):1;
          for(let p=0;p<maskPixels.data.length;p+=4){
            const luminance=Math.round(maskPixels.data[p]*0.2126+maskPixels.data[p+1]*0.7152+maskPixels.data[p+2]*0.0722);
            const normalized=maskInfo?.invert||maskInfo?.inverted?255-luminance:luminance;
            const value=Math.round(normalized*density+255*(1-density));
            maskPixels.data[p]=maskPixels.data[p+1]=maskPixels.data[p+2]=value;
          }
          maskContext.putImageData(maskPixels,0,0);
          const maskBlob=await new Promise<Blob>((resolve,reject)=>maskCanvas.toBlob(value=>value?resolve(value):reject(new Error('PSD 图层蒙版编码失败')),'image/png'));
          maskCanvas.width=0;maskCanvas.height=0;
          const maskReader=new FileReader();
          const maskDataUrl:string=await new Promise((resolve,reject)=>{maskReader.onload=()=>resolve(String(maskReader.result));maskReader.onerror=()=>reject(maskReader.error);maskReader.readAsDataURL(maskBlob);});
          maskAssetId=createId('asset');
          next.assets[maskAssetId]={id:maskAssetId,mimeType:'image/png',byteLength:maskBlob.size,contentHash:'',storageKey:'embedded:'+maskAssetId,width:maskBitmap.width,height:maskBitmap.height,dataUrl:maskDataUrl};
          if(layer.psd?.userMask)layer.psd.userMask.channelAssetId=maskAssetId;
        }
        const maskDisabled=Boolean((source.mask??source.realMask)?.disabled);
        next.objects[objectId]={id:objectId,name:layer.name,kind:'image',assetId,x:Number(source.left??0),y:Number(source.top??0),width:layerWidth,height:layerHeight,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:id,...(maskAssetId&&!maskDisabled?{maskAssetId}:{})};
        layer.objectIds.push(objectId);
      }
      if(isText){
        const textInfo=source.text as any;
        const style=textInfo.style??textInfo.styleRuns?.[0]?.style??{};
        const fontSize=Number.isFinite(style.fontSize)?Math.max(1,Number(style.fontSize)):16;
        const fontFamily=typeof style.font?.name==='string'&&style.font.name.trim()?style.font.name:'Arial';
        const textObjectId=createId('text');
        const transform=Array.isArray(textInfo.transform)&&textInfo.transform.length===6&&textInfo.transform.every((v:unknown)=>typeof v==='number'&&Number.isFinite(v))
          ?textInfo.transform as [number,number,number,number,number,number]:identityMatrix();
        const fillColor=style.fillColor&&typeof style.fillColor==='object'
          ?(()=>{const color=style.fillColor;const r=Math.max(0,Math.min(255,Math.round(Number(color.r??0))));const g=Math.max(0,Math.min(255,Math.round(Number(color.g??0))));const b=Math.max(0,Math.min(255,Math.round(Number(color.b??0))));return '#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');})()
          :'#000000';
        next.objects[textObjectId]={id:textObjectId,name:layer.name,kind:'text',geometry:{
          x:Number(source.left??textInfo.left??0),y:Number(textInfo.top??source.top??0)+fontSize,
          text:String(textInfo.text),fontSize,fontFamily,fontWeight:style.fauxBold?'bold':'normal',
          fontStyle:style.fauxItalic?'italic':'normal',letterSpacing:Number.isFinite(style.tracking)?Number(style.tracking)/1000:0,
        },fill:fillColor,stroke:null,strokeWidth:0,transform,opacity:1,visible:true,locked:false,layerId:id};
        layer.objectIds.push(textObjectId);
      }
      for(const child of children)await addLayer(child,id);
    };
    if(sourceLayers.length){
      for(const source of sourceLayers)await addLayer(source,null);
    }else if(psd.__ygsBitmap){
      await addLayer({name:'背景（合并图像）',__ygsBitmap:psd.__ygsBitmap,left:0,top:0,right:psd.width,bottom:psd.height,opacity:255},null);
    }
    next.sourceFiles=sourceDataUrl?[{id:createId('source'),name:file.name,mimeType:'image/vnd.adobe.photoshop',dataUrl:sourceDataUrl,byteLength:file.size}]:[];
    next.metadata.modifiedAt=new Date().toISOString();
    setHistory({type:'replace',document:next});setActiveArtboardId(board.id);setSelection(emptySelection());
    const warnings=[...audit.warnings];
    const flattenedFallback=Boolean((psd as any).__ygsFlattenedFallback);
    if(flattenedFallback)warnings.unshift('内存安全保护：该 PSD 的完整分层像素解码超过当前安全预算，本次已回退为合并预览单图层打开；原 PSD 图层未导入，不能将本次结果视为分层可编辑导入。请保留原始 PSD 文件。');
    if(!sourceDataUrl)warnings.push('原始 PSD 大于 16 MB：为避免将整份 PSD 再复制为 Base64 导致内存暴涨，本次不在 YGS 文档内嵌入原始 PSD 文件。请保留原始 PSD 备份。');
    if(Number((psd as any).bitsPerChannel??8)>8)warnings.push('该 PSD 为高于 8 位/通道的文件；当前画布导入路径使用浏览器 RGBA 画布，像素精度会降为 8 位/通道。');
    if(!sourceLayers.length&&!psd.__ygsBitmap)warnings.push('该 PSD 未提供可读取的图层或合并预览，已创建空白文档；请勿将其视为成功导入。');
    const summary=flattenedFallback?'PSD 合并预览已打开：本次使用单张合并图像，没有导入原始分层结构。':`PSD 图层导入完成：${audit.total} 层，其中图层组 ${audit.groups} 个、像素图层 ${audit.pixelLayers} 个、调整图层 ${audit.adjustmentLayers} 个。${sourceDataUrl?'原始 PSD 已嵌入 YGS 文档。':'原始 PSD 未嵌入 YGS 文档。'}`;
    window.alert([summary,...warnings].join('\\n'));
    } finally {
      if (decodedPsd) releasePsdBitmaps(decodedPsd);
    }
  };
  const importAnyFile=async(file:File)=>{const ext=file.name.split('.').pop()?.toLowerCase();try{if(ext==='ygs3'){await openNativeYgs3Document(file);return;}if(ext==='ygs'){await openDocument(file);return;}if(ext==='svg'||file.type==='image/svg+xml'){await importSvgFile(file);return;}if(ext==='psd'){await importPsdFile(file);return;}if(ext==='pdf'){await importPdfFile(file);return;}if(ext==='cdr'){const bytes=Array.from(new Uint8Array(await file.arrayBuffer()));await openImportedCdrAsNativeTab(file,bytes);return;}if(['ai','eps'].includes(ext||'')){const source=await file.text();if(source.includes('<svg')||source.includes('<svg:svg')){const result=importSvgText(source,file.name);setHistory({type:'replace',document:result.document});setActiveArtboardId(null);setSelection(emptySelection());if(result.warnings.length)window.alert(`已按 SVG 兼容内容导入：
${result.warnings.join('\n')}`);return;}if(ext==='ai'&&source.startsWith('%PDF-')){await importPdfFile(file);return;}throw new Error(`${ext?.toUpperCase()} 文件不包含可识别的 SVG 兼容内容${ext==='ai'?' 或 PDF 兼容数据':''}。普通 EPS/非 PDF 兼容 AI 需要专用转换器；请先在原软件导出 SVG、PDF 或 PNG。`);}if(['png','jpg','jpeg','webp','gif','bmp'].includes(ext||'')||file.type.startsWith('image/')){await addRasterBlob(file,file.name);return;}throw new Error(`暂不支持直接导入 .${ext||'未知'} 文件`);}catch(error){window.alert(`文件导入失败：${error instanceof Error?error.message:String(error)}`);}};

  const addTextObject=()=>{const text=window.prompt('输入文字内容','新建文字');if(!text)return;const layer=getTargetLayer();if(!layer)return;const object:EditorObject={id:createId('object'),name:text.slice(0,24),kind:'text',geometry:{x:80,y:120,text,fontSize,fontFamily,fontWeight,fontStyle},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:activeColor,stroke:null,strokeWidth:1};setHistory({type:'command',command:{type:'object.add',object}});};
  const createPackagingDocument = () => {
    const template = packagingTemplates.find(item => item.id === packagingTemplateId);
    if (!template) return;
    const pxPerCm = 300 / 2.54;
    const width = Math.round((template.widthCm + packagingBleed / 5) * pxPerCm);
    const height = Math.round((template.heightCm + packagingBleed / 5) * pxPerCm);
    const next = createDocument(`包装设计-${template.capacity ?? template.id}`, width, height);
    next.units = 'px';
    // 包装印刷模板默认采用 CMYK；未加载印厂 ICC 前不伪造具体输出配置文件。
    next.colorMode = 'CMYK';
    next.resolutionDpi = 300;
    next.documentSetup = {
      applicationMode: 'illustration',
      presetCategory: 'Print',
      orientation: width >= height ? 'landscape' : 'portrait',
      bitDepth: 8,
      pixelAspectRatio: 'square',
      colorProfileName: '待指定印厂 CMYK ICC/ICM',
      artboardColumns: 1,
      artboardSpacing: 0,
      bleedMm: { top: packagingBleed, right: packagingBleed, bottom: packagingBleed, left: packagingBleed },
      rasterEffectsPpi: 300,
      previewMode: 'default',
      alignNewObjectsToPixelGrid: false,
    };
    next.packaging = { bagType: template.bagType, capacity: template.capacity, widthCm: template.widthCm, heightCm: template.heightCm, leftMFoldCm: template.leftMFoldCm, rightMFoldCm: template.rightMFoldCm, bleedMm: packagingBleed };
    next.artboards[0].name = '包装正面展开稿';
    next.artboards[0].background = '#ffffff';
    setHistory({ type: 'replace', document: next }); setActiveArtboardId(next.artboards[0].id);
    setSelection({ objectIds: [], activeObjectId: null, artboardId: next.artboards[0].id });
    setViewport(defaultViewport()); setShowPackagingDialog(false);
  };
  const addAiImageAsLayer = async (blob: Blob) => {
    try {
      const bitmap = await createImageBitmap(blob);
      const reader = new FileReader();
      const dataUrl: string = await new Promise((resolve, reject) => { reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
      const assetId = createId('asset'), layerId = createId('layer'), objectId = createId('image');
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      const contentHash = Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('');
      const layer = { id: layerId, name: 'AI 生成结果', visible: true, locked: false, opacity: 1, objectIds: [], parentId: null, blendMode: 'normal', kind: 'pixel' as const };
      const asset = { id: assetId, mimeType: blob.type || 'image/png', byteLength: blob.size, contentHash, storageKey: `embedded:${assetId}`, width: bitmap.width, height: bitmap.height, dataUrl };
      const imageObject: EditorObject = { id: objectId, name: 'AI 图像结果', kind: 'image', assetId, x: 0, y: 0, width: bitmap.width, height: bitmap.height, transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId };
      bitmap.close();
      setHistory({ type: 'command', command: { type: 'ai.result.add', artboardId: artboard.id, layer, asset, object: imageObject } });
      setSelection({ objectIds: [objectId], activeObjectId: objectId, artboardId: artboard.id });
      setShowAiWorkspace(false);
    } catch (error) { window.alert(`无法将 AI 结果加入文档：${error instanceof Error ? error.message : String(error)}`); }
  };
  const toggleAllGuidesLocked = () => {
    const nextLocked = !(doc.guides ?? []).every(guide => guide.locked);
    for (const guide of doc.guides ?? []) setHistory({type:'command',command:{type:'guide.update',id:guide.id,patch:{locked:nextLocked}}});
    setGuidesLocked(nextLocked);
  };
  const deleteSelectedGuide = () => { if (!selectedGuideId) return; setHistory({type:'command',command:{type:'guide.delete',id:selectedGuideId}}); setSelectedGuideId(null); };
  const clearArtboardGuides = () => { for (const guide of doc.guides ?? []) if (guide.scope !== 'canvas' && (guide.artboardId === artboard.id || !guide.artboardId)) setHistory({type:'command',command:{type:'guide.delete',id:guide.id}}); setSelectedGuideId(null); };
  const clearCanvasGuides = () => { for (const guide of doc.guides ?? []) if (guide.scope === 'canvas') setHistory({type:'command',command:{type:'guide.delete',id:guide.id}}); setSelectedGuideId(null); };
  const addGuidesFromSelection = () => {
    if (!selection.objectIds.length) { window.alert('请先选择一个或多个形状对象。'); return; }
    const bounds = selection.objectIds.map(id => doc.objects[id]).filter((object): object is EditorObject => Boolean(object)).map(getObjectBounds).filter((value): value is NonNullable<typeof value> => Boolean(value));
    if (!bounds.length) return;
    for (const b of bounds) for (const item of [{axis:'x' as const,position:b.minX},{axis:'x' as const,position:b.maxX},{axis:'y' as const,position:b.minY},{axis:'y' as const,position:b.maxY}]) setHistory({type:'command',command:{type:'guide.add',guide:{id:createId('guide'),axis:item.axis,position:item.position,artboardId:artboard.id,scope:'artboard'}}});
    setShowGuides(true); setRightPanelMode('guides');
  };
  const addGuide = (axis: 'x'|'y') => {
    if (guidesLocked) { window.alert('参考线已锁定，请先在“视图 → 参考线”中取消锁定。'); return; }
    setGuideScope('artboard');setGuideOrientation(axis==='x'?'vertical':'horizontal');setGuidePosition(String(Math.round((axis==='x'?artboard.width:artboard.height)/2)));setGuideUnit('px');setNewGuideOpen(true);
  };
  const confirmNewGuide=()=>{if(guidesLocked){window.alert('参考线已锁定，请先取消锁定。');return;}const value=Number(guidePosition.trim());if(!Number.isFinite(value)){window.alert('请输入有效的参考线位置。');return;}const extent=guideOrientation==='vertical'?artboard.width:artboard.height;const origin=guideOrientation==='vertical'?artboard.x:artboard.y;const dpi=Number.isFinite(doc.resolutionDpi)&&doc.resolutionDpi>0?doc.resolutionDpi:300;const raw=guideUnit==='px'?value:guideUnit==='mm'?value*dpi/25.4:guideUnit==='cm'?value*dpi/2.54:guideUnit==='in'?value*dpi:guideUnit==='pt'?value*dpi/72:extent*value/100;const px=raw+(guideScope==='canvas'&&guideUnit==='%'?origin:0);if(guideScope==='artboard'&&(px<0||px>extent)){window.alert('参考线位置超出当前画板范围。');return;}setHistory({type:'command',command:{type:'guide.add',guide:{id:createId('guide'),axis:guideOrientation==='vertical'?'x':'y',position:px,color:guideColor,artboardId:guideScope==='artboard'?artboard.id:null,scope:guideScope}}});setShowGuides(true);setNewGuideOpen(false);};
  const beginAppearancePick=()=>{setFillEditorOpen(false);setAppearanceSource(null);setActiveTool('appearance-eyedropper');};
  const addGuideLayout = () => {
    if (guidesLocked) { window.alert('参考线已锁定，请先取消锁定。'); return; }
    const raw = window.prompt('输入参考线数量（水平和垂直各自创建），例如 3', '3');
    if (raw === null) return;
    const count = Math.min(50, Math.max(1, Math.round(Number(raw) || 1)));
    const guides = Array.from({length:count},(_,i)=>[
      {id:createId('guide'),axis:'x' as const,position:artboard.width*(i+1)/(count+1),artboardId:artboard.id,scope:'artboard' as const},
      {id:createId('guide'),axis:'y' as const,position:artboard.height*(i+1)/(count+1),artboardId:artboard.id,scope:'artboard' as const}
    ]).flat();
    for (const guide of guides) setHistory({type:'command',command:{type:'guide.add',guide}});
  };
  const refreshFindMatches = (query = findQuery) => {
    const matches = findInDocument(doc, { query, caseSensitive: findCaseSensitive, wholeWord: findWholeWord, includeNames: findIncludeNames, includeText: findIncludeText });
    setFindMatches(matches);
    return matches;
  };
  const navigateFind = (direction: 1 | -1) => {
    if (!findQuery.trim()) return;
    const matches = refreshFindMatches();
    if (!matches.length) { setFindIndex(-1); return; }
    const nextIndex = findIndex < 0 ? (direction === 1 ? 0 : matches.length - 1) : (findIndex + direction + matches.length) % matches.length;
    setFindIndex(nextIndex);
    const match = matches[nextIndex];
    const object = doc.objects[match.objectId];
    if (!object) return;
    const board = doc.artboards.find(item => item.layerIds.includes(object.layerId));
    if (board) setActiveArtboardId(board.id);
    setSelection({ objectIds: [match.objectId], activeObjectId: match.objectId, artboardId: board?.id ?? null });
    setRightOpen(true);
  };
  const openFind = (replace = false) => { setFindOpen(true); setFindIndex(-1); if (replace) setFindReplacement(''); };
  const replaceCurrentMatch = () => {
    if (!findQuery.trim()) return;
    const matches = refreshFindMatches();
    const index = findIndex < 0 ? 0 : findIndex;
    const match = matches[index];
    if (!match) return;
    const focusedDocument = { ...doc, objects: { [match.objectId]: doc.objects[match.objectId] } };
    const result = replaceInDocument(focusedDocument, { query: findQuery, replacement: findReplacement, caseSensitive: findCaseSensitive, wholeWord: findWholeWord, includeNames: match.field === 'name', includeText: match.field === 'text', all: false });
    const changed = result.document.objects[match.objectId];
    if (result.replacements && changed) {
      setHistory({ type: 'command', command: { type: 'object.update', id: match.objectId, patch: changed } });
      setFindIndex(-1);
      refreshFindMatches();
    }
  };
  const replaceAllMatches = () => {
    if (!findQuery.trim()) return;
    const result = replaceInDocument(doc, { query: findQuery, replacement: findReplacement, caseSensitive: findCaseSensitive, wholeWord: findWholeWord, includeNames: findIncludeNames, includeText: findIncludeText, all: true });
    if (!result.replacements) { window.alert('没有找到可替换的内容。'); return; }
    const patches = Object.values(result.document.objects).flatMap(object => JSON.stringify(doc.objects[object.id]) === JSON.stringify(object) ? [] : [{ id: object.id, patch: object }]);
    if (patches.length) setHistory({ type: 'command', command: { type: 'object.update.batch', patches } });
    setFindMatches([]); setFindIndex(-1);
    window.alert(`已全部替换 ${result.replacements} 处，可使用 Ctrl+Z 撤销。`);
  };
  const addLayer = () => {
    const layer = { id: createId('layer'), name: `图层 ${doc.layers.length + 1}`, visible: true, locked: false, opacity: 1, objectIds: [], parentId: null, blendMode: 'normal', kind: 'vector' as const };
    setHistory({ type: 'command', command: { type: 'layer.add', layer, artboardId: artboard.id } });
    setActiveLayerId(layer.id);
  };
  const updateActiveLayer=(patch:Partial<import('./core/model').Layer>)=>{if(activeLayer)setHistory({type:'command',command:{type:'layer.update',id:activeLayer.id,patch}});};
  const addLayerGroup=()=>{const layer={id:createId('group'),name:'新建组',visible:true,locked:false,opacity:1,objectIds:[],parentId:null,blendMode:'normal',kind:'group' as const};setHistory({type:'command',command:{type:'layer.add',layer,artboardId:artboard.id}});setActiveLayerId(layer.id);};
  const deleteActiveLayer=()=>{if(!activeLayer)return;if(artboardLayers.length<=1){window.alert('每个画板至少保留一个图层。');return;}if(activeLayer.objectIds.length&&!window.confirm(`删除“${activeLayer.name}”及其内容？`))return;setHistory({type:'command',command:{type:'layer.delete',id:activeLayer.id}});setActiveLayerId(null);};
  const applyBoolean=(op:'union'|'subtract'|'intersect'|'exclude')=>{if(selection.objectIds.length!==2){window.alert('路径布尔运算需要恰好选择两个对象');return;}const [a,b]=selection.objectIds.map(id=>doc.objects[id]);if(!a||!b||a.kind==='image'||b.kind==='image'){window.alert('请选择两个矢量对象');return;}try{const geometry=booleanPath(a as import('./core/model').VectorObject,b as import('./core/model').VectorObject,op);const layer=doc.layers.find(item=>item.id===a.layerId);if(!layer) return;const result:EditorObject={id:createId('boolean'),name:`路径${({union:'联合',subtract:'减去',intersect:'相交',exclude:'排除'} as const)[op]}`,kind:'path',geometry,transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:(a as import('./core/model').VectorObject).fill??activeColor,stroke:null,strokeWidth:0};setHistory({type:'command',command:{type:'object.add',object:result}});setHistory({type:'command',command:{type:'object.delete',ids:[a.id,b.id]}});setSelection({objectIds:[result.id],activeObjectId:result.id,artboardId:artboard.id});}catch(error){window.alert(`路径布尔运算失败：${error instanceof Error?error.message:String(error)}`);}};
  const applySelectedRasterPixels=async(label:string,processor:(image:RgbaPixels)=>RgbaPixels)=>{
    const targets=selectedObjects.filter((object):object is Extract<EditorObject,{kind:'image'}>=>object.kind==='image');
    if(!targets.length){window.alert(`请先选择一个或多个位图对象，再执行${label}。`);return false;}
    try{
      const replacements:Array<{objectId:string;asset:RasterAsset}>=[];
      for(const object of targets){
        const source=doc.assets[object.assetId];
        if(!source?.dataUrl)throw new Error(`位图“${object.name}”没有可编辑的嵌入式像素数据。`);
        const bitmap=await createImageBitmap(await (await fetch(source.dataUrl)).blob());
        if(bitmap.width*bitmap.height>40000000){bitmap.close();throw new Error('单张位图超过 4000 万像素处理上限。');}
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
        const context=canvas.getContext('2d',{willReadFrequently:true});
        if(!context){bitmap.close();throw new Error('无法创建位图处理上下文。');}
        context.drawImage(bitmap,0,0);bitmap.close();
        const pixels=context.getImageData(0,0,canvas.width,canvas.height);
        let processed=processor({width:canvas.width,height:canvas.height,data:pixels.data});
        if(pixelSelection&&label!=='图像大小 / 位图重采样'&&processed.width===canvas.width&&processed.height===canvas.height){
          const hardMask=rasterizeSelectionMask(canvas.width,canvas.height,object,pixelSelection);
          const softMask=featherSelectionMask(hardMask,canvas.width,canvas.height,pixelSelectionFeatherRadius);
          processed={...processed,data:blendRgbaWithSelectionMask(pixels.data,processed.data,softMask)};
        }
        context.putImageData(new ImageData(processed.data,processed.width,processed.height),0,0);
        const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('位图编码失败。')),source.mimeType==='image/jpeg'?'image/jpeg':'image/png',0.94));
        const reader=new FileReader();
        const dataUrl:string=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error??new Error('无法读取处理后的位图。'));reader.readAsDataURL(blob);});
        const assetId=createId('asset');
        replacements.push({objectId:object.id,asset:{...source,id:assetId,mimeType:blob.type||'image/png',byteLength:blob.size,contentHash:'',storageKey:`embedded:${assetId}`,width:processed.width,height:processed.height,dataUrl}});
      }
      setHistory({type:'command',command:{type:'raster.assets.replace',replacements}});
      return true;
    }catch(error){window.alert(`${label}失败：${error instanceof Error?error.message:String(error)}`);return false;}
  };
  const commitDocumentImageSize=(options:DocumentImageSizeOptions)=>{
    try{
      const resized=applyDocumentImageSize(doc,options);
      setHistory({type:'replace',document:resized});
      setDocumentImageSizeOpen(false);
    }catch(error){window.alert(`文档图像大小调整失败：${error instanceof Error?error.message:String(error)}`);}
  };
  const openRasterAdjustment=(mode:RasterAdjustmentSettings['kind'])=>{
    const targets=selectedObjects.filter((object):object is Extract<EditorObject,{kind:'image'}>=>object.kind==='image');
    if(!targets.length){window.alert('请先选择位图对象。');return;}
    if(mode==='resize'&&targets.length!==1){window.alert('图像大小目前一次处理一个位图，请只选择一个位图对象。');return;}
    const asset=doc.assets[targets[0].assetId];
    if(!asset?.dataUrl){window.alert('所选位图没有可编辑的嵌入式像素数据。');return;}
    const selectionMask=pixelSelection?rasterizeSelectionMask(asset.width,asset.height,targets[0],pixelSelection):undefined;
    setRasterDialog({mode,sourceUrl:asset.dataUrl,width:asset.width,height:asset.height,selectionMask});
  };
  const applyRasterAdjustment=async(settings:RasterAdjustmentSettings)=>{
    if(settings.kind==='feather'&&pixelSelection){
      setPixelSelectionFeatherRadius(settings.radius);
      setRasterDialog(null);
      return;
    }
    let processor:(image:RgbaPixels)=>RgbaPixels;
    let label:string;
    if(settings.kind==='levels'){
      processor=image=>applyLevelsRgba(image,settings);
      label='色阶';
    }else if(settings.kind==='curves'){
      processor=image=>applyCurvesRgba(image,settings.channel==='rgb'?{rgb:settings.points}:{[settings.channel]:settings.points});
      label='曲线';
    }else if(settings.kind==='feather'){
      processor=image=>featherAlphaRgba(image,settings.radius);
      label='羽化';
    }else{
      processor=image=>resampleRgba(image,settings.width,settings.height,settings.method);
      label='图像大小 / 位图重采样';
    }
    const applied=await applySelectedRasterPixels(label,processor);
    if(applied)setRasterDialog(null);
  };
  const applySelectedFilter=(kind:'gaussian-blur'|'brightness'|'hue-rotate',amount:number)=>{if(!Number.isFinite(amount)||(kind==='gaussian-blur'&&amount<0)||(kind==='brightness'&&amount<0)||(kind==='hue-rotate'&&(amount<0||amount>360))){window.alert(kind==='hue-rotate'?'色相角度必须在 0–360 之间':'滤镜数值必须是有效的非负数');return;}const targets=selection.objectIds.map(id=>doc.objects[id]).filter((object):object is Extract<EditorObject,{kind:'path'|'rect'|'ellipse'|'text'}>=>Boolean(object)&&object.kind!=='image');if(!targets.length){window.alert('此滤镜目前仅支持矢量对象，请选择路径、形状或文字对象');return;}for(const object of targets)setHistory({type:'command',command:{type:'object.update',id:object.id,patch:{filter:{kind,amount}}}});};
  const promptSelectedFilter=(kind:'gaussian-blur'|'brightness'|'hue-rotate',title:string,initial:number)=>{const raw=window.prompt(title,String(initial));if(raw===null)return;const value=Number(raw);if(!Number.isFinite(value)){window.alert('请输入有效的滤镜数值');return;}applySelectedFilter(kind,value);};
  const addAdjustmentLayer=()=>{const layerId=createId('adjustment-layer');const layer={id:layerId,name:'调整图层',visible:true,locked:false,opacity:1,objectIds:[],parentId:null,blendMode:'normal',kind:'adjustment' as const};setHistory({type:'command',command:{type:'layer.add',layer,artboardId:artboard.id}});setHistory({type:'command',command:{type:'adjustment.add',layerId,adjustment:{id:createId('adjustment'),kind:'brightness-contrast',enabled:true,opacity:1,parameters:{brightness:0,contrast:0},maskAssetId:null}}});};
  const updateSelectedText=(patch:Partial<{fontFamily:string;fontSize:number;fontWeight:string;fontStyle:string;fill:string;content:string}>)=>{const id=selection.objectIds[0],object=id?doc.objects[id]:null;if(!object||object.kind!=='text')return;const geometry=object.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string;fontWeight?:string;fontStyle?:string};const next={...geometry};if(patch.fontFamily)next.fontFamily=patch.fontFamily;if(patch.fontSize!==undefined&&Number.isFinite(patch.fontSize)&&patch.fontSize>0)next.fontSize=patch.fontSize;if(patch.fontWeight)next.fontWeight=patch.fontWeight;if(patch.fontStyle)next.fontStyle=patch.fontStyle;if(patch.content!==undefined)next.text=patch.content;setHistory({type:'command',command:{type:'object.update',id,patch:{geometry:next,...(patch.fill?{fill:patch.fill}:{})}}});};
  const fitArtboards=()=>{if(!stageRef.current||!doc.artboards.length)return;const bounds={minX:Math.min(...doc.artboards.map(b=>b.x)),minY:Math.min(...doc.artboards.map(b=>b.y)),maxX:Math.max(...doc.artboards.map(b=>b.x+b.width)),maxY:Math.max(...doc.artboards.map(b=>b.y+b.height))};const rect=stageRef.current.getBoundingClientRect(),width=bounds.maxX-bounds.minX,height=bounds.maxY-bounds.minY,zoom=Math.min(1000000,Math.max(.000001,Math.min((rect.width-80)/width,(rect.height-80)/height)));setViewport({zoom,panX:(rect.width-width*zoom)/2-bounds.minX*zoom,panY:(rect.height-height*zoom)/2-bounds.minY*zoom});};
  type MenuItem={label:string;run?:()=>void;disabled?:boolean;hint?:string;children?:MenuItem[]};
  const applyColorToSelection=(target:'fill'|'stroke',color:string)=>{
    if(target==='fill')setActiveColor(color);else setActiveStrokeColor(color);
    for(const id of selection.objectIds){
      const object=doc.objects[id];
      if(object&&object.kind!=='image')setHistory({type:'command',command:{type:'object.update',id,patch:target==='fill'?{fill:color}:{stroke:color}}});
    }
  };
  const applyGradientToSelection=(target:'fill'|'stroke',gradient:GradientValue|null)=>{for(const id of selection.objectIds){const object=doc.objects[id];if(object&&object.kind!=='image')setHistory({type:'command',command:{type:'object.update',id,patch:target==='fill'?{gradient}:{strokeGradient:gradient}}});}};
  const updateSelectedStroke=(patch:Partial<Pick<import('./core/model').VectorObject,'strokeWidth'|'strokeLinecap'|'strokeLinejoin'|'strokeDasharray'|'strokeMiterlimit'>>)=>{
    for(const id of selection.objectIds){const object=doc.objects[id];if(object&&object.kind!=='image')setHistory({type:'command',command:{type:'object.update',id,patch}});}
  };
  const applyVariableWidthProfile=(profile:'uniform'|'taper-start'|'taper-end'|'taper-both'|'pressure')=>{
    const targets=selection.objectIds.map(id=>doc.objects[id]).filter((object):object is import('./core/model').VectorObject=>Boolean(object&&object.kind==='path'));
    if(!targets.length){window.alert('变量宽度配置文件需要先选择一条矢量路径。');return;}
    for(const object of targets){
      const geometry=object.geometry as import('./core/model').VectorPath;if(geometry.closed||geometry.segments.filter(segment=>segment.type==='move').length!==1){window.alert('变量宽度配置文件目前适用于单条开放式矢量路径；请先选择钢笔或直线段绘制的开放路径。');continue;}const points:Point[]=[];
      for(const segment of geometry.segments){
        const end=geometry.nodes[segment.to]?.anchor;if(!end)continue;
        if(segment.type==='move'||segment.type==='line'){points.push(end);continue;}
        if(segment.type==='quadratic'&&segment.control){const start=points[points.length-1]??end;for(let i=1;i<=24;i++){const t=i/24,u=1-t;points.push({x:u*u*start.x+2*u*t*segment.control.x+t*t*end.x,y:u*u*start.y+2*u*t*segment.control.y+t*t*end.y});}continue;}
        if(segment.type==='cubic'&&segment.from!==undefined){const start=geometry.nodes[segment.from]?.anchor;if(!start)continue;const c1=geometry.nodes[segment.from].outHandle??start,c2=geometry.nodes[segment.to].inHandle??end;for(let i=1;i<=32;i++){const t=i/32,u=1-t;points.push({x:u*u*u*start.x+3*u*u*t*c1.x+3*u*t*t*c2.x+t*t*t*end.x,y:u*u*u*start.y+3*u*u*t*c1.y+3*u*t*t*c2.y+t*t*t*end.y});}}
      }
      const clean=points.filter((p,i)=>i===0||Math.hypot(p.x-points[i-1].x,p.y-points[i-1].y)>0.01);
      if(clean.length<2)continue;
      const base=Math.max(0.5,object.strokeWidth||brushSize),left:Point[]=[],right:Point[]=[];
      clean.forEach((p,i)=>{const prev=clean[Math.max(0,i-1)],next=clean[Math.min(clean.length-1,i+1)],dx=next.x-prev.x,dy=next.y-prev.y,len=Math.hypot(dx,dy)||1,nx=-dy/len,ny=dx/len,t=i/(clean.length-1);const factor=profile==='uniform'?1:profile==='taper-start'?0.08+0.92*t:profile==='taper-end'?1-0.92*t:profile==='taper-both'?0.08+0.92*Math.sin(Math.PI*t):0.18+0.82*Math.sin(Math.PI*t);const half=base*factor/2;left.push({x:p.x+nx*half,y:p.y+ny*half});right.push({x:p.x-nx*half,y:p.y-ny*half});});
      const outline=[...left,...right.reverse()],nodes=outline.map(anchor=>({anchor,inHandle:null,outHandle:null,kind:'corner' as const}));
      const segments:import('./core/model').PathSegment[]=[{type:'move',to:0},...nodes.slice(1).map((_,i)=>({type:'line' as const,to:i+1})),{type:'line',to:0}];
      setHistory({type:'command',command:{type:'object.update',id:object.id,patch:{geometry:{nodes,segments,closed:true,fillRule:'nonzero'},fill:object.stroke??activeStrokeColor,stroke:null,strokeWidth:0}}});
    }
  };
  const sampleColorAtPointer=(point:Point)=>{
    const EyeDropperCtor=(window as any).EyeDropper;
    const applySample=(color:string)=>applyColorToSelection(activeColorTarget,color);
    if(EyeDropperCtor){
      const picker=new EyeDropperCtor();
      void picker.open().then((result:{sRGBHex:string})=>applySample(result.sRGBHex)).catch(()=>undefined);
      return;
    }
    const hit=hitTest(objects,point,8/viewport.zoom);
    const object=hit?doc.objects[hit.id]:null;
    if(object&&object.kind!=='image'){
      const vector=object as import('./core/model').VectorObject;
      const sampled=activeColorTarget==='fill'?(vector.fill??vector.stroke):(vector.stroke??vector.fill);
      if(sampled)applySample(sampled);
    }else{
      window.alert('当前浏览器不支持屏幕吸管。请使用 Edge/Chrome 新版本，或点击矢量对象吸取其填充/描边颜色。');
    }
  };
  const selectSameObjects=(mode:'appearance'|'fill-stroke'|'fill'|'stroke'|'stroke-width'|'opacity'|'shape'|'text-family'|'text-size')=>{
    const source=selectedObjects[0];
    if(!source){return;}
    const same=objects.filter(candidate=>{
      if(candidate.kind!==source.kind)return false;
      if(mode==='opacity')return Math.abs(candidate.opacity-source.opacity)<0.0001;
      if(source.kind==='image'||candidate.kind==='image')return false;
      const a=source as import('./core/model').VectorObject,b=candidate as import('./core/model').VectorObject;
      if(mode==='appearance')return a.fill===b.fill&&a.stroke===b.stroke&&a.strokeWidth===b.strokeWidth&&Math.abs(a.opacity-b.opacity)<0.0001;
      if(mode==='fill-stroke')return a.fill===b.fill&&a.stroke===b.stroke;
      if(mode==='fill')return a.fill===b.fill;
      if(mode==='stroke')return a.stroke===b.stroke;
      if(mode==='stroke-width')return Math.abs(a.strokeWidth-b.strokeWidth)<0.0001;
      if(mode==='shape')return a.kind===b.kind;
      if(mode==='text-family'||mode==='text-size'){
        if(a.kind!=='text'||b.kind!=='text')return false;
        const ag=a.geometry as {fontFamily:string;fontSize:number;fontWeight?:string;fontStyle?:string};
        const bg=b.geometry as {fontFamily:string;fontSize:number;fontWeight?:string;fontStyle?:string};
        return mode==='text-family'?ag.fontFamily===bg.fontFamily&&ag.fontWeight===bg.fontWeight&&ag.fontStyle===bg.fontStyle:ag.fontSize===bg.fontSize;
      }
      return false;
    });
    setSelection({objectIds:same.map(item=>item.id),activeObjectId:source.id,artboardId:artboard.id});
  };
  const menuItems:Record<string,MenuItem[]>={
    '文件':[{label:'新建文档…',run:newDocument,hint:'Ctrl+N'},{label:'打开 / 导入文件…',run:()=>anyFileInputRef.current?.click(),hint:'YGS、SVG、PDF、PSD、AI(PDF)、PNG、JPG 等'},{label:'打开 YGS…',run:()=>openInputRef.current?.click(),hint:'Ctrl+O'},{label:'导入 SVG…',run:()=>svgInputRef.current?.click()},{label:'导入 PDF / PDF 兼容 AI…',run:()=>anyFileInputRef.current?.click(),hint:'页面渲染为位图对象'},{label:'导入 PSD…',run:()=>anyFileInputRef.current?.click(),hint:'支持 8 位 RGB 合成图像'},{label:'保存 YGS',run:()=>void saveDocument(),hint:'Ctrl+S'},{label:'另存为 YGS…',run:()=>void saveDocumentAs(),hint:'Ctrl+Shift+S'},{label:'导出…',run:()=>setShowExportDialog(true),hint:'选择 PSD/PDF/EPS/JPG/PNG/SVG 与 RGB/CMYK 色彩模式'},{label:'快速导出 SVG',run:exportSvg},{label:'快速导出 PNG',run:()=>void exportRaster('png')},{label:'快速导出 JPG',run:()=>void exportRaster('jpg')},{label:'导出 AI…',disabled:true,hint:'需 Adobe Illustrator 原生 AI 编码器'},{label:'导出 CDR…',disabled:true,hint:'需 CorelDRAW 原生 CDR 编码器'},{label:'包装二次印刷…',run:()=>setShowSecondaryPrintWorkspace(true),hint:'单色丝网印刷排版与制版预检'},{label:'包装审核…',run:()=>setShowPackagingAuditWorkspace(true),hint:'独立 AI 包装合规审核工作台'},{label:'CMYK 印前与四色分色…',run:()=>setShowPrintWorkspace(true)},{label:'AI 智能工作台',run:()=>setShowAiWorkspace(true)},{label:'包装模板…',run:()=>setShowPackagingDialog(true)},{label:'打开为…',disabled:true,hint:'格式转换导入未实现'},{label:'打印 / 打印预览 / 导出 PDF',run:()=>void exportPdf(),hint:'生成单页 PDF 文件'},{label:'关闭文档',run:()=>{if(window.confirm('关闭当前文档并切换到空白文档？未保存的修改不会保留。')){setHistory({type:'replace',document:createDocument()});setSelection(emptySelection());setActiveArtboardId(null);}}},{label:'关闭全部',disabled:true,hint:'当前为单文档工作区，尚无多文档标签管理'},{label:'退出应用',run:()=>void requestApplicationClose(),hint:'有编辑内容时先提示保存'}],
    '编辑':[{label:'查找…',run:()=>openFind(false),hint:'Ctrl+F'},{label:'查找和替换…',run:()=>openFind(true),hint:'Ctrl+H'},{label:'键盘快捷自定义…',run:()=>setShortcutSettingsOpen(true),hint:'自定义工具与编辑快捷键'},{label:'撤销',run:()=>setHistory({type:'undo'}),disabled:!history.past.length,hint:'Ctrl+Z'},{label:'重做',run:()=>setHistory({type:'redo'}),disabled:!history.future.length,hint:'Ctrl+Y / Ctrl+Shift+Z'},{label:'剪切',run:cutSelection,disabled:!selection.objectIds.length,hint:'Ctrl+X'},{label:'复制',run:copySelection,disabled:!selection.objectIds.length,hint:'Ctrl+C'},{label:'粘贴',run:pasteClipboard,disabled:!clipboardObjects.length,hint:'Ctrl+V'},{label:'重复所选对象',run:duplicateSelection,disabled:!selection.objectIds.length,hint:'Ctrl+D'},{label:'删除所选对象',run:deleteSelection,disabled:!selection.objectIds.length,hint:'Delete'},{label:'全选当前画板对象',run:()=>setSelection({objectIds:objects.map(o=>o.id),activeObjectId:objects[objects.length-1]?.id??null,artboardId:artboard.id}),disabled:!objects.length,hint:'Ctrl+A'},{label:'取消选择',run:()=>setSelection(emptySelection()),disabled:!selection.objectIds.length,hint:'Ctrl+Shift+A'},{label:'首选项…',run:()=>setPreferencesOpen(true),hint:'常规、选择、文字、单位、参考线、性能等设置'}],
    '图像':[{label:'文档图像大小 / DPI…',run:()=>setDocumentImageSizeOpen(true),hint:'调整整个多画板文档的像素范围与输出分辨率'},{label:'画布大小 / 画板尺寸…',run:resizeArtboard},{label:'图像大小 / 位图重采样…',run:()=>openRasterAdjustment('resize'),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'对单个所选位图进行像素重采样；保持画布显示尺寸不变'}],
    '图层':[{label:'新建图层',run:addLayer,hint:'新建矢量图层'},{label:'新建调整图层',run:addAdjustmentLayer},{label:'删除空图层',run:()=>{const layer=doc.layers.find(item=>item.id===artboard.layerIds.at(-1));if(layer)setHistory({type:'command',command:{type:'layer.delete',id:layer.id}});},disabled:doc.layers.filter(item=>artboard.layerIds.includes(item.id)).length<=1||Boolean(doc.layers.filter(item=>artboard.layerIds.includes(item.id)).at(-1)?.objectIds.length)},{label:'新建文字对象…',run:addTextObject},{label:'删除所选对象',run:deleteSelection,disabled:!selection.objectIds.length}],
    '对象':[{label:'重复对象',run:duplicateSelection,disabled:!selection.objectIds.length,hint:'Ctrl+D'},{label:'相同',children:[{label:'外观',run:()=>selectSameObjects('appearance'),disabled:!selection.objectIds.length},{label:'填色和描边',run:()=>selectSameObjects('fill-stroke'),disabled:!selection.objectIds.length},{label:'填充颜色',run:()=>selectSameObjects('fill'),disabled:!selection.objectIds.length},{label:'描边颜色',run:()=>selectSameObjects('stroke'),disabled:!selection.objectIds.length},{label:'描边粗细',run:()=>selectSameObjects('stroke-width'),disabled:!selection.objectIds.length},{label:'不透明度',run:()=>selectSameObjects('opacity'),disabled:!selection.objectIds.length},{label:'形状',run:()=>selectSameObjects('shape'),disabled:!selection.objectIds.length},{label:'字体系列和样式',run:()=>selectSameObjects('text-family'),disabled:selectedObjects[0]?.kind!=='text'},{label:'字体大小',run:()=>selectSameObjects('text-size'),disabled:selectedObjects[0]?.kind!=='text'}]},{label:'左对齐',run:()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'left'}}),disabled:selection.objectIds.length<2},{label:'水平居中',run:()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'center-x'}}),disabled:selection.objectIds.length<2},{label:'右对齐',run:()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'right'}}),disabled:selection.objectIds.length<2},{label:'水平等间距分布',run:()=>setHistory({type:'command',command:{type:'object.distribute',ids:selection.objectIds,axis:'horizontal'}}),disabled:selection.objectIds.length<3},{label:'垂直等间距分布',run:()=>setHistory({type:'command',command:{type:'object.distribute',ids:selection.objectIds,axis:'vertical'}}),disabled:selection.objectIds.length<3}],
    '路径':[{label:'联合',run:()=>applyBoolean('union'),disabled:selection.objectIds.length!==2},{label:'减去（前者减后者）',run:()=>applyBoolean('subtract'),disabled:selection.objectIds.length!==2},{label:'相交',run:()=>applyBoolean('intersect'),disabled:selection.objectIds.length!==2},{label:'排除',run:()=>applyBoolean('exclude'),disabled:selection.objectIds.length!==2}],
    '文字':[{label:'新建文字…',run:()=>setActiveTool('text')},{label:'编辑文字内容…',run:()=>{const object=selectedObjects[0];if(object?.kind==='text'){const g=object.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string};const text=window.prompt('文字内容',g.text);if(text!==null)updateSelectedText({content:text});}},disabled:selectedObjects[0]?.kind!=='text'},{label:'字体与文字属性',run:()=>setRightOpen(true),hint:'在属性面板编辑字体、字号、字重和颜色'}],
    '选择':[{label:'全选当前画板',run:()=>setSelection({objectIds:objects.map(o=>o.id),activeObjectId:objects[objects.length-1]?.id??null,artboardId:artboard.id}),disabled:!objects.length,hint:'Ctrl+A'},{label:'取消对象选择',run:()=>setSelection(emptySelection()),disabled:!selection.objectIds.length,hint:'Ctrl+Shift+A'},{label:'羽化像素选区…',run:()=>pixelSelection?openRasterAdjustment('feather'):window.alert('请先使用矩形或椭圆选框工具创建像素选区。'),disabled:!pixelSelection},{label:'清除像素选区',run:()=>{setPixelSelection(null);setPixelSelectionFeatherRadius(0);},disabled:!pixelSelection}],
    '滤镜':[{label:'高斯模糊…',run:()=>promptSelectedFilter('gaussian-blur','模糊半径（SVG 单位）',3),disabled:!selectedObjects.some(o=>o.kind!=='image')},{label:'亮度增强…',run:()=>promptSelectedFilter('brightness','亮度倍率（1 为原始）',1.2),disabled:!selectedObjects.some(o=>o.kind!=='image')},{label:'色相旋转…',run:()=>promptSelectedFilter('hue-rotate','色相角度（0–360）',90),disabled:!selectedObjects.some(o=>o.kind!=='image')},{label:'新建亮度/对比度调整图层',run:addAdjustmentLayer}],
     '视图':[
       {label:'参考线',children:[
         {label:'编辑所选参考线…',run:()=>setRightPanelMode('guides')},
         {label:guidesLocked?'解锁参考线(G)':'锁定参考线(G)',run:toggleAllGuidesLocked},
         {label:'清除全部参考线(D)',run:()=>setHistory({type:'command',command:{type:'guide.clear'}}),disabled:!(doc.guides?.length)},
         {label:'清除所选参考线',run:deleteSelectedGuide,disabled:!selectedGuideId},
         {label:'清除所选画板参考线',run:clearArtboardGuides,disabled:!artboardGuides.length},
         {label:'清除画布参考线',run:()=>setHistory({type:'command',command:{type:'guide.clear'}}),disabled:!(doc.guides?.length)},
         {label:'新建参考线(E)…',run:()=>addGuide('x'),hint:'新建参考线面板'},
         {label:'新建参考线版面…',run:addGuideLayout},
         {label:'通过形状新建参考线',run:addGuidesFromSelection,disabled:!selection.objectIds.length}
       ]},
       {label:'显示',children:[
         {label:showGrid?'✓ 网格(G)':'网格(G)',run:()=>setShowGrid(v=>!v)},
         {label:showGuides?'✓ 参考线(U)':'参考线(U)',run:()=>setShowGuides(v=>!v)},
         {label:showRulers?'✓ 标尺(R)':'标尺(R)',run:()=>setShowRulers(v=>!v),hint:'Ctrl+R'},
         {label:showArtboardNames?'✓ 画板名称':'画板名称',run:()=>setShowArtboardNames(v=>!v)},
         {label:snapGuides?'✓ 智能参考线(M)':'智能参考线(M)',run:()=>setSnapGuides(v=>!v)},
         {label:showPixelGrid?'✓ 像素网格(X)':'像素网格(X)',run:()=>setShowPixelGrid(v=>!v)},
         {label:showGoldenGuides?'✓ 黄金比例辅助线':'黄金比例辅助线',run:()=>setShowGoldenGuides(v=>!v)},
         {label:'图层边缘(E)',disabled:true,hint:'图层边缘显示模式尚未实现'},
         {label:'选区边缘(S)',disabled:true,hint:'选区边缘独立显示模式尚未实现'},
         {label:'目标路径(P)',disabled:true,hint:'目标路径显示模式尚未实现'},
         {label:'切片(L)',disabled:true,hint:'切片系统尚未实现'},
         {label:'注释(O)',disabled:true,hint:'注释系统尚未实现'}
       ]},
       {label:'对齐',children:[
         {label:snapGuides?'✓ 参考线(G)':'参考线(G)',run:()=>setSnapGuides(v=>!v)},
         {label:showGrid?'✓ 网格(R)':'网格(R)',run:()=>setShowGrid(v=>!v)},
         {label:'图层(L)',disabled:true,hint:'图层边界吸附尚未实现'},
         {label:'切片(S)',disabled:true,hint:'切片系统尚未实现'},
         {label:'文档边界(D)',disabled:true,hint:'文档边界吸附尚未实现'},
         {label:'全部(A)',run:()=>{setSnapGuides(true);setShowGrid(true);}},
         {label:'无(N)',run:()=>{setSnapGuides(false);setShowGrid(false);}}
       ]},
       {label:snapGuides?'关闭辅助线吸附':'开启辅助线吸附',run:()=>setSnapGuides(v=>!v)},
       {label:showRulers?'隐藏标尺':'显示标尺',run:()=>setShowRulers(v=>!v),hint:'Ctrl+R'},
       {label:showGoldenGuides?'隐藏黄金比例辅助线':'显示黄金比例辅助线',run:()=>setShowGoldenGuides(v=>!v)},
       {label:'放大',run:()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom*1.2)),hint:'+'},
       {label:'缩小',run:()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom/1.2)),hint:'-'},
       {label:'适合全部画板',run:fitArtboards,hint:'Ctrl+0'},
       {label:'重置视图',run:()=>setViewport(defaultViewport())}
     ],
    '窗口':[{label:leftOpen?'隐藏工具面板':'显示工具面板',run:()=>setLeftOpen(v=>!v)},{label:rightOpen?'隐藏属性面板':'显示属性面板',run:()=>setRightOpen(v=>!v)}],
    '帮助':[{label:'YutuGs-Visual 帮助',run:()=>setHelpOpen(true),hint:'查看 README.md 使用说明与版本记录'},{label:'升级 / 使用权限',run:()=>window.dispatchEvent(new Event('yutugs:open-app-control'))},{label:'关于 YutuGs-Visual Communication',run:()=>window.alert('YutuGs-Visual Communication 2.1.0\
SVG 矢量对象内核 · YGS v2 文档模型\
PSD/AI/CDR 原生兼容仍需专用格式解析器。')}],
    '查看':[{label:'显示/隐藏标尺',run:()=>setShowRulers(v=>!v)},{label:'适合全部画板',run:fitArtboards},{label:'放大',run:()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom*1.2))},{label:'缩小',run:()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom/1.2))}],
    '布局':[{label:'画布大小 / 画板尺寸…',run:resizeArtboard},{label:'新建画板',run:addArtboard}],
    '效果':[
      {label:'调整',children:[
        {label:'自动调整',disabled:true,hint:'自动色彩分析算法待实现'},
        {label:'色阶…',run:()=>openRasterAdjustment('levels'),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'支持 RGB、红、绿、蓝通道；实时预览后应用'},
        {label:'亮度/对比度',run:()=>promptSelectedFilter('brightness','亮度倍率（1 为原始）',1.2),disabled:!selectedObjects.some(o=>o.kind!=='image')},
        {label:'均衡',disabled:true,hint:'待实现'},
        {label:'调整曲线…',run:()=>openRasterAdjustment('curves'),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'支持 RGB、红、绿、蓝通道；三点曲线实时预览'},
        {label:'通道混合器',disabled:true,hint:'待实现'},
        {label:'反相',run:()=>void applySelectedRasterPixels('反相',invertRgba),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'反转所选位图 RGB 通道，保留透明度'},
        {label:'去色',run:()=>void applySelectedRasterPixels('去色',desaturateRgba),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'按加权亮度转为灰度，保留透明度'},
        {label:'替换颜色',disabled:true,hint:'待实现'}
      ]},
      {label:'杂点',children:[
        {label:'调整杂点',disabled:true,hint:'待实现'},
        {label:'添加杂点',disabled:true,hint:'待实现'},
        {label:'三维立体杂点',disabled:true,hint:'待实现'},
        {label:'最大值',disabled:true,hint:'待实现'},
        {label:'中值',disabled:true,hint:'待实现'},
        {label:'最小',disabled:true,hint:'待实现'},
        {label:'去除龟纹',disabled:true,hint:'待实现'},
        {label:'去除杂点',disabled:true,hint:'待实现'}
      ]},
      {label:'模糊',children:[
        {label:'调节模糊',run:()=>promptSelectedFilter('gaussian-blur','模糊半径',3),disabled:!selectedObjects.some(o=>o.kind!=='image')},
        {label:'定向平滑',disabled:true,hint:'待实现'},
        {label:'羽化（位图透明边缘）…',run:()=>openRasterAdjustment('feather'),disabled:!selectedObjects.some(object=>object.kind==='image'),hint:'调整位图透明边缘羽化半径并实时预览；不是任意选区羽化'},
        {label:'高斯式模糊',run:()=>promptSelectedFilter('gaussian-blur','高斯式模糊半径',3),disabled:!selectedObjects.some(o=>o.kind!=='image')},
        {label:'锯齿状模糊',disabled:true,hint:'待实现'},
        {label:'低通滤波器',disabled:true,hint:'待实现'},
        {label:'动态模糊',disabled:true,hint:'待实现'},
        {label:'放射式模糊',disabled:true,hint:'待实现'},
        {label:'智能模糊',disabled:true,hint:'待实现'},
        {label:'平滑',disabled:true,hint:'待实现'},
        {label:'柔和',disabled:true,hint:'待实现'},
        {label:'缩放',disabled:true,hint:'待实现'}
      ]}
    ],
    '位图':[{label:'导入位图…',run:()=>anyFileInputRef.current?.click()},{label:'导出 PNG…',run:()=>void exportRaster('png')},{label:'导出 JPG…',run:()=>void exportRaster('jpg')}],
     '文本':[{label:'文字工具',run:()=>setActiveTool('text'),hint:'T'},{label:'插入文字',run:addTextObject},{label:'编辑文字内容…',run:()=>{const object=selectedObjects[0];if(object?.kind==='text'){const g=object.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string};const text=window.prompt('文字内容',g.text);if(text!==null)updateSelectedText({content:text});}},disabled:selectedObjects[0]?.kind!=='text'},{label:'字体与文字属性',run:()=>setRightPanelMode('properties')}],
    '表格':[{label:'创建矢量表格网格…',run:()=>{const rowInput=window.prompt('表格行数','4');if(rowInput===null)return;const colInput=window.prompt('表格列数','4');if(colInput===null)return;const rows=Math.min(100,Math.max(1,Math.round(Number(rowInput)||1))),cols=Math.min(100,Math.max(1,Math.round(Number(colInput)||1)));const width=Math.max(10,Math.min(artboard.width-40,Number(window.prompt('表格宽度（px）',String(Math.min(600,artboard.width-80))))||600)),height=Math.max(10,Math.min(artboard.height-40,Number(window.prompt('表格高度（px）',String(Math.min(360,artboard.height-80))))||360));const left=(artboard.width-width)/2,top=(artboard.height-height)/2,nodes:import('./core/model').PathNode[]=[],segments:import('./core/model').PathSegment[]=[];const addLine=(a:Point,b:Point)=>{const from=nodes.length;nodes.push({anchor:a,inHandle:null,outHandle:null,kind:'corner'},{anchor:b,inHandle:null,outHandle:null,kind:'corner'});segments.push({type:'move',to:from},{type:'line',to:from+1});};for(let r=0;r<=rows;r++){const y=top+height*r/rows;addLine({x:left,y},{x:left+width,y});}for(let c=0;c<=cols;c++){const x=left+width*c/cols;addLine({x,y:top},{x,y:top+height});}const layer=doc.layers.find(l=>artboard.layerIds.includes(l.id)&&l.visible&&!l.locked);if(!layer)return;const object:EditorObject={id:createId('table'),name:`表格 ${rows}×${cols}`,kind:'path',geometry:{nodes,segments,closed:false,fillRule:'nonzero'},transform:identityMatrix(),opacity:1,visible:true,locked:false,layerId:layer.id,fill:null,stroke:activeStrokeColor,strokeWidth:1};setHistory({type:'command',command:{type:'object.add',object}});setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});},hint:'生成可选中、可变换的矢量网格；单元格文字可用文字工具添加'}],
  }
  const menuShortcutEntries=Object.entries(menuItems).flatMap(([menu,items])=>items.flatMap((item,index)=>{const shortcutIndex=menu==='编辑'&&index>=3?index+9:index;return item.children?item.children.map((child,j)=>({action:`menu:${menu}:${shortcutIndex}:${j}`,label:`${menu} › ${item.label} › ${child.label}`,run:child.run,disabled:child.disabled})):({action:`menu:${menu}:${shortcutIndex}`,label:`${menu} › ${item.label}`,run:item.run,disabled:item.disabled});})).filter(item=>!!item.run);
  const guideShortcutEntries=[
    {action:'guide:edit-selected',label:'编辑所选参考线',run:()=>setRightPanelMode('guides')},
    {action:'guide:toggle-lock',label:'锁定参考线',run:toggleAllGuidesLocked},
    {action:'guide:clear-all',label:'清除全部参考线',run:()=>{setHistory({type:'command',command:{type:'guide.clear'}});setSelectedGuideId(null);},disabled:!(doc.guides?.length)},
    {action:'guide:clear-selected',label:'清除所选参考线',run:deleteSelectedGuide,disabled:!selectedGuideId},
    {action:'guide:clear-artboard',label:'清除所选画板参考线',run:clearArtboardGuides,disabled:!artboardGuides.length},
    {action:'guide:clear-canvas',label:'清除画布参考线',run:clearCanvasGuides,disabled:!(doc.guides ?? []).some(guide=>guide.scope==='canvas')},
    {action:'guide:new',label:'新建参考线',run:()=>addGuide('x')},
    {action:'guide:new-layout',label:'新建参考线版面',run:addGuideLayout},
    {action:'guide:from-shape',label:'通过形状新建参考线',run:addGuidesFromSelection,disabled:!selection.objectIds.length},
  ];
  menuShortcutActionsRef.current=Object.fromEntries([...menuShortcutEntries,...guideShortcutEntries].map(item=>[item.action,{label:item.label,run:item.run!,disabled:item.disabled}]));
  useEffect(()=>{setShortcutBindings(current=>{const legacyGuideMap:Record<string,string>={'menu:编辑:3':'guide:edit-selected','menu:编辑:4':'guide:toggle-lock','menu:编辑:5':'guide:clear-all','menu:编辑:6':'guide:clear-selected','menu:编辑:7':'guide:clear-artboard','menu:编辑:8':'guide:clear-canvas','menu:编辑:9':'guide:new','menu:编辑:10':'guide:new-layout','menu:编辑:11':'guide:from-shape'};const guideLabels=new Map(guideShortcutEntries.map(item=>[item.action,item.label]));const migrated=current.map(item=>{const action=legacyGuideMap[item.action];return action?{...item,action,label:guideLabels.get(action)??item.label}:item;});const deduplicated=[...new Map(migrated.map(item=>[item.action,item])).values()];const known=new Set(deduplicated.map(item=>item.action));const missing=[...menuShortcutEntries,...guideShortcutEntries].filter(item=>!known.has(item.action)).map(item=>({action:item.action,label:item.label,keys:''}));return missing.length?[...deduplicated,...missing]:deduplicated;});},[]);
;
  useEffect(()=>{try{const saved=localStorage.getItem('yutugs-photo-shortcuts');if(saved){const parsed=JSON.parse(saved) as ShortcutBinding[];if(Array.isArray(parsed)){const normalized=parsed.filter(binding=>String(binding.action)!=='undoAlt').map(binding=>binding.action==='undo'?{...binding,keys:'Ctrl+Z'}:binding);if(!normalized.some(binding=>binding.action==='undo'))normalized.push({action:'undo',label:'撤销',keys:'Ctrl+Z'});if(!findShortcutConflicts(normalized).length)setShortcutBindings(normalized);}}}catch{/* Ignore invalid local shortcut settings. */}},[]);
  useEffect(()=>{localStorage.setItem('yutugs-photo-shortcuts',JSON.stringify(shortcutBindings));},[shortcutBindings]);
  const refreshInstalledFonts=async()=>{setFontRefreshing(true);setFontLoadState('正在读取 Windows 已安装字体…');try{const fonts=await invoke<string[]>('list_installed_fonts');const clean=[...new Set(fonts.map(x=>x.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));setInstalledFonts(clean);setFontLoadState(`已读取 ${clean.length} 个系统字体`);if(clean.length&&!clean.includes(fontFamily))setFontLoadState(`已读取 ${clean.length} 个系统字体；当前字体未安装，仍保留文档原字体名称`);}catch(error){setFontLoadState(`读取系统字体失败：${String(error)}；请在 Windows 桌面版刷新`);}finally{setFontRefreshing(false);}};
  useEffect(()=>{void refreshInstalledFonts();},[]);
  useEffect(()=>{let mounted=true;void getNativeEngineInfo().then(info=>{if(mounted)setNativeEngineLabel(`Rust 引擎 ${info.version}`);}).catch(()=>{if(mounted)setNativeEngineLabel('Rust 引擎待连接');});return()=>{mounted=false;};},[]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (shortcutCaptureAction) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key !== 'Escape' && !['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) {
          const keys = eventToShortcut(event);
          if (shortcutCaptureAction === 'undo' && keys !== 'ctrl+z') { window.alert('撤销快捷键固定为 Ctrl+Z。'); setShortcutCaptureAction(null); return; }
          const next = shortcutBindings.some(binding=>binding.action===shortcutCaptureAction)?shortcutBindings.map(binding => binding.action === shortcutCaptureAction ? { ...binding, keys } : binding):[...shortcutBindings,{action:shortcutCaptureAction,label:menuShortcutActionsRef.current[shortcutCaptureAction]?.label??shortcutCaptureAction,keys}];
          const conflicts = findShortcutConflicts(next);
          if (conflicts.length) window.alert(`快捷键冲突：${conflicts.map(item => item.keys).join('、')}，请重新设置。`);
          else setShortcutBindings(next);
        }
        setShortcutCaptureAction(null);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]')) return;
      if ((event.ctrlKey||event.metaKey)&&event.altKey&&event.key.toLowerCase()==='z') { event.preventDefault(); setHistory({type:'undo'}); return; }
      const pressed = eventToShortcut(event);
      const binding = shortcutBindings.find(item => item.keys.toLowerCase().replaceAll(' ', '') === pressed.toLowerCase().replaceAll(' ', ''));
      if (binding) {
        event.preventDefault();
        if (binding.action === 'find') openFind(false);
        else if (binding.action === 'replace') openFind(true);
        else if (binding.action === 'raiseObject' && selection.activeObjectId) setHistory({ type: 'command', command: { type: 'object.reorder', id: selection.activeObjectId, direction: 'up' } });
        else if (binding.action === 'lowerObject' && selection.activeObjectId) setHistory({ type: 'command', command: { type: 'object.reorder', id: selection.activeObjectId, direction: 'down' } });
        else if (binding.action === 'undo') setHistory({ type: 'undo' });
        else if (binding.action === 'redo') setHistory({ type: 'redo' });
        else if (binding.action === 'save') void saveDocument();
        else { const action=menuShortcutActionsRef.current[binding.action]; if(action&&!action.disabled)action.run(); }
        return;
      }
      if (event.code === 'Space') { spacePressed.current = true; event.preventDefault(); return; }
      const key = event.key.toLowerCase();
      if(event.key==='F11'){event.preventDefault();setFillEditorOpen(true);return;}
      if (event.key === 'Escape') { if(penNodes.length){cancelPenPath();return;} if(penPathSelection){setPenPathSelection(null);setPixelSelection(null);return;} if(penContextMenu){setPenContextMenu(null);return;}if(penFlyoutOpen){setPenFlyoutOpen(false);return;}if(curve3Points.length){setCurve3Points([]);setCurve3PreviewPoint(null);return;}if(newGuideOpen){setNewGuideOpen(false);return;}if(fillEditorOpen){setFillEditorOpen(false);return;}if(activeTool==='appearance-eyedropper'){setAppearanceSource(null);setActiveTool('select');return;} cancelDrag(); setCropSelection(null); cancelPenPath(); setPolygonPoints([]); setSelection(emptySelection()); return; }
      if (event.key === 'Enter' && activeTool === 'crop' && cropSelection) { event.preventDefault(); const {x,y,width,height}=cropSelection; if(width>8&&height>8){const translation=affineToProjective([1,0,0,1,-x,-y]);const transforms=objects.map(o=>({id:o.id,matrix:multiplyProjective(translation,o.projectiveTransform??identityProjective())}));if(transforms.length)setHistory({type:'command',command:{type:'object.projective.batch',transforms}});setHistory({type:'command',command:{type:'artboard.resize',id:artboard.id,width,height}});} setCropSelection(null); setActiveTool('select'); return; }
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && ['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)) { event.preventDefault(); finishPenPath(); return; }
      if (event.key === 'Backspace' && penNodes.length && ['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)) { event.preventDefault(); setPenNodes(nodes=>nodes.slice(0,-1)); setPenPoints(points=>points.slice(0,-1)); lastPenClickRef.current=null; return; }
      if (event.key === 'Enter' && activeTool === 'polygon') { event.preventDefault(); finishPolygon(); return; }
      if (event.key === 'Delete' && (penPathSelection?.active||pixelSelection)) { event.preventDefault(); void deleteSelectedPixels(); return; } if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); return; }
      if (!event.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const amount = event.shiftKey ? 10 : 1;
        nudge(event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0, event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0);
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        if (key === 'z' && event.altKey) { event.preventDefault(); setHistory({type:'undo'}); }
        else if (key === 'enter' && penPathSelection?.path.closed && !penPathSelection.active) { event.preventDefault(); setPenPathSelection(current=>current?{...current,active:true}:current); setPixelSelection(null); }
        else if (key === 'i' && event.shiftKey && penPathSelection?.active) { event.preventDefault(); setPenPathSelection(current=>current?{...current,inverted:!current.inverted}:current); }
        else if (key === 'f') { event.preventDefault(); openFind(false); }
        else if (key === 'h') { event.preventDefault(); openFind(true); }
        else if (event.key === 'PageUp' && selection.activeObjectId) { event.preventDefault(); setHistory({ type: 'command', command: { type: 'object.reorder', id: selection.activeObjectId, direction: 'up' } }); }
        else if (event.key === 'PageDown' && selection.activeObjectId) { event.preventDefault(); setHistory({ type: 'command', command: { type: 'object.reorder', id: selection.activeObjectId, direction: 'down' } }); }
        else if (key === 't') { event.preventDefault(); setActiveTool('select'); setTransformMode('free'); }
        else if (key === 'r') { event.preventDefault(); setShowRulers(value => !value); }
        else if (key === 'n') { event.preventDefault(); newDocument(); }
        else if (key === 'o') { event.preventDefault(); openInputRef.current?.click(); }
        else if (key === 's' && event.shiftKey) { event.preventDefault(); void saveDocumentAs(); }
        else if (key === 's') { event.preventDefault(); void saveDocument(); }
        else if (key === 'a' && event.shiftKey) { event.preventDefault(); setSelection(emptySelection()); }
        else if (key === 'a') { event.preventDefault(); setSelection({ objectIds: objects.map(object => object.id), activeObjectId: objects[objects.length - 1]?.id ?? null, artboardId: artboard.id }); }
        else if (key === 'c') { event.preventDefault(); copySelection(); }
        else if (key === 'x') { event.preventDefault(); cutSelection(); }
        else if (key === 'v') { event.preventDefault(); pasteClipboard(); }
        else if (key === 'd') { event.preventDefault(); duplicateSelection(); }
        else if (key === '0') { event.preventDefault(); fitArtboards(); }
        else if (key === 'z') { event.preventDefault(); setHistory({ type: event.shiftKey ? 'redo' : 'undo' }); }
        else if (key === 'y') { event.preventDefault(); setHistory({ type: 'redo' }); }
        return;
      }
      if(event.altKey&&selection.objectIds.length&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){const targets=selection.objectIds.map(id=>doc.objects[id]).filter((o):o is import('./core/model').VectorObject=>Boolean(o&&o.kind!=='image')).filter(o=>o.kind==='text');if(targets.length){event.preventDefault();const delta=(event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:1)*(event.shiftKey?0.1:0.02);for(const target of targets){const g=target.geometry as {letterSpacing?:number};setHistory({type:'command',command:{type:'object.update',id:target.id,patch:{geometry:{...target.geometry,letterSpacing:Math.max(-20,Math.min(200,(g.letterSpacing??0)+delta))}}}});}return;}}
      if (event.altKey) return;
      if (key === '+' || key === '=') { event.preventDefault(); setViewport(value => zoomAt(value, { x: 500, y: 350 }, value.zoom * 1.2)); return; }
      if (key === '-') { event.preventDefault(); setViewport(value => zoomAt(value, { x: 500, y: 350 }, value.zoom / 1.2)); return; }
      switch (key) {
        case 'v': setActiveTool('select'); break;
        case 'h': setActiveTool('hand'); break;
        case 'a': setActiveTool('node'); break;
        case 'u': setActiveTool('rect'); break;
        case 't': setActiveTool('text'); break;
        case 'g': setActiveTool(event.shiftKey ? 'bucket' : 'gradient'); break;
        case 'b': setActiveTool('brush'); break;
        case 'e': setActiveTool('eraser'); break;
        case 'p': setActiveTool('pen-photoshop'); setPenContextMenu(null); setCurve3Points([]); setCurve3PreviewPoint(null); break;
        case 'i': setActiveTool('eyedropper'); break;
        case 'm': setActiveTool(event.shiftKey ? 'shape-builder' : 'marquee-rect'); break;
        case 'c': setActiveTool('crop'); break;
        case 'w': setActiveTool('width'); break;
      }
    };
    const releaseSpace = (event: KeyboardEvent) => { if (event.code === 'Space') spacePressed.current = false; };
    const clearSpace = () => { spacePressed.current = false; };
    window.addEventListener('keydown', handler);
    window.addEventListener('keyup', releaseSpace);
    window.addEventListener('blur', clearSpace);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('keyup', releaseSpace);
      window.removeEventListener('blur', clearSpace);
    };
  });
  const onWheel=(event:React.WheelEvent<HTMLDivElement>)=>{if(!event.altKey||!stageRef.current)return;event.preventDefault();const rect=stageRef.current.getBoundingClientRect();const anchor={x:event.clientX-rect.left,y:event.clientY-rect.top};const factor=Math.exp(-event.deltaY*0.002);setViewport(v=>zoomAt(v,anchor,v.zoom*factor));};
  const marquee=cropSelection??(drag?.kind==='marquee'||drag?.kind==='crop'?{x:Math.min(drag.start.x,drag.current.x),y:Math.min(drag.start.y,drag.current.y),width:Math.abs(drag.current.x-drag.start.x),height:Math.abs(drag.current.y-drag.start.y)}:null);
  const applyContextTransform=(kind:'scale'|'rotate'|'skew'|'rotate180'|'rotate90cw'|'rotate90ccw'|'flipH'|'flipV',parameter?:number)=>{
    const ids=(objectContextMenu?.ids??selection.objectIds).filter(id=>doc.objects[id]&&!doc.objects[id].locked);
    const bounds=getSelectionBounds(objects,ids);if(!bounds||!ids.length)return;
    const cx=(bounds.minX+bounds.maxX)/2,cy=(bounds.minY+bounds.maxY)/2;
    let matrix:import('./core/model').Matrix=[1,0,0,1,0,0];
    if(kind==='scale'||kind==='rotate'||kind==='skew'){
      if(parameter===undefined){setContextTransformEditor({kind,value:kind==='scale'?'120':'15'});return;}
      if(!Number.isFinite(parameter)||(kind==='scale'&&parameter<=0))return;
      const radians=parameter*Math.PI/180;
      if(kind==='scale'){const factor=parameter/100;matrix=[factor,0,0,factor,cx*(1-factor),cy*(1-factor)];}
      else if(kind==='rotate'){const c=Math.cos(radians),s=Math.sin(radians);matrix=[c,s,-s,c,cx-c*cx+s*cy,cy-s*cx-c*cy];}
      else {const shear=Math.tan(radians);matrix=[1,0,shear,1,-shear*cy,0];}
    }
    if(kind==='rotate180')matrix=[-1,0,0,-1,2*cx,2*cy];
    if(kind==='rotate90cw')matrix=[0,1,-1,0,cx+cy,cy-cx];
    if(kind==='rotate90ccw')matrix=[0,-1,1,0,cx-cy,cy+cx];
    if(kind==='flipH')matrix=[-1,0,0,1,2*cx,0];
    if(kind==='flipV')matrix=[1,0,0,-1,0,2*cy];
    const projective=affineToProjective(matrix);
    setHistory({type:'command',command:{type:'object.projective.batch',transforms:ids.map(id=>({id,matrix:multiplyProjective(projective,doc.objects[id].projectiveTransform??identityProjective())}))}});
    setSelection({objectIds:ids,activeObjectId:ids[0],artboardId:artboard.id});setObjectContextMenu(null);setContextTransformEditor(null);
  };
  const handleStageContextMenu=(e:React.MouseEvent<HTMLDivElement>)=>{
    e.preventDefault();setPenContextMenu(null);
    if(activeTool==='pen-photoshop'||activeTool.startsWith('pen-ps-')){setPenContextMenu({x:e.clientX,y:e.clientY,family:'photoshop'});return;}
    if(activeTool==='pen-illustrator'||activeTool.startsWith('pen-ai-')){setPenContextMenu({x:e.clientX,y:e.clientY,family:'illustrator'});return;}
    const activeDrag=dragRef.current;
    if(activeDrag?.kind==='move'&&activeDrag.ids.length&&Math.hypot(activeDrag.current.x-activeDrag.start.x,activeDrag.current.y-activeDrag.start.y)>2/viewport.zoom){
      const worldMatrix=createInteractiveTransform(identityMatrix(),'move',activeDrag.start,activeDrag.current,activeDrag.bounds);
      const worldProjective=affineToProjective(worldMatrix),copies:EditorObject[]=[];
      for(const id of activeDrag.ids){const original=doc.objects[id];if(!original||original.locked)continue;const copy=structuredClone(original);copy.id=createId(original.kind);copy.name=(original.name||'对象')+' - 副本';copy.projectiveTransform=multiplyProjective(worldProjective,activeDrag.initialProjectives?.[id]??identityProjective());copies.push(copy);}
      for(const copy of copies)setHistory({type:'command',command:{type:'object.add',object:copy}});
      if(copies.length)setSelection({objectIds:copies.map(copy=>copy.id),activeObjectId:copies[copies.length-1].id,artboardId:artboard.id});
      dragRef.current=null;setDrag(null);setPreviewTransforms({});setPreviewProjectives({});return;
    }
    const local=stagePoint(e,e.currentTarget),hit=hitTest(objects,local,8/viewport.zoom);
    const ids=hit?(selection.objectIds.includes(hit.id)?selection.objectIds:[hit.id]):selection.objectIds;
    if(activeTool==='node'&&ids.length){if(hit&&!selection.objectIds.includes(hit.id))setSelection({objectIds:[hit.id],activeObjectId:hit.id,artboardId:artboard.id});setObjectContextMenu({x:e.clientX,y:e.clientY,ids:[...ids]});return;}
    const pending=pendingMirrorRef.current;
    if(pending){const dx=pending.current.x-pending.start.x,dy=pending.current.y-pending.start.y,b=pending.bounds;const mirror=affineToProjective([1,0,0,-1,dx,(b?.minY??0)+(b?.maxY??0)+dy]);const copies:EditorObject[]=[];for(const id of pending.ids){const original=doc.objects[id];if(!original||original.locked)continue;const copy=structuredClone(original);copy.id=createId(original.kind);copy.name=(original.name||'对象')+' - 垂直镜像副本';copy.projectiveTransform=multiplyProjective(mirror,pending.initialProjectives?.[id]??identityProjective());copies.push(copy);}for(const copy of copies)setHistory({type:'command',command:{type:'object.add',object:copy}});if(copies.length)setSelection({objectIds:copies.map(copy=>copy.id),activeObjectId:copies[copies.length-1].id,artboardId:artboard.id});pendingMirrorRef.current=null;setPreviewProjectives({});return;}
    const last=lastMoveRef.current;
    if(last?.moved){const worldProjective=affineToProjective(createInteractiveTransform(identityMatrix(),'move',last.start,last.current,last.bounds));const copies:EditorObject[]=[];for(const id of last.ids){const original=doc.objects[id];if(!original||original.locked)continue;const copy=structuredClone(original);copy.id=createId(original.kind);copy.name=(original.name||'对象')+' - 副本';copy.projectiveTransform=multiplyProjective(worldProjective,last.initialProjectives?.[id]??identityProjective());copies.push(copy);}const restore=(last.ids.map(id=>({id,matrix:last.initialProjectives?.[id]??identityProjective()})));if(restore.length)setHistory({type:'command',command:{type:'object.projective.batch',transforms:restore}});for(const copy of copies)setHistory({type:'command',command:{type:'object.add',object:copy}});if(copies.length)setSelection({objectIds:copies.map(copy=>copy.id),activeObjectId:copies[copies.length-1].id,artboardId:artboard.id});lastMoveRef.current=null;}
  };
  const activeWarpObject=selection.objectIds.length===1?doc.objects[selection.objectIds[0]]:null;
  const visibleWarpMesh=warpPreview&&warpPreview.id===activeWarpObject?.id?warpPreview.mesh:activeWarpObject&&activeWarpObject.kind!=='image'&&activeWarpObject.kind!=='text'?activeWarpObject.warpMesh:undefined;
  const visiblePuppetPins=warpPreview&&warpPreview.id===activeWarpObject?.id?warpPreview.pins:activeWarpObject&&activeWarpObject.kind!=='image'&&activeWarpObject.kind!=='text'?activeWarpObject.puppetPins:undefined;
  const warpControlPoints=activeWarpObject&&activeWarpObject.kind!=='image'&&activeWarpObject.kind!=='text'&&visibleWarpMesh?visibleWarpMesh.points.map((p,index)=>{const affine=applyMatrix(p,activeWarpObject.transform),world=activeWarpObject.projectiveTransform?applyProjective(affine,activeWarpObject.projectiveTransform):affine;return {row:Math.floor(index/visibleWarpMesh.columns),column:index%visibleWarpMesh.columns,x:world.x,y:world.y};}):[];
  const puppetControlPoints=activeWarpObject&&activeWarpObject.kind!=='image'&&activeWarpObject.kind!=='text'&&visiblePuppetPins?visiblePuppetPins.map(pin=>{const affine=applyMatrix(pin.target,activeWarpObject.transform),world=activeWarpObject.projectiveTransform?applyProjective(affine,activeWarpObject.projectiveTransform):affine;return {id:pin.id,x:world.x,y:world.y};}):[];
  const previewBounds=useMemo(()=>{if(!Object.keys(previewTransforms).length&&!warpPreview)return selectionBounds;return unionBounds(selectedObjects.map(o=>({...o,transform:previewTransforms[o.id]??o.transform,...(warpPreview?.id===o.id?(warpPreview.mesh?{warpMesh:warpPreview.mesh}:warpPreview.pins?{puppetPins:warpPreview.pins}:{ }):{})})).map(getObjectBounds).filter((b):b is NonNullable<typeof b>=>Boolean(b)));},[previewTransforms,warpPreview,selectionBounds,selectedObjects]);
  return <div className="app-shell" onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect="copy";}} onDrop={event=>{event.preventDefault();const files=event.dataTransfer.files;if(files.length)void handleDroppedFiles(files);}}>
    <datalist id="yutugs-font-list">{installedFonts.map(f=><option key={f} value={f}/>)}</datalist><datalist id="yutugs-font-sizes">{[6,8,9,10,11,12,14,16,18,20,24,28,32,36,48,56,64,72,96,120,144,200,300,500].map(n=><option key={n} value={n}/>)}</datalist>
    <header className="topbar" onPointerDown={event=>{const target=event.target as HTMLElement;if(target.closest("button,input,select,a,[role='menuitem'],[role='menu']"))return;void getCurrentWindow().startDragging().catch(()=>undefined);}}><div className="brand" data-tauri-drag-region><img className="brand-mark" src="/yutugs-photo-brand.png" alt="YutuGs 图标"/><strong>YutuGs-Visual Communication</strong><small>PHOTO · VECTOR · PRINT</small></div><nav>{['文件','编辑','视图','布局','对象','效果','位图','文本','表格','窗口','帮助'].map(name=><div className="menu-wrap" key={name} onMouseEnter={()=>setOpenMenu(name)} onMouseLeave={event=>{const next=event.relatedTarget;if(!(next instanceof Node)||!event.currentTarget.contains(next))setOpenMenu(null);}}><button type="button" className={openMenu===name?'menu-trigger active':'menu-trigger'} onClick={()=>setOpenMenu(v=>v===name?null:name)} aria-haspopup="true" aria-expanded={openMenu===name}>{name}</button>{openMenu===name&&<div className="menu-dropdown" role="menu" onMouseEnter={()=>setOpenMenu(name)}>{menuItems[name].map((item,i)=>item.children?<div className={openSubmenu===`${name}-${i}`?"menu-submenu open":"menu-submenu"} key={i} onMouseEnter={()=>setOpenSubmenu(`${name}-${i}`)}><button type="button" className="menu-submenu-trigger" aria-haspopup="true" aria-expanded={openSubmenu===`${name}-${i}`} onClick={()=>setOpenSubmenu(v=>v===`${name}-${i}`?null:`${name}-${i}`)}><span>{item.label}</span><small>›</small></button><div className="menu-submenu-dropdown" role="menu">{item.children.map((child,j)=><button type="button" role="menuitem" key={j} disabled={child.disabled} title={child.hint} onClick={()=>{setOpenMenu(null);setOpenSubmenu(null);child.run?.();}}><span>{child.label}</span><small>{child.hint??(child.disabled?'待实现':'')}</small></button>)}</div></div>:<button type="button" role="menuitem" key={i} disabled={item.disabled} title={item.hint} onClick={()=>{setOpenMenu(null);setOpenSubmenu(null);item.run?.();}}><span>{item.label}</span><small>{item.hint??(item.disabled?'未实现':'')}</small></button>)}</div>}</div>)}</nav><div className="top-actions"><div className="window-controls"><button type="button" aria-label="最小化" title="最小化" onClick={()=>void getCurrentWindow().minimize()}>−</button><button type="button" aria-label="最大化/还原" title="最大化/还原" onClick={()=>void getCurrentWindow().toggleMaximize()}>□</button><button type="button" className="window-close" aria-label="关闭" title="关闭" onClick={()=>void requestApplicationClose()}>×</button></div></div><input ref={svgInputRef} type="file" accept=".svg,image/svg+xml" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void importSvgFile(file);e.currentTarget.value='';}}/><input ref={anyFileInputRef} type="file" accept=".ygs,.ygs3,.svg,.png,.jpg,.jpeg,.webp,.gif,.bmp,.pdf,.psd,.ai,.eps,.cdr" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void importAnyFile(file);e.currentTarget.value='';}}/></header><AppControlPanel showTrigger={false}/>
    <div className="controlbar" role="toolbar" aria-label="控制"><b>控制</b><span className="control-separator"/>{selectionBounds&&<><label>X <input aria-label="对象 X 坐标" type="number" value={formatDocumentValue(selectionBounds.minX,doc.units,doc.resolutionDpi)} step="0.01" onChange={e=>{const dx=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi)-selectionBounds.minX;if(Number.isFinite(dx))nudge(dx,0);}}/></label><label>Y <input aria-label="对象 Y 坐标" type="number" value={formatDocumentValue(selectionBounds.minY,doc.units,doc.resolutionDpi)} step="0.01" onChange={e=>{const dy=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi)-selectionBounds.minY;if(Number.isFinite(dy))nudge(0,dy);}}/></label><label>W <input aria-label="对象宽度" type="number" min="0.0001" value={formatDocumentValue(selectionBounds.width,doc.units,doc.resolutionDpi)} step="0.01" onChange={e=>{const w=Math.max(0.0001,toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi));if(Number.isFinite(w))scaleSelection(w/Math.max(0.0001,selectionBounds.width),1);}}/></label><label>H <input aria-label="对象高度" type="number" min="0.0001" value={formatDocumentValue(selectionBounds.height,doc.units,doc.resolutionDpi)} step="0.01" onChange={e=>{const h=Math.max(0.0001,toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi));if(Number.isFinite(h))scaleSelection(1,h/Math.max(0.0001,selectionBounds.height));}}/></label><button onClick={()=>rotateSelection(-90)}>旋转 -90°</button><button onClick={()=>rotateSelection(90)}>旋转 +90°</button><button onClick={()=>setHistory({type:'command',command:{type:'object.reorder',id:selection.objectIds[0],direction:'up'}})} disabled={!selection.objectIds.length}>置于顶层</button></>}<label>单位 <select value={doc.units} onChange={e=>setHistory({type:'replace',document:{...doc,units:e.target.value as typeof doc.units}})}><option value="px">px</option><option value="mm">mm</option><option value="cm">cm</option><option value="in">in</option><option value="pt">pt</option></select></label><ColorPickerControl variant="toolbar" title="填充颜色" value={activeColor} onChange={color=>applyColorToSelection('fill',color)}/><ColorPickerControl variant="toolbar" title="描边颜色" value={activeStrokeColor} onChange={color=>applyColorToSelection('stroke',color)}/><label>描边宽度 <input type="number" min="0" max="500" value={brushSize} onChange={e=>{const width=Math.max(0,Number(e.target.value)||0);setBrushSize(width);updateSelectedStroke({strokeWidth:width});}}/></label><button ref={strokePanelTriggerRef} type="button" className={strokePanelOpen?'stroke-panel-trigger active':'stroke-panel-trigger'} onClick={()=>setStrokePanelOpen(v=>!v)}>描边面板 ▾</button>{strokePanelOpen&&createPortal(<div className="stroke-panel-popover" style={{position:'fixed',top:strokePanelPosition.top,left:strokePanelPosition.left,zIndex:20000}}><b>描边</b><div className="stroke-panel-row"><label>端点 <select value={(selectedObjects[0] as any)?.strokeLinecap??'round'} onChange={e=>updateSelectedStroke({strokeLinecap:e.target.value as 'butt'|'round'|'square'})}><option value="butt">平头</option><option value="round">圆头</option><option value="square">方头</option></select></label><label>连接 <select value={(selectedObjects[0] as any)?.strokeLinejoin??'round'} onChange={e=>updateSelectedStroke({strokeLinejoin:e.target.value as 'miter'|'round'|'bevel'})}><option value="miter">尖角</option><option value="round">圆角</option><option value="bevel">斜角</option></select></label></div><label>斜接限制 <input type="number" min="1" max="100" value={(selectedObjects[0] as any)?.strokeMiterlimit??4} onChange={e=>updateSelectedStroke({strokeMiterlimit:Math.max(1,Number(e.target.value)||1)})}/></label><label>虚线样式 <select value={(selectedObjects[0] as any)?.strokeDasharray??''} onChange={e=>updateSelectedStroke({strokeDasharray:e.target.value||null})}><option value="">实线</option><option value="8 4">短虚线</option><option value="16 6">长虚线</option><option value="2 4">点线</option><option value="12 4 2 4">点划线</option></select></label><div className="stroke-panel-divider"/><b>变量宽度配置文件</b><label>配置文件 <select defaultValue="uniform" onChange={e=>applyVariableWidthProfile(e.target.value as 'uniform'|'taper-start'|'taper-end'|'taper-both'|'pressure')}><option value="uniform">均匀宽度</option><option value="taper-start">起笔渐细</option><option value="taper-end">收笔渐细</option><option value="taper-both">两端渐细</option><option value="pressure">压力波动</option></select></label><small>应用后转换为可编辑闭合矢量轮廓，可撤销。</small><div className="stroke-panel-divider"/><b>画笔自定义</b><div className="stroke-brush-presets"><button onClick={()=>updateSelectedStroke({strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round',strokeDasharray:null})}>圆头笔</button><button onClick={()=>updateSelectedStroke({strokeWidth:4,strokeLinecap:'butt',strokeLinejoin:'bevel',strokeDasharray:null})}>平头笔</button><button onClick={()=>updateSelectedStroke({strokeWidth:6,strokeLinecap:'square',strokeLinejoin:'miter',strokeDasharray:null})}>粗线笔</button></div><label>笔刷宽度 <input type="number" min="0.1" max="500" step="0.1" value={(selectedObjects[0] as any)?.strokeWidth??brushSize} onChange={e=>updateSelectedStroke({strokeWidth:Math.max(0.1,Number(e.target.value)||0.1)})}/></label></div>,document.body)}{selectedObjects[0]?.kind==='text'&&<><label>字体 <select value={(selectedObjects[0].geometry as any).fontFamily} onChange={e=>updateSelectedText({fontFamily:e.target.value})}>{installedFonts.map(f=><option key={f}>{f}</option>)}</select></label><label>字号 <input type="number" min="1" max="2000" value={(selectedObjects[0].geometry as any).fontSize} onChange={e=>updateSelectedText({fontSize:Math.max(1,Number(e.target.value)||1)})}/></label></>}<span className="control-spacer"/></div>
    <div className="document-tabbar" role="tablist" aria-label="打开的文档">{documentTabs.map(tab=><div key={tab.id} className={tab.id===activeDocumentTabId?'document-tab active':'document-tab'}><button type="button" role="tab" aria-selected={tab.id===activeDocumentTabId} title={tab.history.document.name} onClick={()=>switchDocumentTab(tab.id)}><span className="document-tab-name">{tab.history.document.name||'未命名设计'}{tab.history.past.length?'*':''}</span><span className="document-tab-meta">@ {tab.id===activeDocumentTabId?Math.round(viewport.zoom*100):Math.round(tab.viewport.zoom*100)}%（{tab.history.document.colorMode==='CMYK'?'CMYK':'RGB'}）</span></button><button type="button" className="document-tab-close" aria-label={`关闭 ${tab.history.document.name}`} title="关闭文档" onClick={()=>closeDocumentTab(tab.id)}>×</button></div>)}<button type="button" className="document-tab-add" title="新建文档" onClick={newDocument}>＋</button></div>
    <div className="workspace">
      {!workspaceModalOpen && leftOpen && <aside className="left-panel tool-dock-layout" style={{transform:`translate(${leftDockX}px,${leftDockOffset}px)`}}>
        <div className="tool-dock" aria-label="工具栏">
          <div className="tool-dock-brand dock-drag-handle" title="按住拖动工具栏；松开后吸附左侧" onPointerDown={event=>{if(event.button!==0)return;event.currentTarget.setPointerCapture(event.pointerId);setDockDrag({side:"left",pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,offsetX:leftDockX,offsetY:leftDockOffset});}} onPointerMove={event=>{if(dockDrag?.side==="left"&&dockDrag.pointerId===event.pointerId){setLeftDockOffset(Math.max(-window.innerHeight/2,Math.min(window.innerHeight/2,dockDrag.offsetY+event.clientY-dockDrag.startY)));setLeftDockX(Math.max(-220,Math.min(window.innerWidth-80,dockDrag.offsetX+event.clientX-dockDrag.startX)));}}} onPointerUp={event=>{if(dockDrag?.side==="left"&&dockDrag.pointerId===event.pointerId){setLeftDockOffset(Math.abs(leftDockOffset)<70?0:Math.max(0,Math.min(window.innerHeight-120,leftDockOffset)));setLeftDockX(leftDockX<70?0:window.innerWidth-(leftDockX+78)<70?Math.max(0,window.innerWidth-78):Math.max(0,Math.min(window.innerWidth-78,leftDockX)));setDockDrag(null);}}}><span>Y</span><small>拖动</small></div>
          <div className="tool-dock-scroll">
            {[
              [{icon:MousePointer2,label:'选择工具',key:'select',shortcut:'V'},{icon:Hand,label:'抓手工具',key:'hand',shortcut:'H'}],
              [{icon:SquareDashed,label:'矩形选框工具',key:'marquee-rect',shortcut:'M'},{icon:CircleDashed,label:'圆形选框工具',key:'marquee-ellipse',shortcut:'M'}],
              [{icon:Crop,label:'裁切工具',key:'crop',shortcut:'C'},{icon:Hexagon,label:'多边形工具',key:'polygon',shortcut:'P'}],
              [{icon:PenTool,label:'钢笔工具',key:'pen',shortcut:'P'}],
              [{icon:Square,label:'矩形工具',key:'rect',shortcut:'U'},{icon:Circle,label:'椭圆工具',key:'ellipse',shortcut:'U'}],
              [{icon:Triangle,label:'三角形',key:'triangle',shortcut:''},{icon:Star,label:'常见图形 / 星形',key:'star',shortcut:''}],
              [{icon:Wand2,label:'形状生成器',key:'shape-builder',shortcut:'Shift+M'},{icon:MoveHorizontal,label:'宽度工具',key:'width',shortcut:'Shift+W'}],
              [{icon:Blend,label:'渐变工具',key:'gradient',shortcut:'G'},{icon:Blend,label:'交互式填充',key:'interactive-fill',shortcut:'G'}],
              [{icon:Brush,label:'画笔工具',key:'brush',shortcut:'B'},{icon:Eraser,label:'橡皮擦工具',key:'eraser',shortcut:'E'}],
              [{icon:Pipette,label:'吸管工具',key:'eyedropper',shortcut:'I'},{icon:PaintBucket,label:'油漆桶工具',key:'bucket',shortcut:'G'}],
              [{icon:Type,label:'文字工具',key:'text',shortcut:'T'}]
            ].map((group,index)=><div className="tool-dock-group" key={index}>
              {group.map(item=>{const Icon=item.key==='pen'?(activeTool==='pen-illustrator'?Move:activeTool==='bezier-corel'?Brush:activeTool==='curve3-corel'?Circle:activeTool==='curvature-illustrator'||activeTool==='pen-ps-curvature'?Wand2:activeTool==='pen-ps-freeform'?Brush:activeTool==='pen-ps-content-aware'?Wand2:activeTool==='pen-ps-add-anchor'||activeTool==='pen-ai-add-anchor'?Plus:activeTool==='pen-ps-delete-anchor'||activeTool==='pen-ai-delete-anchor'?Move:activeTool==='pen-ps-convert-point'||activeTool==='pen-ai-anchor'?MousePointer2:PenTool):item.key==='rect'?(activeTool==='line-segment'?Minus:activeTool==='arc'?Spline:activeTool==='spiral'?Orbit:activeTool==='rect-grid'?SquareDashed:activeTool==='polar-grid'?CircleDashed:Square):item.icon;const toolLabel=item.key==='rect'&&['line-segment','arc','spiral','rect-grid','polar-grid'].includes(activeTool)?({ 'line-segment':'直线段工具','arc':'弧形工具','spiral':'螺旋线工具','rect-grid':'矩形网格工具','polar-grid':'极坐标网格工具'} as Record<string,string>)[activeTool]:item.label;return <div className="dock-tool-cell" key={item.key}><button type="button" className={(item.key==='pen'?['pen-photoshop','pen-illustrator','bezier-corel','curve3-corel','curvature-illustrator','pen-ps-freeform','pen-ps-content-aware','pen-ps-curvature','pen-ps-add-anchor','pen-ps-delete-anchor','pen-ps-convert-point','pen-ai-add-anchor','pen-ai-delete-anchor','pen-ai-anchor'].includes(activeTool):item.key==='select'?(activeTool==='select'||activeTool==='node'):activeTool===item.key)?'dock-tool active':'dock-tool'} title={`${item.key==='pen'&&activeTool==='pen-photoshop'?'钢笔工具（Photoshop）':activeTool==='pen-illustrator'?'矢量钢笔工具（Illustrator）':activeTool==='bezier-corel'?'贝塞尔工具（CorelDRAW）':activeTool==='curve3-corel'?'3点曲线工具（CorelDRAW）':activeTool==='curvature-illustrator'?'弯曲钢笔工具（Illustrator）':activeTool==='pen-ps-freeform'?'自由钢笔工具':activeTool==='pen-ps-content-aware'?'内容感知描摹工具':activeTool==='pen-ps-curvature'?'弯度钢笔工具':activeTool==='pen-ps-add-anchor'||activeTool==='pen-ai-add-anchor'?'添加锚点工具':activeTool==='pen-ps-delete-anchor'||activeTool==='pen-ai-delete-anchor'?'删除锚点工具':activeTool==='pen-ps-convert-point'?'转换点工具':activeTool==='pen-ai-anchor'?'锚点工具':toolLabel} (${item.shortcut})`} aria-label={item.key==='pen'?(activeTool==='pen-photoshop'?'钢笔工具（Photoshop）':activeTool==='pen-illustrator'?'矢量钢笔工具（Illustrator）':activeTool==='bezier-corel'?'贝塞尔工具（CorelDRAW）':activeTool==='curve3-corel'?'3点曲线工具（CorelDRAW）':activeTool==='curvature-illustrator'?'弯曲钢笔工具（Illustrator）':activeTool==='pen-ps-freeform'?'自由钢笔工具':activeTool==='pen-ps-content-aware'?'内容感知描摹工具':activeTool==='pen-ps-curvature'?'弯度钢笔工具':activeTool==='pen-ps-add-anchor'||activeTool==='pen-ai-add-anchor'?'添加锚点工具':activeTool==='pen-ps-delete-anchor'||activeTool==='pen-ai-delete-anchor'?'删除锚点工具':activeTool==='pen-ps-convert-point'?'转换点工具':activeTool==='pen-ai-anchor'?'锚点工具':toolLabel):toolLabel} aria-pressed={item.key==='pen'?['pen-photoshop','pen-illustrator','bezier-corel','curve3-corel','curvature-illustrator','pen-ps-freeform','pen-ps-content-aware','pen-ps-curvature','pen-ps-add-anchor','pen-ps-delete-anchor','pen-ps-convert-point','pen-ai-add-anchor','pen-ai-delete-anchor','pen-ai-anchor'].includes(activeTool):item.key==='select'?(activeTool==='select'||activeTool==='node'):activeTool===item.key} onClick={()=>{setSelectionFlyoutOpen(false);setActiveTool(item.key==='pen'?'pen-photoshop':item.key);if(item.key==='pen'){setPenFlyoutOpen(false);setPenContextMenu(null);}if(item.key==='polygon'){setPendingShape('polygon');setShapeDialog('polygon');}else if(item.key==='star'){setPendingShape('star');setShapeDialog('star');}else{if(item.key!=='pen'){setPenPoints([]);setPenNodes([]);}}}}>
                <Icon size={19} strokeWidth={1.8}/><span className="dock-tool-shortcut">{item.shortcut}</span>
              </button>{item.key==='select'&&<button type="button" className="tool-corner-flyout" title="选择工具组" aria-label="选择工具组" onClick={event=>{event.stopPropagation();setPenFlyoutOpen(false);setShapeFlyoutOpen(false);setCommonShapeFlyoutOpen(false);setSelectionFlyoutOpen(v=>!v);}}>▾</button>}{item.key==='pen'&&<button type="button" className="tool-corner-flyout" title="钢笔工具组" aria-label="钢笔工具组" onClick={event=>{event.stopPropagation();setShapeFlyoutOpen(false);setCommonShapeFlyoutOpen(false);setPenFlyoutOpen(v=>!v);}}>▾</button>}{item.key==='rect'&&<button type="button" className="tool-corner-flyout" title="矩形工具组" aria-label="矩形工具组" onClick={event=>{event.stopPropagation();setCommonShapeFlyoutOpen(false);setShapeFlyoutOpen(v=>!v);}}>▾</button>}{item.key==='polygon'&&<button type="button" className="tool-corner-flyout" title="常见图形" aria-label="常见图形" onClick={event=>{event.stopPropagation();setShapeFlyoutOpen(false);setCommonShapeFlyoutOpen(v=>!v);}}>▾</button>}</div>;})}
            </div>)}
          </div>
          {selectionFlyoutOpen&&<div className="common-shapes-flyout selection-tools-flyout"><b>选择工具组</b>{[{label:'选择工具',tool:'select',icon:MousePointer2,desc:'选择、移动与复制对象'},{label:'直接选择工具',tool:'node',icon:MousePointer2,desc:'编辑路径锚点，并直接变换所选对象'}].map(item=><button type="button" key={item.tool} className={activeTool===item.tool?'active':''} title={item.desc} onClick={()=>{setSelectionFlyoutOpen(false);setObjectContextMenu(null);setContextTransformEditor(null);setActiveTool(item.tool);setPenPoints([]);setPenNodes([]);}}><item.icon size={15}/><span>{item.label}</span></button>)}</div>}{penFlyoutOpen&&<div className="common-shapes-flyout pen-tools-flyout"><b>钢笔工具组</b>{[{label:'钢笔工具（Photoshop）',tool:'pen-photoshop',icon:PenTool,desc:'角点、曲线手柄与闭合路径'},{label:'矢量钢笔工具（Illustrator）',tool:'pen-illustrator',icon:Move,desc:'矢量锚点与路径编辑'},{label:'贝塞尔工具（CorelDRAW）',tool:'bezier-corel',icon:Brush,desc:'单击与拖动创建贝塞尔节点'},{label:'3点曲线工具（CorelDRAW）',tool:'curve3-corel',icon:Circle,desc:'依次指定起点、终点和弧线经过点'},{label:'弯曲钢笔工具（Illustrator）',tool:'curvature-illustrator',icon:Wand2,desc:'自动平滑连续曲线'}].map(item=><button type="button" key={item.tool} className={activeTool===item.tool?'active':''} title={item.desc} onClick={()=>{setPenFlyoutOpen(false);setPenContextMenu(null);setActiveTool(item.tool);setPenPoints([]);setPenNodes([]);setCurve3Points([]);setCurve3PreviewPoint(null);}}><item.icon size={15}/><span>{item.label}</span></button>)}</div>}{shapeFlyoutOpen&&<div className="common-shapes-flyout rectangle-tools-flyout"><b>矩形工具组</b>{[{label:'矩形工具',tool:'rect',icon:Square},{label:'直线段工具',tool:'line-segment',icon:Minus},{label:'弧形工具',tool:'arc',icon:Spline},{label:'螺旋线工具',tool:'spiral',icon:Orbit},{label:'矩形网格工具',tool:'rect-grid',icon:SquareDashed},{label:'极坐标网格工具',tool:'polar-grid',icon:CircleDashed}].map(item=><button key={item.tool} className={activeTool===item.tool?'active':''} onClick={()=>{setShapeFlyoutOpen(false);setActiveTool(item.tool);setPenPoints([]);setPenNodes([]);}}><item.icon size={15}/><span>{item.label}</span></button>)}</div>}{commonShapeFlyoutOpen&&<div className="common-shapes-flyout common-tools-flyout"><b>常见图形</b>{[{label:'三角形',tool:'triangle',icon:Triangle},{label:'五边形',tool:'polygon5',icon:Hexagon},{label:'六边形',tool:'polygon6',icon:Hexagon},{label:'星形',tool:'star',icon:Star}].map(item=><button key={item.tool} onClick={()=>{setCommonShapeFlyoutOpen(false);if(item.tool==='star'){setPendingShape('star');setShapeDialog('star');setActiveTool('star');}else if(item.tool==='polygon5'||item.tool==='polygon6'){setPolygonSides(item.tool==='polygon5'?5:6);setPendingShape('polygon');setShapeDialog('polygon');setActiveTool('polygon');}else setActiveTool(item.tool);}}><item.icon size={15}/><span>{item.label}</span></button>)}</div>}
          <div className="dock-colors dock-colors-ai">
            <div className="dock-color-pair">
              <div className={activeColorTarget==='fill'?'dock-color-target active':'dock-color-target'} title="填充颜色" onPointerDown={()=>setActiveColorTarget('fill')}><ColorPickerControl variant="dock" title="填充颜色" value={activeColor} onChange={color=>applyColorToSelection('fill',color)} onAppearancePickMode={beginAppearancePick} gradient={(selectedObjects[0]&&selectedObjects[0].kind!=='image'?(selectedObjects[0] as import('./core/model').VectorObject).gradient:null)??null} onGradientChange={gradient=>applyGradientToSelection('fill',gradient)}/></div>
              <div className={activeColorTarget==='stroke'?'dock-color-target active':'dock-color-target'} title="描边颜色" onPointerDown={()=>setActiveColorTarget('stroke')}><ColorPickerControl variant="dock" title="描边颜色" value={activeStrokeColor} onChange={color=>applyColorToSelection('stroke',color)} onAppearancePickMode={beginAppearancePick} gradient={(selectedObjects[0]&&selectedObjects[0].kind!=='image'?(selectedObjects[0] as import('./core/model').VectorObject).strokeGradient:null)??null} onGradientChange={gradient=>applyGradientToSelection('stroke',gradient)}/></div>
            </div>
            
            <button type="button" className="dock-color-reset" title="恢复默认填充和描边颜色" onClick={()=>{setActiveColor('#8d6bea');setActiveStrokeColor('#000000');}}>↺</button>
            <span>填充 / 描边</span>
          </div>
          <div className="dock-utility-group" aria-label="编辑与视图快捷操作">
            
            <button className="dock-utility-button" type="button" title="撤销（Ctrl+Z）" aria-label="撤销" disabled={!history.past.length} onClick={()=>setHistory({type:'undo'})}><Undo2 size={17}/></button>
            <button className="dock-utility-button" type="button" title="重做（Ctrl+Y）" aria-label="重做" disabled={!history.future.length} onClick={()=>setHistory({type:'redo'})}><Redo2 size={17}/></button>
            <button className="dock-utility-button" type="button" title="缩小视图" aria-label="缩小视图" onClick={()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom/1.2))}><ZoomOut size={16}/></button>
            <button className="dock-utility-button" type="button" title="放大视图" aria-label="放大视图" onClick={()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom*1.2))}><ZoomIn size={16}/></button>
          </div>
          <button className="dock-bottom-button" type="button" title="新建画板" onClick={addArtboard}><Plus size={17}/></button>
        </div>
        </aside>}
      <main className="canvas-area"><div className="canvas-toolbar"><span><button type="button" className={activeTool==='artboard-move'?'active':''} title="画板移动工具：拖动画板离开原位，松开后放置" onClick={()=>setActiveTool(activeTool==='artboard-move'?'select':'artboard-move')}>画板移动</button> {showArtboardNames?`${artboard.name} · `:""}{['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)?'钢笔：单击创建角点，按住拖动创建 Bézier 手柄，双击或 Enter 结束':activeTool==='curve3-corel'?'3点曲线：依次点击起点、终点和曲线经过点':activeTool==='pen-ps-freeform'?'自由钢笔：按住鼠标沿轮廓拖动绘制':activeTool==='pen-ps-content-aware'?'内容感知描摹：沿对象边缘拖动，生成平滑描摹路径':activeTool==='pen-ps-add-anchor'||activeTool==='pen-ai-add-anchor'?'添加锚点：点击现有路径线段':activeTool==='pen-ps-delete-anchor'||activeTool==='pen-ai-delete-anchor'?'删除锚点：点击路径上的锚点':activeTool==='pen-ps-convert-point'?'转换点：点击锚点切换角点与平滑点':activeTool==='pen-ai-anchor'?'锚点：拖动锚点或 Bézier 控制柄':activeTool==='brush'?'画笔：拖动绘制 SVG 矢量笔迹':activeTool==='eraser'?'橡皮擦：拖动以非破坏式图层蒙版擦除':activeTool==='node'?'直接选择工具：选择对象并编辑路径锚点与 Bézier 手柄':activeTool==='eyedropper'?'滴管：点击对象吸取填充/描边颜色':activeTool==='bucket'?'油漆桶：点击对象填充前景色':activeTool==='gradient'?'渐变工具：在矢量对象上拖动以设置渐变方向':activeTool==='artboard-move'?'画板移动：按住画板拖动，松开即可放置':selection.objectIds.length?`已选 ${selection.objectIds.length} 个对象`:'选择工具：拖动对象、自由变换；可切换透视/扭曲模式并拖动四角'}</span><div><button title="撤销" onClick={()=>setHistory({type:'undo'})} disabled={!history.past.length}><Undo2 size={14}/></button><button title="重做" onClick={()=>setHistory({type:'redo'})} disabled={!history.future.length}><Redo2 size={14}/></button><button onClick={()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom/1.2))}><ZoomOut size={15}/></button><span>{zoomLabel}</span><button onClick={()=>setViewport(v=>zoomAt(v,{x:500,y:350},v.zoom*1.2))}><ZoomIn size={15}/></button><button onClick={fitArtboards}>适合全部画板</button><span className="canvas-workspace-label">画板工作区</span><button onClick={()=>setTransformMode(m=>m==='free'?'perspective':m==='perspective'?'distort':'free')}>变换模式：{transformMode==='free'?'自由':transformMode==='perspective'?'透视':'扭曲'}</button></div></div><div className={drag?.kind==='pan'?'canvas-stage panning':activeTool==='hand'?'canvas-stage hand-tool-active':'canvas-stage'} ref={stageRef} onPointerDown={onPointerDown} onClick={event=>{setObjectContextMenu(null);onStageClick(event);}} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancelDrag} onDoubleClick={event=>{if(['pen-photoshop','pen-illustrator','bezier-corel','curvature-illustrator','pen-ps-curvature'].includes(activeTool)){finishPenPath(false);return;}if(activeTool==='polygon'){finishPolygon();return;}const point=stagePoint(event,event.currentTarget);const hit=hitTest(objects,point,8/viewport.zoom);const object=hit?doc.objects[hit.id]:null;if(object?.kind==='text'){const g=object.geometry as {x:number;y:number;text:string;fontSize:number;fontFamily:string;fontWeight?:string;fontStyle?:string};const affine=applyMatrix({x:g.x,y:g.y},object.transform),world=object.projectiveTransform?applyProjective(affine,object.projectiveTransform):affine;setSelection({objectIds:[object.id],activeObjectId:object.id,artboardId:artboard.id});textEditorCommitted.current=false;setTextEditor({id:object.id,value:g.text,screenX:viewport.panX+(artboard.x+world.x)*viewport.zoom,screenY:viewport.panY+(artboard.y+world.y)*viewport.zoom,fontSize:g.fontSize,fontFamily:g.fontFamily,fontWeight:g.fontWeight??'400',fontStyle:g.fontStyle??'normal',color:(object as import('./core/model').VectorObject).fill??'#111111'});}}} onWheel={onWheel} onContextMenu={handleStageContextMenu}>
        {showRulers&&(()=>{const stage=stageRef.current?.getBoundingClientRect(),w=stage?.width??1200,h=stage?.height??800,step=viewport.zoom>1.5?10:viewport.zoom>.55?50:100,startX=Math.floor((-viewport.panX/viewport.zoom)/step)*step,startY=Math.floor((-viewport.panY/viewport.zoom)/step)*step;return <><div className="ruler-corner"/><div className="ruler-horizontal" title="点击标尺创建垂直参考线" onPointerDown={event=>event.stopPropagation()} onClick={event=>{const rect=stageRef.current?.getBoundingClientRect();if(!rect)return;const position=(event.clientX-rect.left-viewport.panX)/viewport.zoom-artboard.x;if(position>=0&&position<=artboard.width)setHistory({type:'command',command:{type:'guide.add',guide:{id:createId('guide'),axis:'x',position,artboardId:artboard.id,scope:'artboard'}}});}}>{Array.from({length:Math.ceil(w/(step*viewport.zoom))+3},(_,i)=>{const value=startX+i*step,x=viewport.panX+(artboard.x+value)*viewport.zoom;return <span key={i} className="ruler-tick" style={{left:x-24}}><i/><small>{value}</small></span>})}</div><div className="ruler-vertical" title="点击标尺创建水平参考线" onPointerDown={event=>event.stopPropagation()} onClick={event=>{const rect=stageRef.current?.getBoundingClientRect();if(!rect)return;const position=(event.clientY-rect.top-viewport.panY)/viewport.zoom-artboard.y;if(position>=0&&position<=artboard.height)setHistory({type:'command',command:{type:'guide.add',guide:{id:createId('guide'),axis:'y',position,artboardId:artboard.id,scope:'artboard'}}});}}>{Array.from({length:Math.ceil(h/(step*viewport.zoom))+3},(_,i)=>{const value=startY+i*step,y=viewport.panY+(artboard.y+value)*viewport.zoom;return <span key={i} className="ruler-tick" style={{top:y-24}}><i/><small>{value}</small></span>})}</div></>})()}
        <div className={showGrid||showPixelGrid?(showPixelGrid?"stage-grid pixel-grid":"stage-grid"):"stage-grid hidden"}/>{curve3Points.length===2&&curve3PreviewPoint&&(()=>{const preview=createThreePointCurvePath(curve3Points[0],curve3Points[1],curve3PreviewPoint);return <svg aria-hidden="true" style={{position:'absolute',left:viewport.panX+artboard.x*viewport.zoom,top:viewport.panY+artboard.y*viewport.zoom,width:artboard.width*viewport.zoom,height:artboard.height*viewport.zoom,overflow:'visible',pointerEvents:'none',zIndex:950}} viewBox={`0 0 ${artboard.width} ${artboard.height}`}><path d={buildPenPreviewD(preview.nodes)} fill="none" stroke="#48a9ff" strokeWidth={2/viewport.zoom} strokeDasharray="5 4"/><circle cx={curve3PreviewPoint.x} cy={curve3PreviewPoint.y} r={4/viewport.zoom} fill="#48a9ff"/></svg>})()}{pixelSelection&&<div className={pixelSelection.shape==='ellipse'?'pixel-selection-outline ellipse':'pixel-selection-outline'} style={{left:(artboard.x+pixelSelection.x)*viewport.zoom+viewport.panX,top:(artboard.y+pixelSelection.y)*viewport.zoom+viewport.panY,width:pixelSelection.width*viewport.zoom,height:pixelSelection.height*viewport.zoom}}/>}{penPathSelection&&penPathSelection.artboardId===artboard.id&&<svg className="pen-preview" style={{left:viewport.panX+artboard.x*viewport.zoom,top:viewport.panY+artboard.y*viewport.zoom,width:artboard.width*viewport.zoom,height:artboard.height*viewport.zoom}} viewBox={`0 0 ${artboard.width} ${artboard.height}`}><path d={buildPenPreviewD(nodePreview?.id==='__pen-selection__'?nodePreview.geometry.nodes:penPathSelection.path.nodes,undefined,true)} fill="none" stroke={penPathSelection.active?'#fff':'#2687ef'} strokeWidth={(penPathSelection.active?4:2)/viewport.zoom} strokeDasharray={penPathSelection.active?`${7/viewport.zoom} ${5/viewport.zoom}`:undefined}/>{penPathSelection.active&&<path d={buildPenPreviewD(nodePreview?.id==='__pen-selection__'?nodePreview.geometry.nodes:penPathSelection.path.nodes,undefined,true)} fill="none" stroke="#111" strokeWidth={1/viewport.zoom} strokeDasharray={penPathSelection.active?String(7/viewport.zoom)+' '+String(5/viewport.zoom):undefined}/>}{(activeTool==='node'||activeTool==='pen-ai-anchor')&&(nodePreview?.id==='__pen-selection__'?nodePreview.geometry:penPathSelection.path).nodes.map((node,index)=><g key={index}>{node.inHandle&&<><line x1={node.anchor.x} y1={node.anchor.y} x2={node.inHandle.x} y2={node.inHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={node.inHandle.x} cy={node.inHandle.y} r={3/viewport.zoom} fill="#2687ef"/></>}{node.outHandle&&<><line x1={node.anchor.x} y1={node.anchor.y} x2={node.outHandle.x} y2={node.outHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={node.outHandle.x} cy={node.outHandle.y} r={3/viewport.zoom} fill="#2687ef"/></>}<circle cx={node.anchor.x} cy={node.anchor.y} r={4/viewport.zoom} fill="#fff" stroke="#2687ef" strokeWidth={1.5/viewport.zoom}/></g>)}</svg>}{textEditor&&<textarea key={textEditor.id} ref={textEditorRef} autoFocus spellCheck={false} wrap="off" className="canvas-text-editor" onPointerDown={event=>event.stopPropagation()} onPointerMove={event=>event.stopPropagation()} onPointerUp={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()} aria-label="在画布上输入文字" value={textEditor.value} style={{left:textEditor.screenX,top:textEditor.screenY-textEditor.fontSize*viewport.zoom,fontFamily:textEditor.fontFamily,fontSize:textEditor.fontSize*viewport.zoom,fontWeight:textEditor.fontWeight,fontStyle:textEditor.fontStyle,color:textEditor.color,width:Math.max(80,textEditor.value.length*textEditor.fontSize*.68)*viewport.zoom,minWidth:0,height:Math.max(1,textEditor.value.split('\n').length)*textEditor.fontSize*1.45*viewport.zoom,pointerEvents:'auto',zIndex:10000}} onChange={event=>setTextEditor(current=>current?{...current,value:event.target.value}:current)} onBlur={commitTextEditor} onKeyDown={event=>{event.stopPropagation();if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();commitTextEditor();}else if(event.key==='Escape'){event.preventDefault();cancelTextEditor();}}} placeholder="输入文字…（Ctrl+Enter 完成）"/>}{doc.artboards.map(board=>{const draggedBoard=artboardDragPreview?.id===board.id?{...board,x:artboardDragPreview.x,y:artboardDragPreview.y}:board;const displayBoard=infiniteCanvas?{...draggedBoard,x:draggedBoard.x-infiniteCanvasOffset,y:draggedBoard.y-infiniteCanvasOffset,width:infiniteCanvasExtent,height:infiniteCanvasExtent,background:'transparent' as const}:draggedBoard;return <Fragment key={board.id}>{!infiniteCanvas&&<div className="artboard-shadow" aria-hidden="true" style={{pointerEvents:'none',left:viewport.panX+displayBoard.x*viewport.zoom,top:viewport.panY+displayBoard.y*viewport.zoom,width:displayBoard.width*viewport.zoom,height:displayBoard.height*viewport.zoom,background:displayBoard.background==='transparent'?'repeating-conic-gradient(#e5e7eb 0% 25%,#ffffff 0% 50%) 50% / 18px 18px':displayBoard.background}}/>}<SvgArtboard infiniteOffset={infiniteCanvas?infiniteCanvasOffset:undefined} infiniteDocument={infiniteCanvas?{width:board.width,height:board.height,background:board.background}:undefined} artboard={displayBoard} objects={nodePreview||warpPreview?{...doc.objects,...(nodePreview?{[nodePreview.id]:{...(doc.objects[nodePreview.id] as EditorObject),geometry:nodePreview.geometry} as EditorObject}:{}),...(warpPreview&&doc.objects[warpPreview.id]&&doc.objects[warpPreview.id].kind!=='image'?{[warpPreview.id]:{...doc.objects[warpPreview.id],...(warpPreview.mesh?{warpMesh:warpPreview.mesh}:{}),...(warpPreview.pins?{puppetPins:warpPreview.pins}:{})} as EditorObject}:{})}:doc.objects} assets={doc.assets} viewport={viewport} previewTransforms={board.id===artboard.id?previewTransforms:{}} previewProjectives={board.id===artboard.id?previewProjectives:{}} selectionBounds={board.id===artboard.id?previewBounds:null} marquee={board.id===artboard.id?marquee:null} guides={showGuides?(doc.guides??[]).filter(guide=>guide.scope==='canvas'||guide.artboardId===board.id||(!guide.artboardId&&board.id===artboard.id)).map(guide=>guide.scope==='canvas'?{...guide,position:guide.position-(guide.axis==='x'?board.x:board.y)}:guide):[]} showGoldenGuides={showGoldenGuides} packaging={board.id===artboard.id?doc.packaging:undefined} layers={doc.layers} adjustments={doc.adjustments} active={board.id===artboard.id} transformMode={transformMode} warpControlPoints={board.id===artboard.id?warpControlPoints:[]} puppetControlPoints={board.id===artboard.id?puppetControlPoints:[]}/></Fragment>;})}{(curve3Points.length>0)&&<svg className="pen-preview" style={{left:viewport.panX+(artboard.x-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,top:viewport.panY+(artboard.y-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,width:(infiniteCanvas?infiniteCanvasExtent:artboard.width)*viewport.zoom,height:(infiniteCanvas?infiniteCanvasExtent:artboard.height)*viewport.zoom}} viewBox={'0 0 '+(infiniteCanvas?infiniteCanvasExtent:artboard.width)+' '+(infiniteCanvas?infiniteCanvasExtent:artboard.height)}><g transform={infiniteCanvas?('translate('+infiniteCanvasOffset+' '+infiniteCanvasOffset+')'):undefined}>{curve3Points.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={4/viewport.zoom} fill="#fff" stroke="#e5a54b" strokeWidth={1.5/viewport.zoom}/>)}</g></svg>}{(penPoints.length>0||penHandlePreview)&&<svg className="pen-preview" style={{left:viewport.panX+(artboard.x-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,top:viewport.panY+(artboard.y-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,width:(infiniteCanvas?infiniteCanvasExtent:artboard.width)*viewport.zoom,height:(infiniteCanvas?infiniteCanvasExtent:artboard.height)*viewport.zoom}} viewBox={'0 0 '+(infiniteCanvas?infiniteCanvasExtent:artboard.width)+' '+(infiniteCanvas?infiniteCanvasExtent:artboard.height)}><g transform={infiniteCanvas?('translate('+infiniteCanvasOffset+' '+infiniteCanvasOffset+')'):undefined}><path d={buildPenPreviewD(penNodes,drag?.kind==='pen-handle'?{anchor:drag.start,handle:penHandlePreview}:undefined)} fill="none" stroke={activeColor} strokeWidth={2/viewport.zoom} strokeLinecap="round" strokeLinejoin="round"/>{penNodes.map((node,i)=><g key={`pen-node-${i}`}>{node.inHandle&&<><line x1={node.anchor.x} y1={node.anchor.y} x2={node.inHandle.x} y2={node.inHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={node.inHandle.x} cy={node.inHandle.y} r={3/viewport.zoom} fill="#2687ef"/></>}{node.outHandle&&<><line x1={node.anchor.x} y1={node.anchor.y} x2={node.outHandle.x} y2={node.outHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={node.outHandle.x} cy={node.outHandle.y} r={3/viewport.zoom} fill="#2687ef"/></>}</g>)}{penPoints.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={4/viewport.zoom} fill="#fff" stroke={activeColor} strokeWidth={1.5/viewport.zoom}/>)}{penHandlePreview&&penPoints.length>=0&&<g><line x1={penHandlePreview.x} y1={penHandlePreview.y} x2={drag?.start.x??penHandlePreview.x} y2={drag?.start.y??penHandlePreview.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={penHandlePreview.x} cy={penHandlePreview.y} r={3/viewport.zoom} fill="#2687ef"/></g>}</g></svg>}{drag?.kind==='stroke'&&<svg className="pen-preview" style={{left:viewport.panX+(artboard.x-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,top:viewport.panY+(artboard.y-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,width:(infiniteCanvas?infiniteCanvasExtent:artboard.width)*viewport.zoom,height:(infiniteCanvas?infiniteCanvasExtent:artboard.height)*viewport.zoom}} viewBox={'0 0 '+(infiniteCanvas?infiniteCanvasExtent:artboard.width)+' '+(infiniteCanvas?infiniteCanvasExtent:artboard.height)}><g transform={infiniteCanvas?('translate('+infiniteCanvasOffset+' '+infiniteCanvasOffset+')'):undefined}><polyline points={[...(drag.points??[drag.start]),drag.current].map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={drag.tool==='eraser'?'#ffffff':activeColor} strokeWidth={drag.tool==='eraser'?brushSize*2:brushSize} strokeLinecap="round" strokeLinejoin="round"/></g></svg>}{selection.objectIds.length===1&&doc.objects[selection.objectIds[0]]?.kind==='path'&&(activeTool==='node'||activeTool==='pen-ai-anchor')&&(()=>{const path=doc.objects[selection.objectIds[0]] as import('./core/model').VectorObject,g=(nodePreview?.id===path.id?nodePreview.geometry:path.geometry) as import('./core/model').VectorPath;return <svg className="node-handles" style={{left:viewport.panX+(artboard.x-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,top:viewport.panY+(artboard.y-(infiniteCanvas?infiniteCanvasOffset:0))*viewport.zoom,width:(infiniteCanvas?infiniteCanvasExtent:artboard.width)*viewport.zoom,height:(infiniteCanvas?infiniteCanvasExtent:artboard.height)*viewport.zoom}} viewBox={'0 0 '+(infiniteCanvas?infiniteCanvasExtent:artboard.width)+' '+(infiniteCanvas?infiniteCanvasExtent:artboard.height)}><g transform={infiniteCanvas?('translate('+infiniteCanvasOffset+' '+infiniteCanvasOffset+')'):undefined}>{g.nodes.map((node,i)=>{const mapNode=(p:Point)=>{const affine=applyMatrix(p,path.transform);return path.projectiveTransform?applyProjective(affine,path.projectiveTransform):affine;};const anchor=mapNode(node.anchor),inHandle=node.inHandle?mapNode(node.inHandle):null,outHandle=node.outHandle?mapNode(node.outHandle):null;return <g key={i}><circle cx={anchor.x} cy={anchor.y} r={5/viewport.zoom} fill="#fff" stroke="#2687ef" strokeWidth={1.5/viewport.zoom}/>{inHandle&&<><line x1={anchor.x} y1={anchor.y} x2={inHandle.x} y2={inHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={inHandle.x} cy={inHandle.y} r={3.5/viewport.zoom} fill="#2687ef"/></>}{outHandle&&<><line x1={anchor.x} y1={anchor.y} x2={outHandle.x} y2={outHandle.y} stroke="#2687ef" strokeWidth={1/viewport.zoom}/><circle cx={outHandle.x} cy={outHandle.y} r={3.5/viewport.zoom} fill="#2687ef"/></>}</g>;})}</g></svg>;})()}
        {!objects.length&&!drag&&<div className="welcome-hint">交互式选择与变换已接入<br/><span>先选择矩形或椭圆工具，在画板上拖拽绘制；再使用选择工具移动、缩放或旋转对象。</span></div>}
      {penContextMenu&&createPortal(<div className="pen-context-menu" style={{position:'fixed',left:penContextMenu.x,top:penContextMenu.y}} onPointerDown={event=>event.stopPropagation()}>{penContextMenu.family==='photoshop'?<><b>Photoshop 钢笔工具</b>{[{label:'钢笔工具',tool:'pen-photoshop',icon:PenTool,title:''},{label:'自由钢笔工具',tool:'pen-ps-freeform',icon:Brush,title:''},{label:'内容感知描摹工具',tool:'pen-ps-content-aware',icon:Wand2,title:'当前提供手动描摹与曲线平滑；图像边缘自动识别和吸附仍待实现'},{label:'弯度钢笔工具',tool:'pen-ps-curvature',icon:Circle,title:''},{label:'添加锚点工具',tool:'pen-ps-add-anchor',icon:Plus,title:''},{label:'删除锚点工具',tool:'pen-ps-delete-anchor',icon:Move,title:''},{label:'转换点工具',tool:'pen-ps-convert-point',icon:Circle,title:''}].map(item=><button type="button" key={item.tool} title={item.title} className={activeTool===item.tool?'active':''} onClick={()=>{setActiveTool(item.tool);setPenContextMenu(null);setPenPoints([]);setPenNodes([]);}}><item.icon size={14}/><span>{item.label}</span></button>)}</>:<><b>Illustrator 矢量钢笔工具</b>{[{label:'钢笔工具',tool:'pen-illustrator',icon:PenTool},{label:'添加锚点工具',tool:'pen-ai-add-anchor',icon:Plus},{label:'删除锚点工具',tool:'pen-ai-delete-anchor',icon:Move},{label:'锚点工具',tool:'pen-ai-anchor',icon:MousePointer2}].map(item=><button type="button" key={item.tool} className={activeTool===item.tool?'active':''} onClick={()=>{setActiveTool(item.tool);setPenContextMenu(null);}}><item.icon size={14}/><span>{item.label}</span></button>)}</>}</div>,document.body)}{objectContextMenu&&createPortal(<div className="object-context-menu" style={{position:'fixed',left:Math.min(objectContextMenu.x,window.innerWidth-250),top:Math.min(objectContextMenu.y,window.innerHeight-520)}} onPointerDown={event=>event.stopPropagation()} onContextMenu={event=>event.preventDefault()}><b>对象变换</b><button onClick={()=>{setTransformMode('free');setObjectContextMenu(null);}}>自由变换</button><div className="object-context-separator"/><b>缩放 / 旋转 / 斜切</b><button onClick={()=>applyContextTransform('scale')}>缩放…</button><button onClick={()=>applyContextTransform('rotate')}>旋转…</button><button onClick={()=>applyContextTransform('skew')}>斜切…</button>{contextTransformEditor&&<div className="context-transform-editor"><label>{contextTransformEditor.kind==='scale'?'缩放比例（%）':contextTransformEditor.kind==='rotate'?'旋转角度（°）':'斜切角度（°）'}<input type="number" min={contextTransformEditor.kind==='scale'?0.01:undefined} step="0.1" value={contextTransformEditor.value} onChange={event=>setContextTransformEditor(current=>current?{...current,value:event.target.value}:current)} onKeyDown={event=>{if(event.key==='Enter')applyContextTransform(contextTransformEditor.kind,Number(contextTransformEditor.value));}}/></label><div><button onClick={()=>applyContextTransform(contextTransformEditor.kind,Number(contextTransformEditor.value))}>应用</button><button onClick={()=>setContextTransformEditor(null)}>取消</button></div></div>}<button onClick={()=>{setTransformMode('distort');setObjectContextMenu(null);}}>扭曲</button><button onClick={()=>{setTransformMode('perspective');setObjectContextMenu(null);}}>透视</button><div className="object-context-separator"/><b>变形</b><button onClick={()=>applyWarpGridOperation("horizontal")}>水平拆分变形</button><button onClick={()=>applyWarpGridOperation("vertical")}>垂直拆分变形</button><button onClick={()=>applyWarpGridOperation("cross")}>交叉拆分变形</button><button onClick={()=>applyWarpGridOperation("remove")}>移去变形拆分</button><button onClick={convertSelectedWarpAnchors}>转换变形锚点</button><button onClick={()=>{setShowGuides(v=>!v);setObjectContextMenu(null);}}>切换参考线</button><button onClick={openContentAwareEditor}>内容识别缩放…</button><button onClick={startPuppetWarp}>操控变形</button><div className="object-context-separator"/><b>旋转对象</b><button onClick={()=>applyContextTransform('rotate180')}>旋转 180 度</button><button onClick={()=>applyContextTransform('rotate90cw')}>顺时针旋转 90 度</button><button onClick={()=>applyContextTransform('rotate90ccw')}>逆时针旋转 90 度</button><button onClick={()=>applyContextTransform('flipH')}>水平翻转</button><button onClick={()=>applyContextTransform('flipV')}>垂直翻转</button><button className="object-context-close" onClick={()=>setObjectContextMenu(null)}>关闭</button></div>,document.body)}</div></main>
      {contentAwareEditor&&createPortal(<div className="modal-backdrop" onPointerDown={event=>{if(event.target===event.currentTarget&&!contentAwareBusy)setContentAwareEditor(null);}}><section className="dialog-card content-aware-dialog" role="dialog" aria-modal="true" aria-label="内容识别缩放"><h3>内容识别缩放</h3><p>使用低能量接缝裁剪/插入改变位图像素尺寸，尽量保护高对比度主体。</p><label>目标宽度（px）<input type="number" min="1" max="8192" value={contentAwareEditor.width} onChange={event=>setContentAwareEditor(current=>current?{...current,width:event.target.value}:current)} /></label><label>目标高度（px）<input type="number" min="1" max="8192" value={contentAwareEditor.height} onChange={event=>setContentAwareEditor(current=>current?{...current,height:event.target.value}:current)} /></label><small>单次宽高变化总量最多 2048 像素；大图处理可能需要一些时间。</small><div className="dialog-actions"><button disabled={contentAwareBusy} onClick={()=>setContentAwareEditor(null)}>取消</button><button disabled={contentAwareBusy} onClick={()=>void applyContentAwareResize()}>{contentAwareBusy?'正在处理…':'应用内容识别缩放'}</button></div></section></div>,document.body)}
      {!workspaceModalOpen && rightOpen && <aside className={rightPanelExpanded?"right-panel expanded":"right-panel"} style={{transform:`translate(${rightDockX}px,${rightDockOffset}px)`}}><div className="right-panel-rail"><div className="right-panel-rail-drag-handle" title="按住拖动右侧工具栏" onPointerDown={event=>{if(event.button!==0)return;event.currentTarget.setPointerCapture(event.pointerId);setDockDrag({side:"right",pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,offsetX:rightDockX,offsetY:rightDockOffset});}} onPointerMove={event=>{if(dockDrag?.side==="right"&&dockDrag.pointerId===event.pointerId){setRightDockOffset(Math.max(-window.innerHeight/2,Math.min(window.innerHeight/2,dockDrag.offsetY+event.clientY-dockDrag.startY)));setRightDockX(Math.max(-window.innerWidth+80,Math.min(220,dockDrag.offsetX+event.clientX-dockDrag.startX)));}}} onPointerUp={event=>{if(dockDrag?.side==="right"&&dockDrag.pointerId===event.pointerId){setRightDockOffset(Math.abs(rightDockOffset)<70?0:Math.max(0,Math.min(window.innerHeight-120,rightDockOffset)));setRightDockX(rightDockX>-70?0:rightDockX<(42-window.innerWidth+70)?42-window.innerWidth:Math.min(0,Math.max(42-window.innerWidth,rightDockX)));setDockDrag(null);}}}><span>⋮⋮</span></div><button title="属性面板" onClick={()=>{const isSame=rightPanelMode==="properties";setRightPanelMode("properties");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><SlidersHorizontal size={17}/></button><button title="变换" onClick={()=>{const isSame=rightPanelMode==="transform";setRightPanelMode("transform");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><Move3d size={17} strokeWidth={1.8}/></button><button title="辅助线" onClick={()=>{const isSame=rightPanelMode==="guides";setRightPanelMode("guides");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><Ruler size={17} strokeWidth={1.8}/></button><button title="图层 / 对象" onClick={()=>{const isSame=rightPanelMode==="layers";setRightPanelMode("layers");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><Layers3 size={17}/></button><button title="路径查找器" onClick={()=>{const isSame=rightPanelMode==="pathfinder";setRightPanelMode("pathfinder");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><Blend size={17}/></button><button title="对齐 / 分布" onClick={()=>{const isSame=rightPanelMode==="align";setRightPanelMode("align");setRightPanelExpanded(isSame?!rightPanelExpanded:true);}}><AlignHorizontalSpaceBetween size={17}/></button></div><div className="right-panel-content">
        {rightPanelMode==='transform'&&<><div className="panel-heading">变换</div><div className="transform-panel"><div className="transform-panel-target"><b>{selectionBounds?'所选对象':artboard.name}</b><small>单位：{doc.units}</small></div>{selectionBounds?<div className="transform-panel-grid"><label>X <input type="number" step="0.01" value={formatDocumentValue(selectionBounds.minX,doc.units,doc.resolutionDpi)} onChange={e=>{const dx=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi)-selectionBounds.minX;if(Number.isFinite(dx))nudge(dx,0);}}/></label><label>Y <input type="number" step="0.01" value={formatDocumentValue(selectionBounds.minY,doc.units,doc.resolutionDpi)} onChange={e=>{const dy=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi)-selectionBounds.minY;if(Number.isFinite(dy))nudge(0,dy);}}/></label><label>W <input type="number" min="0.0001" step="0.01" value={formatDocumentValue(selectionBounds.width,doc.units,doc.resolutionDpi)} onChange={e=>{const width=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi);if(Number.isFinite(width)&&width>0)scaleSelection(width/Math.max(selectionBounds.width,0.0001),1);}}/></label><label>H <input type="number" min="0.0001" step="0.01" value={formatDocumentValue(selectionBounds.height,doc.units,doc.resolutionDpi)} onChange={e=>{const height=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi);if(Number.isFinite(height)&&height>0)scaleSelection(1,height/Math.max(selectionBounds.height,0.0001));}}/></label></div>:<div className="transform-panel-grid"><label>X <input type="number" step="0.01" value={formatDocumentValue(artboard.x,doc.units,doc.resolutionDpi)} onChange={e=>setHistory({type:'command',command:{type:'artboard.move',id:artboard.id,x:toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi),y:artboard.y}})}/></label><label>Y <input type="number" step="0.01" value={formatDocumentValue(artboard.y,doc.units,doc.resolutionDpi)} onChange={e=>setHistory({type:'command',command:{type:'artboard.move',id:artboard.id,x:artboard.x,y:toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi)}})}/></label><label>W <input type="number" min="0.0001" step="0.01" value={formatDocumentValue(artboard.width,doc.units,doc.resolutionDpi)} onChange={e=>{const width=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi);if(Number.isFinite(width)&&width>0)setHistory({type:'command',command:{type:'artboard.resize',id:artboard.id,width,height:artboard.height}});}}/></label><label>H <input type="number" min="0.0001" step="0.01" value={formatDocumentValue(artboard.height,doc.units,doc.resolutionDpi)} onChange={e=>{const height=toDocumentPixels(Number(e.target.value),doc.units,doc.resolutionDpi);if(Number.isFinite(height)&&height>0)setHistory({type:'command',command:{type:'artboard.resize',id:artboard.id,width:artboard.width,height}});}}/></label></div>}{selectionBounds&&selectedObjects.length===1&&<label className="transform-panel-angle">角度 <input type="number" step="0.1" value={Number(selectedRotation.toFixed(2))} onChange={e=>{const next=Number(e.target.value);if(Number.isFinite(next))rotateSelection(next-selectedRotation);}}/> °</label>}<div className="transform-panel-actions"><button onClick={()=>rotateSelection(-90)} disabled={!selection.objectIds.length}>−90°</button><button onClick={()=>rotateSelection(90)} disabled={!selection.objectIds.length}>＋90°</button><button onClick={fitArtboards}>适合全部画板</button></div><label className="transform-panel-spacing">画板间距 <span>({doc.units})</span><input type="number" min="0" step="0.01" value={formatDocumentValue(doc.documentSetup?.artboardSpacing??0,doc.units,doc.resolutionDpi)} onChange={event=>{const spacing=toDocumentPixels(Number(event.target.value),doc.units,doc.resolutionDpi);if(!Number.isFinite(spacing)||spacing<0)return;const columns=Math.max(1,doc.documentSetup?.artboardColumns??doc.artboards.length);const artboards=doc.artboards.map((board,index)=>({...board,x:(index%columns)*(board.width+spacing),y:Math.floor(index/columns)*(board.height+spacing)}));setHistory({type:'replace',document:{...doc,documentSetup:{...(doc.documentSetup??{applicationMode:'illustration',presetCategory:'Print',orientation:'landscape',bitDepth:8,pixelAspectRatio:'square',colorProfileName:'',artboardColumns:columns,artboardSpacing:0,bleedMm:{top:0,right:0,bottom:0,left:0},rasterEffectsPpi:300,previewMode:'default',alignNewObjectsToPixelGrid:false}),artboardSpacing:spacing},artboards}});}}/></label><small>画板间距保存在文档设置中；数值按当前文档单位显示，内部以像素精确保存。</small></div></>}
        {rightPanelMode==='guides'&&<><div className="panel-heading">辅助线</div><div className="guides-panel"><div className="guides-panel-actions"><button onClick={()=>addGuide('y')}>＋ 水平</button><button onClick={()=>addGuide('x')}>＋ 垂直</button><button onClick={toggleAllGuidesLocked}>{guidesLocked?'解锁全部':'锁定全部'}</button></div>{listedGuides.length?listedGuides.map(guide=><div key={guide.id} className={selectedGuideId===guide.id?'guide-row selected':'guide-row'} onClick={()=>setSelectedGuideId(guide.id)}><button className="guide-direction" onClick={event=>{event.stopPropagation();setSelectedGuideId(guide.id);}}>{guide.axis==='x'?'↕':'↔'}</button><label>{guide.axis==='x'?'垂直':'水平'}<input aria-label="参考线位置" type="number" step="0.01" value={formatDocumentValue(guide.position,doc.units,doc.resolutionDpi)} onChange={event=>setHistory({type:'command',command:{type:'guide.update',id:guide.id,patch:{position:toDocumentPixels(Number(event.target.value),doc.units,doc.resolutionDpi)}}})}/></label><button title={guide.locked?'解锁参考线':'锁定参考线'} onClick={event=>{event.stopPropagation();setHistory({type:'command',command:{type:'guide.update',id:guide.id,patch:{locked:!guide.locked}}});}}>{guide.locked?'🔒':'◇'}</button><button title="删除参考线" onClick={event=>{event.stopPropagation();setHistory({type:'command',command:{type:'guide.delete',id:guide.id}});if(selectedGuideId===guide.id)setSelectedGuideId(null);}}>×</button></div>):<div className="empty-state">当前画板尚无参考线</div>}<div className="guides-panel-footer"><button onClick={()=>setNewGuideOpen(true)}>新建参考线…</button><button onClick={addGuideLayout}>新建参考线版面…</button><button onClick={clearArtboardGuides} disabled={!artboardGuides.length}>清除当前画板</button></div></div></>}
        {rightPanelMode==='properties'&&<><div className="right-panel-drag-handle" title="按住拖动面板；松开后吸附右侧" onPointerDown={event=>{if(event.button!==0)return;event.currentTarget.setPointerCapture(event.pointerId);setDockDrag({side:'right',pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,offsetX:rightDockX,offsetY:rightDockOffset});}} onPointerMove={event=>{if(dockDrag?.side==='right'&&dockDrag.pointerId===event.pointerId){setRightDockOffset(Math.max(-window.innerHeight/2,Math.min(window.innerHeight/2,dockDrag.offsetY+event.clientY-dockDrag.startY)));setRightDockX(Math.max(-window.innerWidth+80,Math.min(220,dockDrag.offsetX+event.clientX-dockDrag.startX)));}}} onPointerUp={event=>{if(dockDrag?.side==='right'&&dockDrag.pointerId===event.pointerId){setRightDockOffset(Math.abs(rightDockOffset)<70?0:Math.max(0,Math.min(window.innerHeight-120,rightDockOffset)));setRightDockX(Math.abs(rightDockX)<70?0:Math.min(0,Math.max(42-window.innerWidth,rightDockX)));setDockDrag(null);}}}><span>⋮⋮</span><small>拖动面板</small></div><div className="panel-heading">属性</div>{selectionBounds?<div className="selection-info"><div className="property-unit-row"><b>{selectedObjects.length} 个对象</b><label>尺寸单位 <select aria-label="属性尺寸单位" value={doc.units==='in'?'px':doc.units} onChange={event=>setHistory({type:'replace',document:{...doc,units:event.target.value as typeof doc.units}})}><option value="px">px</option><option value="mm">mm</option><option value="cm">cm</option><option value="pt">pt</option></select></label></div><span>X：{displayDocumentUnit(selectionBounds.minX,doc.units==='in'?'px':doc.units,doc.resolutionDpi)}</span><span>Y：{displayDocumentUnit(selectionBounds.minY,doc.units==='in'?'px':doc.units,doc.resolutionDpi)}</span><span>宽：{displayDocumentUnit(selectionBounds.width,doc.units==='in'?'px':doc.units,doc.resolutionDpi)}</span><span>高：{displayDocumentUnit(selectionBounds.height,doc.units==='in'?'px':doc.units,doc.resolutionDpi)}</span><div className="property-color-details"><b>对象颜色</b>{selectedObjects.length===1&&selectedObjects[0].kind!=='image'?<><span>{formatPropertyColor('填充',(selectedObjects[0] as import('./core/model').VectorObject).fill,doc.colorMode,(selectedObjects[0] as import('./core/model').VectorObject).gradient)}</span><span>{formatPropertyColor('描边',(selectedObjects[0] as import('./core/model').VectorObject).stroke,doc.colorMode,(selectedObjects[0] as import('./core/model').VectorObject).strokeGradient)}</span><small>颜色数值按当前文档色彩模式显示；CMYK 模式下由当前 RGB 色值换算，未进行 ICC 色彩配置文件转换。</small></>:selectedObjects.some(object=>object.kind==='image')?<span>包含位图对象：颜色为多色像素，当前不显示单一填充/描边数值。</span>:<span>多对象选择：请单选对象查看具体颜色数值。</span>}</div></div>:<div className="empty-state">选择一个对象以编辑属性</div>}</>}
        {rightPanelMode==='layers'&&<><div className="layer-panel-top"><div className="panel-heading">图层</div><div className="layer-filter"><span>⌕</span><input aria-label="筛选图层" placeholder="类型 / 搜索图层" value={layerSearch} onChange={event=>setLayerSearch(event.target.value)}/><button title="清除筛选" onClick={()=>setLayerSearch('')}>×</button></div><div className="layer-blend-row"><select aria-label="混合模式" value={activeLayer?.blendMode??'normal'} disabled={!activeLayer} onChange={event=>updateActiveLayer({blendMode:event.target.value})}><option value="normal">正常</option><option value="multiply">正片叠底</option><option value="screen">滤色</option><option value="overlay">叠加</option><option value="darken">变暗</option><option value="lighten">变亮</option><option value="color-dodge">颜色减淡</option><option value="color-burn">颜色加深</option><option value="hard-light">强光</option><option value="soft-light">柔光</option><option value="difference">差值</option><option value="exclusion">排除</option><option value="hue">色相</option><option value="saturation">饱和度</option><option value="color">颜色</option><option value="luminosity">明度</option></select><label>不透明度 <input aria-label="图层不透明度" type="number" min="0" max="100" value={Math.round((activeLayer?.opacity??1)*100)} disabled={!activeLayer} onChange={event=>updateActiveLayer({opacity:Math.max(0,Math.min(100,Number(event.target.value)||0))/100})}/>%</label></div><div className="layer-lock-row"><span>锁定</span><button title="锁定/解锁当前图层" disabled={!activeLayer} onClick={()=>updateActiveLayer({locked:!activeLayer?.locked})}>{activeLayer?.locked?'🔒':'◇'}</button><button title="锁定所有图层" onClick={()=>{const next=!artboardLayers.every(layer=>layer.locked);for(const layer of artboardLayers)setHistory({type:'command',command:{type:'layer.update',id:layer.id,patch:{locked:next}}});}}>全部</button><span>填充</span><input aria-label="图层填充不透明度" type="range" min="0" max="100" value={Math.round((activeLayer?.fillOpacity??1)*100)} disabled={!activeLayer} onChange={event=>updateActiveLayer({fillOpacity:Number(event.target.value)/100})} title="只调整矢量对象填充透明度，不改变描边透明度"/></div></div><div className="layer-list">{visibleLayerRows.map(layer=><><div className={activeLayer?.id===layer.id?'layer-row active':'layer-row'} key={layer.id} style={{paddingLeft:8+Math.min(12,getLayerDepth(doc.layers,layer))*12}} onClick={()=>setActiveLayerId(layer.id)}><button className="layer-toggle" title={layer.visible?'隐藏图层':'显示图层'} onClick={event=>{event.stopPropagation();setHistory({type:'command',command:{type:'layer.update',id:layer.id,patch:{visible:!layer.visible}}})}}>{layer.visible?'◉':'○'}</button><button className="layer-thumb" title="选择图层" onClick={()=>setActiveLayerId(layer.id)}>▧</button><button className="layer-name" onClick={()=>{setActiveLayerId(layer.id);const objectId=layer.objectIds.at(-1);if(objectId)setSelection({objectIds:[objectId],activeObjectId:objectId,artboardId:artboard.id});}}>{layer.name}</button><button className="layer-toggle" title={layer.locked?'解锁图层':'锁定图层'} onClick={event=>{event.stopPropagation();setHistory({type:'command',command:{type:'layer.update',id:layer.id,patch:{locked:!layer.locked}}})}}>{layer.locked?'🔒':'◇'}</button></div>{layer.objectIds.filter(id=>Boolean(doc.objects[id])&&doc.objects[id].name.toLowerCase().includes(layerSearch.toLowerCase())).map(objectId=>{const object=doc.objects[objectId];return <div key={objectId} className={selection.objectIds.includes(objectId)?'layer-row object-row selected':'layer-row object-row'} style={{paddingLeft:26+Math.min(12,getLayerDepth(doc.layers,layer))*12}} onClick={()=>{setActiveLayerId(layer.id);setSelection({objectIds:[objectId],activeObjectId:objectId,artboardId:artboard.id});}}><span className="layer-object-thumb">{object.kind==='image'?<img src={doc.assets[object.assetId]?.dataUrl} alt=""/>:<svg viewBox="0 0 24 24" aria-hidden="true">{object.kind==='rect'?<rect x="3" y="4" width="18" height="16" fill={(object as import('./core/model').VectorObject).fill??'none'} stroke={(object as import('./core/model').VectorObject).stroke??'#9ca3af'} strokeWidth="1.5"/>:object.kind==='ellipse'?<ellipse cx="12" cy="12" rx="9" ry="7" fill={(object as import('./core/model').VectorObject).fill??'none'} stroke={(object as import('./core/model').VectorObject).stroke??'#9ca3af'} strokeWidth="1.5"/>:object.kind==='text'?<text x="3" y="18" fontSize="16" fill="#dbe2ef">T</text>:<path d="M3 18 L8 5 L13 15 L18 8 L22 18 Z" fill={(object as import('./core/model').VectorObject).fill??'none'} stroke={(object as import('./core/model').VectorObject).stroke??'#9ca3af'} strokeWidth="1.5"/>}</svg>}</span><button className="layer-name" title={object.name} onClick={()=>{setActiveLayerId(layer.id);setSelection({objectIds:[objectId],activeObjectId:objectId,artboardId:artboard.id});}}>{object.name}</button></div>;})}</>)}</div><div className="layer-panel-footer"><button title="链接图层：跨图层联动编辑尚未实现" disabled>↗</button><button title="图层样式（当前对象滤镜）" disabled={!selection.objectIds.length} onClick={()=>promptSelectedFilter('brightness','亮度倍率（1 为原始）',1.2)}>fx</button><button title={selection.objectIds.length===1&&doc.objects[selection.objectIds[0]]?.kind==='image'&&(doc.objects[selection.objectIds[0]] as import('./core/model').RasterObject).maskAssetId?'移除当前图层蒙版':'将钢笔选区应用为图层蒙版'} disabled={selection.objectIds.length!==1||doc.objects[selection.objectIds[0]]?.kind!=='image'||(!(doc.objects[selection.objectIds[0]] as import('./core/model').RasterObject|undefined)?.maskAssetId&&!penPathSelection?.active)} onClick={()=>{const target=selection.objectIds.length===1?doc.objects[selection.objectIds[0]]:null;if(target?.kind==='image'&&target.maskAssetId)setHistory({type:'command',command:{type:'raster.mask.update',objectId:target.id,asset:null}});else void applyPenSelectionAsLayerMask();}}>▧</button><button title="创建擦除蒙版：切换到橡皮擦工具，在当前图层绘制非破坏式擦除路径" disabled={!activeLayer||activeLayer.locked} onClick={()=>setActiveTool('eraser')}>▣</button><button title="新建调整图层" onClick={addAdjustmentLayer}>◐</button><button title="新建组" onClick={addLayerGroup}>▱</button><button title="新建图层" onClick={addLayer}>＋</button><button title="删除图层" disabled={!activeLayer} onClick={deleteActiveLayer}>▤</button></div></>}
        {rightPanelMode==='pathfinder'&&<><div className="panel-heading">路径查找器</div><div className="pathfinder-actions"><button disabled={selection.objectIds.length!==2} onClick={()=>applyBoolean('union')}>联合</button><button disabled={selection.objectIds.length!==2} onClick={()=>applyBoolean('subtract')}>减去</button><button disabled={selection.objectIds.length!==2} onClick={()=>applyBoolean('intersect')}>相交</button><button disabled={selection.objectIds.length!==2} onClick={()=>applyBoolean('exclude')}>排除</button></div><small className="pathfinder-note">选择两个对象后执行路径布尔运算。</small></>}
        {rightPanelMode==='align'&&<><div className="panel-heading">对齐 / 分布</div><div className="pathfinder-actions"><button title="左对齐" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'left'}})}><AlignLeft size={16}/>左对齐</button><button title="水平居中" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'center-x'}})}><AlignHorizontalJustifyCenter size={16}/>水平居中</button><button title="右对齐" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'right'}})}><AlignRight size={16}/>右对齐</button><button title="顶对齐" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'top'}})}><AlignStartVertical size={16}/>顶对齐</button><button title="垂直居中" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'center-y'}})}><AlignVerticalJustifyCenter size={16}/>垂直居中</button><button title="底对齐" disabled={selection.objectIds.length<2} onClick={()=>setHistory({type:'command',command:{type:'object.align',ids:selection.objectIds,axis:'bottom'}})}><AlignEndVertical size={16}/>底对齐</button></div><div className="panel-heading">等间距分布</div><div className="pathfinder-actions"><button disabled={selection.objectIds.length<3} onClick={()=>setHistory({type:'command',command:{type:'object.distribute',ids:selection.objectIds,axis:'horizontal',...(alignSpacingPx===null?{}:{gap:alignSpacingPx})}})}><AlignHorizontalSpaceBetween size={16}/>水平分布</button><button disabled={selection.objectIds.length<3} onClick={()=>setHistory({type:'command',command:{type:'object.distribute',ids:selection.objectIds,axis:'vertical',...(alignSpacingPx===null?{}:{gap:alignSpacingPx})}})}><AlignVerticalSpaceBetween size={16}/>垂直分布</button></div><label className="align-spacing-control">对象间距（{doc.units}）<input type="number" min="0" step="0.01" value={alignSpacingPx===null?'':formatDocumentValue(alignSpacingPx,doc.units,doc.resolutionDpi)} onChange={event=>{const value=event.target.value;setAlignSpacingPx(value.trim()===''?null:toDocumentPixels(Number(value),doc.units,doc.resolutionDpi));}} placeholder="自动计算"/></label><small className="pathfinder-note">对齐至少选择 2 个对象；等间距分布至少选择 3 个对象。</small></>}
        </div>
      </aside>}
    </div>
    {documentImageSizeOpen&&<DocumentImageSizeDialog document={doc} onClose={()=>setDocumentImageSizeOpen(false)} onApply={commitDocumentImageSize}/>}
    {rasterDialog&&<RasterAdjustmentDialog mode={rasterDialog.mode} sourceUrl={rasterDialog.sourceUrl} sourceWidth={rasterDialog.width} sourceHeight={rasterDialog.height} selectionMask={rasterDialog.selectionMask} selectionFeatherRadius={pixelSelectionFeatherRadius} onClose={()=>setRasterDialog(null)} onApply={settings=>void applyRasterAdjustment(settings)}/>}
    {helpOpen&&<div className="modal-backdrop"><section className="new-document-dialog yutugs-help-dialog" role="dialog" aria-modal="true" aria-label="YutuGs-Visual 帮助"><header><div><b>YutuGs-Visual 帮助</b><small>当前版本 2.1.0 · 内容来自 README.md</small></div><button onClick={()=>setHelpOpen(false)}>×</button></header><pre className="yutugs-help-content">{readmeText}</pre><footer><button className="primary-action" onClick={()=>setHelpOpen(false)}>关闭</button></footer></section></div>}
    {shapeDialog&&<div className="modal-backdrop shape-parameter-backdrop"><section className="shape-parameter-dialog" role="dialog" aria-modal="true" aria-label={shapeDialog==='polygon'?'多边形参数':'星形参数'}><header><b>{shapeDialog==='polygon'?'多边形':'星形'}</b></header><div className="shape-parameter-fields">{shapeDialog==='polygon'?<><label>半径（R）<input type="number" min="1" max="5000" step="0.1" value={polygonRadius} onChange={e=>setPolygonRadius(Math.max(1,Number(e.target.value)||1))}/> mm</label><label>边数（S）<input type="number" min="3" max="100" step="1" value={polygonSides} onChange={e=>setPolygonSides(Math.min(100,Math.max(3,Math.round(Number(e.target.value)||3))))}/></label></>:<><label>半径 1（外半径）<input type="number" min="1" max="5000" step="0.1" value={starOuterRadius} onChange={e=>setStarOuterRadius(Math.max(1,Number(e.target.value)||1))}/> mm</label><label>半径 2（内半径）<input type="number" min="0.1" max="5000" step="0.1" value={starInnerRadius} onChange={e=>setStarInnerRadius(Math.max(0.1,Math.min(starOuterRadius,Number(e.target.value)||0.1)))}/> mm</label><label>角点数（P）<input type="number" min="3" max="100" step="1" value={starPoints} onChange={e=>setStarPoints(Math.min(100,Math.max(3,Math.round(Number(e.target.value)||3))))}/></label></>}</div><footer><button className="primary-action" onClick={()=>{setPendingShape(shapeDialog);setShapeDialog(null);}}>确定</button><button onClick={()=>{setPendingShape(null);setShapeDialog(null);setActiveTool('select');}}>取消</button></footer></section></div>}
    {showExportDialog && <ExportDialog svg={buildSvg()} fileName={doc.name || '未命名设计'} onClose={()=>setShowExportDialog(false)} onCdrExport={async version=>{const tab=documentTabs.find(item=>item.id===activeDocumentTabId);if(!tab)throw new Error('无法定位当前文档标签。');const controller=nativeSessionManagerRef.current.get(tab.nativeSessionId);if(!controller)throw new Error('当前文档尚未建立可用的 YGS3 Rust 会话；为避免从旧版投影数据导出，请先解决会话迁移问题。');const snapshot=await controller.refresh();const bytes=await invoke<number[]>('export_native_document_v3_to_cdr',{document:snapshot.document,version});return await invoke<string|null>('save_export_file',{fileName:doc.name||'未命名设计',extension:'cdr',bytes});}} onRgbExport={async format=>{if(format==='svg'){await exportSvg();return;}if(format==='png'||format==='jpg'){await exportRaster(format);return;}if(format==='pdf'){await exportPdf();return;}if(format==='psd'){await exportPsd();return;}if(format==='eps'){await exportEps();return;}}}/>}
    {showSecondaryPrintWorkspace && <SecondaryPrintWorkspace onClose={()=>setShowSecondaryPrintWorkspace(false)} onOpenInEditor={svg=>{const file=new File([svg], '包装二次印刷-矢量制版.svg', {type:'image/svg+xml'});void importSvgFile(file);setShowSecondaryPrintWorkspace(false);}}/> }
    {showPackagingAuditWorkspace && <div className="workspace-overlay"><PackagingAuditWorkspace onClose={()=>setShowPackagingAuditWorkspace(false)}/></div>}
    {showPrintWorkspace && <PrintColorWorkspace svg={buildSvg()} spotInks={doc.spotInks??[]} fileName={doc.name || 'YutuGs-Visual Communication'} onClose={()=>setShowPrintWorkspace(false)} initialSettings={doc.colorManagement ? {renderingIntent:doc.colorManagement.renderingIntent,blackPointCompensation:doc.colorManagement.blackPointCompensation,totalInkLimit:doc.colorManagement.totalInkLimit} : undefined} onProfileReady={profile=>setHistory({type:'command',command:{type:'document.colorManagement.update',patch:{outputCmykProfile:{name:profile.description,sha256:profile.sha256}}}})} onSettingsChange={settings=>setHistory({type:'command',command:{type:'document.colorManagement.update',patch:settings}})}/> }
    {preferencesOpen&&<PreferencesDialog open={preferencesOpen} onClose={()=>setPreferencesOpen(false)} onApply={(prefs:EditorPreferences)=>{setSnapGuides(prefs.smartGuides);if(doc.units!==prefs.units)setHistory({type:'replace',document:{...doc,units:prefs.units}});document.documentElement.dataset.yutugsTheme=prefs.theme;document.documentElement.style.setProperty('--yutugs-ui-scale',String(prefs.uiScale/100));}}/>}
    {showAiWorkspace && <div className="workspace-overlay"><AiWorkspace onBack={()=>{setAiDeploymentMode(null);setShowAiWorkspace(false)}} onModeChange={setAiDeploymentMode} onApply={blob=>void addAiImageAsLayer(blob)}/></div>}
    {fillEditorOpen&&<div className="workspace-overlay fill-editor-overlay"><section className="fill-editor-workspace" role="dialog" aria-modal="false" aria-label="填充编辑" style={fillEditorPosition?{left:fillEditorPosition.left,top:fillEditorPosition.top,transform:"none"}:undefined}><header onPointerDown={event=>{if((event.target as HTMLElement).closest('button'))return;const rect=event.currentTarget.parentElement?.getBoundingClientRect();if(!rect)return;fillEditorDragRef.current={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,left:rect.left,top:rect.top};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();}} onPointerMove={event=>{const drag=fillEditorDragRef.current;if(!drag||drag.pointerId!==event.pointerId)return;const width=470,height=400;setFillEditorPosition({left:Math.max(0,Math.min(window.innerWidth-width,drag.left+event.clientX-drag.startX)),top:Math.max(0,Math.min(window.innerHeight-height,drag.top+event.clientY-drag.startY))});}} onPointerUp={event=>{if(fillEditorDragRef.current?.pointerId===event.pointerId)fillEditorDragRef.current=null;}} onPointerCancel={()=>{fillEditorDragRef.current=null;}}><div><b>填充编辑</b><small>F11 · 编辑当前选中对象的填充属性 · 拖动此标题栏可移动</small></div><button type="button" onClick={()=>setFillEditorOpen(false)}>×</button></header>{(()=>{const target=selection.activeObjectId?doc.objects[selection.activeObjectId]:null;const vector=target&&target.kind!=='image'?target as import('./core/model').VectorObject:null;return vector?<div className="fill-editor-body"><div className="fill-editor-preview" style={{background:vector.gradient?'linear-gradient('+(vector.gradient.angle??0)+'deg,'+vector.gradient.startColor+','+vector.gradient.endColor+')':(vector.fill??'transparent')}}/><div className="fill-editor-tabs"><button type="button" className={!vector.gradient?'active':''} onClick={()=>applyGradientToSelection('fill',null)}>纯色填充</button><button type="button" className={vector.gradient?'active':''} onClick={()=>applyGradientToSelection('fill',vector.gradient??{startColor:vector.fill??'#8d6bea',endColor:'#ffffff',angle:0})}>渐变填充</button></div>{!vector.gradient?<label className="fill-editor-color">填充颜色<input type="color" value={vector.fill&&vector.fill!=='none'?vector.fill:'#000000'} onChange={e=>applyColorToSelection('fill',e.target.value)}/><code>{vector.fill??'无颜色'}</code></label>:<GradientFillControl title="填充" value={vector.gradient} onChange={value=>applyGradientToSelection('fill',value)} onAppearancePickMode={beginAppearancePick}/>}<label className="fill-editor-opacity">不透明度 <input type="range" min="0" max="100" value={Math.round(vector.opacity*100)} onChange={e=>setHistory({type:'command',command:{type:'object.update',id:vector.id,patch:{opacity:Number(e.target.value)/100}}})}/><output>{Math.round(vector.opacity*100)}%</output></label><div className="fill-editor-actions"><button type="button" onClick={()=>{setActiveColorTarget('fill');setFillEditorOpen(false);}}>在颜色选择器中编辑</button><button type="button" className="primary-action" onClick={()=>setFillEditorOpen(false)}>完成</button></div></div>:<div className="fill-editor-empty">请先选择一个矢量对象，再打开填充编辑。</div>;})()}</section></div>}
    {newGuideOpen&&<div className="modal-backdrop guide-modal-backdrop"><section className="new-guide-dialog" role="dialog" aria-modal="true" aria-label="新建参考线"><header><b>新建参考线</b><button type="button" onClick={()=>setNewGuideOpen(false)}>×</button></header><div className="new-guide-content"><div className="new-guide-field"><label>范围</label><select value={guideScope} onChange={event=>{const scope=event.target.value as 'artboard'|'canvas';setGuideScope(scope);if(scope==='canvas'&&guideUnit!=='%')setGuidePosition('0');}}><option value="artboard">当前画板</option><option value="canvas">整个画布（文档坐标）</option></select></div><div className="new-guide-field"><label>方向</label><div className="new-guide-orientation"><button type="button" className={guideOrientation==='horizontal'?'active':''} onClick={()=>setGuideOrientation('horizontal')}><span className="guide-orientation-horizontal"/>水平</button><button type="button" className={guideOrientation==='vertical'?'active':''} onClick={()=>setGuideOrientation('vertical')}><span className="guide-orientation-vertical"/>垂直</button></div></div><div className="new-guide-field"><label htmlFor="new-guide-position">位置</label><div className="new-guide-position"><input id="new-guide-position" autoFocus type="number" step="0.01" value={guidePosition} onChange={e=>setGuidePosition(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')confirmNewGuide();}}/><select value={guideUnit} onChange={e=>setGuideUnit(e.target.value as typeof guideUnit)}><option value="px">像素</option><option value="mm">毫米</option><option value="cm">厘米</option><option value="in">英寸</option><option value="pt">点</option><option value="%">百分比</option></select></div><small>{guideScope==='canvas'?'以文档左上角为零点；参考线按文档坐标定位。':'以当前画板左上角为零点；画板范围：'+(guideOrientation==='vertical'?artboard.width:artboard.height).toFixed(2)+' px'}</small></div><div className="new-guide-field"><label>颜色</label><div className="new-guide-colors">{['#00A8FF','#FF3B30','#FFCC00','#34C759','#AF52DE','#FFFFFF','#000000'].map(color=><button type="button" key={color} aria-label={color} title={color} className={guideColor===color?'selected':''} style={{background:color}} onClick={()=>setGuideColor(color)}/>) }<label className="new-guide-custom-color">自定<input type="color" value={guideColor} onChange={e=>setGuideColor(e.target.value)}/></label></div></div></div><footer><button type="button" onClick={()=>setNewGuideOpen(false)}>取消</button><button type="button" className="primary-action" onClick={confirmNewGuide}>确定</button></footer></section></div>}
    {showNewDocDialog&&<div className="modal-backdrop"><section className="new-document-dialog new-document-dialog-expanded"><header><div><b>新建文档</b><small>按用途选择预设，再配置完整文档参数</small></div><button onClick={()=>setShowNewDocDialog(false)}>×</button></header>
      <div className="new-doc-tabs"><button className={newDocMode==='photo'?'active':''} onClick={()=>{setNewDocMode('photo');setNewDocCategory('Photo');setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(1920);setNewDocHeight(1080);setNewDocDpi(300);setNewDocOrientation('landscape');setNewDocArtboards(1);setNewDocBitDepth(8);setNewDocProfile('sRGB IEC61966-2.1');}}>图像文档设置</button><button className={newDocMode==='illustration'?'active':''} onClick={()=>{setNewDocMode('illustration');setNewDocCategory('Print');setNewDocColor('CMYK');setNewDocUnits('mm');setNewDocWidth(210);setNewDocHeight(297);setNewDocDpi(300);setNewDocOrientation('portrait');setNewDocArtboards(1);setNewDocBitDepth(8);setNewDocProfile('Japan Color 2001 Coated');}}>矢量 / 画板文档设置</button></div>
      <div className="new-doc-category-row">{(newDocMode==='photo'?['Photo','Print','Art & Illustration','Web','Mobile','Film & Video']:['Print','Web','Mobile','Film & Video','Art & Illustration']).map(category=><button key={category} className={newDocCategory===category?'active':''} onClick={()=>{const c=category as typeof newDocCategory;setNewDocCategory(c);if(c==='Print'){setNewDocColor('CMYK');setNewDocUnits('mm');setNewDocWidth(210);setNewDocHeight(297);setNewDocDpi(300);setNewDocOrientation('portrait');setNewDocProfile('请按印厂 ICC 配置');}else if(c==='Web'){setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(1920);setNewDocHeight(1080);setNewDocDpi(72);setNewDocOrientation('landscape');setNewDocProfile('sRGB IEC61966-2.1');}else if(c==='Mobile'){setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(1170);setNewDocHeight(2532);setNewDocDpi(72);setNewDocOrientation('portrait');setNewDocProfile('sRGB IEC61966-2.1');}else if(c==='Film & Video'){setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(1920);setNewDocHeight(1080);setNewDocDpi(72);setNewDocOrientation('landscape');setNewDocProfile('Rec.709 / sRGB');}else if(c==='Photo'){setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(6000);setNewDocHeight(4000);setNewDocDpi(300);setNewDocOrientation('landscape');setNewDocProfile('sRGB IEC61966-2.1');}else{setNewDocColor('RGB');setNewDocUnits('px');setNewDocWidth(3000);setNewDocHeight(3000);setNewDocDpi(300);setNewDocOrientation('landscape');setNewDocProfile('sRGB IEC61966-2.1');}}}>{{Photo:'照片',Print:'印刷', 'Art & Illustration':'艺术与插画',Web:'网页',Mobile:'移动设备','Film & Video':'影视视频'}[category]}</button>)}</div>
      <div className="new-doc-layout"><div className="new-doc-presets"><b>{{Photo:'照片',Print:'印刷','Art & Illustration':'艺术与插画',Web:'网页',Mobile:'移动设备','Film & Video':'影视视频'}[newDocCategory]} · 空白文档预设</b>{(newDocCategory==='Print'?[['A4 · 210 × 297 mm',210,297,'mm'],['A3 · 297 × 420 mm',297,420,'mm'],['A5 · 148 × 210 mm',148,210,'mm'],['A2 · 420 × 594 mm',420,594,'mm'],['名片 · 90 × 54 mm',90,54,'mm'],['海报 · 420 × 594 mm',420,594,'mm']]:newDocCategory==='Mobile'?[['手机竖屏 · 1170 × 2532',1170,2532,'px'],['手机方屏 · 1080 × 1080',1080,1080,'px'],['平板 · 2048 × 2732',2048,2732,'px']]:newDocCategory==='Web'?[['Full HD · 1920 × 1080',1920,1080,'px'],['4K UHD · 3840 × 2160',3840,2160,'px'],['网页横幅 · 1440 × 900',1440,900,'px'],['社交媒体 · 1080 × 1080',1080,1080,'px']]:newDocCategory==='Film & Video'?[['HD · 1920 × 1080',1920,1080,'px'],['4K UHD · 3840 × 2160',3840,2160,'px'],['竖屏视频 · 1080 × 1920',1080,1920,'px']]:newDocCategory==='Art & Illustration'?[['插画 · 3000 × 3000',3000,3000,'px'],['漫画页 · A4',210,297,'mm'],['数字绘画 · 4000 × 3000',4000,3000,'px']]:[['默认 · 1920 × 1080',1920,1080,'px'],['横向照片 · 6000 × 4000',6000,4000,'px'],['方形照片 · 3000 × 3000',3000,3000,'px'],['4K UHD · 3840 × 2160',3840,2160,'px'],['A4 · 210 × 297 mm',210,297,'mm']]).map(([label,w,h,u])=><button key={String(label)} onClick={()=>{setNewDocWidth(Number(w));setNewDocHeight(Number(h));setNewDocUnits(u as 'px'|'mm'|'cm'|'in');setNewDocOrientation(Number(w)>=Number(h)?'landscape':'portrait');}}>{String(label)}</button>)}</div>
      <div className="new-doc-settings"><label>文档名称<input value={newDocName} onChange={e=>setNewDocName(e.target.value)}/></label>
        <div className="new-doc-row"><label>宽度<input type="number" min="1" value={newDocWidth} onChange={e=>setNewDocWidth(Number(e.target.value))}/></label><label>高度<input type="number" min="1" value={newDocHeight} onChange={e=>setNewDocHeight(Number(e.target.value))}/></label><label>单位<select value={newDocUnits} onChange={e=>setNewDocUnits(e.target.value as typeof newDocUnits)}><option value="px">像素</option><option value="mm">毫米</option><option value="cm">厘米</option><option value="in">英寸</option></select></label></div>
        <div className="new-doc-row"><label>方向<select value={newDocOrientation} onChange={e=>{const next=e.target.value as 'landscape'|'portrait';if(next!==newDocOrientation){setNewDocWidth(newDocHeight);setNewDocHeight(newDocWidth);}setNewDocOrientation(next);}}><option value="landscape">横向</option><option value="portrait">纵向</option></select></label><label>分辨率（PPI）<input type="number" min="1" max="9600" value={newDocDpi} onChange={e=>setNewDocDpi(Number(e.target.value))}/></label><label>颜色模式<select value={newDocColor} onChange={e=>{const mode=e.target.value as typeof newDocColor;setNewDocColor(mode);if(mode==='RGB')setNewDocProfile('sRGB IEC61966-2.1');if(mode==='CMYK')setNewDocProfile('请按印厂 ICC 配置');}}><option value="RGB">RGB 颜色</option><option value="CMYK">CMYK 颜色（文档标记/印前转换）</option><option value="Grayscale">灰度</option></select></label></div>
        <div className="new-doc-row"><label>位深<select value={newDocBitDepth} onChange={e=>setNewDocBitDepth(Number(e.target.value) as 8|16|32)}><option value={8}>8 位</option><option value={16}>16 位</option><option value={32}>32 位</option></select></label><label>背景内容<select value={newDocBackground} onChange={e=>setNewDocBackground(e.target.value as typeof newDocBackground)}><option value="white">白色</option><option value="transparent">透明</option><option value="black">背景色（黑色）</option><option value="custom">自定义颜色</option></select></label><label>颜色配置文件<select value={newDocProfile} onChange={e=>setNewDocProfile(e.target.value)} disabled={newDocColor!=='CMYK'}><option value="sRGB IEC61966-2.1">sRGB IEC61966-2.1（RGB）</option>{['Japan Color 2001 Coated','Agfa: Swop Standard','Coated FOGRA27 (ISO 12647-2:2004)','Coated FOGRA39 (ISO 12647-2:2004)','Euroscale Coated v2','Japan Color 2001 Uncoated','Japan Color 2002 Newspaper','Japan Web Coated (Ad)','U.S. Sheetfed Coated v2','U.S. Sheetfed Uncoated v2','U.S. Web Coated (SWOP) v2','U.S. Web Uncoated v2','Uncoated FOGRA29 (ISO 12647-2:2004)','Web Coated FOGRA28 (ISO 12647-2:2004)'].map(profile=><option key={profile} value={profile}>{profile}</option>)}</select></label>{newDocBackground==='custom'&&<label>自定义背景色<input type="color" value={newDocCustomBackground} onChange={e=>setNewDocCustomBackground(e.target.value)}/></label>}</div>
        {newDocMode==='photo'?<><div className="new-doc-subheading">高级选项 · 图像文档</div><div className="new-doc-row"><label>像素长宽比<select value={newDocPixelAspect} onChange={e=>setNewDocPixelAspect(e.target.value as typeof newDocPixelAspect)}><option value="square">方形像素</option><option value="1.33">D1/DV NTSC 1.33</option><option value="0.9">D1/DV NTSC 0.9</option><option value="custom">自定义</option></select></label>{newDocPixelAspect==='custom'&&<label>自定义比例<input type="number" min="0.01" step="0.01" value={newDocPixelAspectCustom} onChange={e=>setNewDocPixelAspectCustom(Number(e.target.value))}/></label>}<label>背景默认值<select value={newDocBackground} onChange={e=>setNewDocBackground(e.target.value as typeof newDocBackground)}><option value="white">白色</option><option value="black">背景色</option><option value="transparent">透明</option><option value="custom">自定义颜色</option></select></label></div></>:<><div className="new-doc-subheading">画板与印刷选项 · 矢量文档</div><div className="new-doc-row"><label>画板数量<input type="number" min="1" max="100" value={newDocArtboards} onChange={e=>setNewDocArtboards(Math.min(100,Math.max(1,Number(e.target.value)||1)))}/></label><label>画板列数<input type="number" min="1" max="20" value={newDocArtboardColumns} onChange={e=>setNewDocArtboardColumns(Math.min(20,Math.max(1,Number(e.target.value)||1)))}/></label><label>画板间距（{newDocUnits}）<input type="number" min="0" max="2000" step="0.01" value={formatDocumentValue(newDocArtboardSpacing,newDocUnits,newDocDpi)} onChange={e=>{const px=toDocumentPixels(Number(e.target.value),newDocUnits,newDocDpi);if(Number.isFinite(px))setNewDocArtboardSpacing(Math.max(0,px));}}/></label></div><div className="new-doc-row"><label>出血上（mm）<input type="number" min="0" step="0.1" value={newDocBleed.top} onChange={e=>setNewDocBleed(v=>({...v,top:Math.max(0,Number(e.target.value)||0)}))}/></label><label>出血右（mm）<input type="number" min="0" step="0.1" value={newDocBleed.right} onChange={e=>setNewDocBleed(v=>({...v,right:Math.max(0,Number(e.target.value)||0)}))}/></label><label>出血下（mm）<input type="number" min="0" step="0.1" value={newDocBleed.bottom} onChange={e=>setNewDocBleed(v=>({...v,bottom:Math.max(0,Number(e.target.value)||0)}))}/></label><label>出血左（mm）<input type="number" min="0" step="0.1" value={newDocBleed.left} onChange={e=>setNewDocBleed(v=>({...v,left:Math.max(0,Number(e.target.value)||0)}))}/></label></div><div className="new-doc-row"><label>栅格效果分辨率<select value={newDocRasterPpi} onChange={e=>setNewDocRasterPpi(Number(e.target.value) as 72|150|300)}><option value={72}>屏幕（72 PPI）</option><option value={150}>中（150 PPI）</option><option value={300}>高（300 PPI）</option></select></label><label>预览模式<select value={newDocPreviewMode} onChange={e=>setNewDocPreviewMode(e.target.value as typeof newDocPreviewMode)}><option value="default">默认（矢量）</option><option value="pixel">像素预览</option><option value="overprint">叠印预览（设置记录）</option></select></label></div><label className="new-doc-check"><input type="checkbox" checked={newDocPixelGrid} onChange={e=>setNewDocPixelGrid(e.target.checked)}/> 将新对象对齐到像素网格（设置记录）</label></>}
        <p>说明：所选 CMYK 配置文件名称会写入文档设置，作为目标印刷条件记录；只有加载与所选名称匹配的真实 ICC/ICM 文件后，印前工作区才能执行准确的 ICC 转换、软打样与分色。配置文件名称本身不等于 ICC 数据，也不会仅凭下拉选择就改变屏幕 RGB 显示或完成印前转换。若印厂提供专用 ICC，请优先使用印厂文件。</p>
      </div></div><footer><button onClick={()=>setShowNewDocDialog(false)}>取消</button><button className="primary-action" onClick={createNewDocument}>创建文档</button></footer></section></div>}
     {shortcutSettingsOpen && <div className="modal-backdrop"><section className="new-document-dialog" role="dialog" aria-modal="true" aria-label="键盘快捷自定义"><header><div><b>键盘快捷自定义</b><small>点击录入后按下组合键；设置保存在本机</small></div><button onClick={()=>setShortcutSettingsOpen(false)}>×</button></header><div className="new-doc-settings">{shortcutBindings.map(binding=><div className="new-doc-row" key={binding.action}><label>{binding.label}</label><span>{binding.keys||'未设置'}</span><button onClick={()=>setShortcutCaptureAction(binding.action)}>{shortcutCaptureAction===binding.action?'请按下快捷键…':'录入快捷键'}</button></div>)}<small>冲突检测：{findShortcutConflicts(shortcutBindings).length?'存在冲突':'无冲突'}</small></div><footer><button onClick={()=>{setShortcutBindings(DEFAULT_SHORTCUTS);setShortcutCaptureAction(null);}}>恢复默认</button><button className="primary-action" onClick={()=>{setShortcutCaptureAction(null);setShortcutSettingsOpen(false);}}>完成</button></footer></section></div>}
     {findOpen && <div className="modal-backdrop"><section className="new-document-dialog" role="dialog" aria-modal="true" aria-label="查找和替换"><header><div><b>查找和替换</b><small>在对象名称及文字内容中查找</small></div><button onClick={()=>setFindOpen(false)}>×</button></header><div className="new-doc-settings"><label>查找内容<input autoFocus value={findQuery} onChange={event=>{setFindQuery(event.target.value);setFindIndex(-1);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();navigateFind(1);}}}/></label><label>替换为<input value={findReplacement} onChange={event=>setFindReplacement(event.target.value)}/></label><div className="new-doc-row"><label className="new-doc-check"><input type="checkbox" checked={findCaseSensitive} onChange={event=>setFindCaseSensitive(event.target.checked)}/> 区分大小写</label><label className="new-doc-check"><input type="checkbox" checked={findWholeWord} onChange={event=>setFindWholeWord(event.target.checked)}/> 完整单词匹配</label></div><div className="new-doc-row"><label className="new-doc-check"><input type="checkbox" checked={findIncludeNames} onChange={event=>setFindIncludeNames(event.target.checked)}/> 查找对象名称</label><label className="new-doc-check"><input type="checkbox" checked={findIncludeText} onChange={event=>setFindIncludeText(event.target.checked)}/> 查找文字内容</label></div><small>匹配结果：{findMatches.length?`${Math.max(0,findIndex+1)} / ${findMatches.length}`:'尚未查找'}</small></div><footer><button onClick={()=>navigateFind(-1)}>上一个</button><button onClick={()=>navigateFind(1)}>下一个</button><button onClick={replaceCurrentMatch}>替换</button><button onClick={replaceAllMatches}>全部替换</button><button className="primary-action" onClick={()=>setFindOpen(false)}>完成</button></footer></section></div>}
    {showPackagingDialog && <div className="modal-backdrop"><section className="packaging-dialog"><header><b>新建包装模板</b><button onClick={()=>setShowPackagingDialog(false)}>关闭</button></header><label>包装类型<select value={packagingType} onChange={event=>{const type=event.target.value as BagType;setPackagingType(type);const first=packagingTemplates.find(item=>item.bagType===type);if(first)setPackagingTemplateId(first.id);}}>{(['常规编织袋','方底编织袋','常规 PE 袋'] as BagType[]).map(type=><option key={type}>{type}</option>)}</select></label><label>规格<select value={packagingTemplateId} onChange={event=>setPackagingTemplateId(event.target.value)}>{packagingTemplates.filter(item=>item.bagType===packagingType).map(item=><option key={item.id} value={item.id}>{getTemplateLabel(item)}</option>)}</select></label><label>出血量<select value={packagingBleed} onChange={event=>setPackagingBleed(Number(event.target.value))}><option value={2}>2 mm</option><option value={3}>3 mm</option><option value={5}>5 mm</option></select></label><p>按 300 DPI 换算为文档像素。此模板提供展开尺寸与 M 折参数；刀版、封边、制袋厂工艺仍需按实际生产规格校准。</p><button className="primary-action" onClick={createPackagingDocument}>创建包装画布</button></section></div>}
    <footer className="statusbar"><span>YutuGs-Visual Communication 2.1.0</span><span>{nativeSessionStates[activeDocumentTabId]==='ready'?'YGS3 Rust 命令通道已启用 · 文档快照由 Rust 返回':nativeSessionStates[activeDocumentTabId]==='blocked'?'YGS3 会话待迁移 · 当前文档仍有未映射字段':nativeSessionStates[activeDocumentTabId]==='initializing'?'正在建立 YGS3 文档会话…':nativeSessionStates[activeDocumentTabId]==='error'?'YGS3 会话初始化失败':nativeEngineLabel}</span><span>PHOTO / VECTOR WORKSPACE</span><span>{doc.artboards.length} 个画板 · {doc.guides?.length ?? 0} 条参考线</span><div><button onClick={()=>setLeftOpen(v=>!v)}><PanelLeft size={14}/></button><button onClick={()=>setRightOpen(v=>!v)}><PanelRight size={14}/></button></div></footer>
  </div>;
}
