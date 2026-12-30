use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct Point { pub x:f64, pub y:f64 }
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Matrix(pub [f64;6]);
impl Default for Matrix { fn default()->Self { Self([1.0,0.0,0.0,1.0,0.0,0.0]) } }
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub enum NodeKind { Corner, Smooth, Symmetric }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct PathNode { pub anchor:Point, #[serde(default)] pub in_handle:Option<Point>, #[serde(default)] pub out_handle:Option<Point>, #[serde(default="corner")] pub kind:NodeKind }
fn corner()->NodeKind { NodeKind::Corner }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag="type",rename_all="snake_case")]
pub enum PathSegment { Move{to:usize}, Line{to:usize}, Cubic{from:usize,to:usize}, Quadratic{control:Point,to:usize} }
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub enum FillRule { #[default] Nonzero, Evenodd }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all="camelCase")]
pub struct NativePath { #[serde(default)] pub nodes:Vec<PathNode>, #[serde(default)] pub segments:Vec<PathSegment>, #[serde(default)] pub closed:bool, #[serde(default)] pub fill_rule:FillRule }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag="space",rename_all="snake_case")]
pub enum ColorValue { Rgb{r:u8,g:u8,b:u8,a:f64}, Cmyk{c:f64,m:f64,y:f64,k:f64,a:f64}, Gray{value:f64,a:f64}, Spot{name:String,alternate:Box<ColorValue>}, Icc{profile:String,components:Vec<f64>,a:f64} }
pub type Color=ColorValue;
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GradientStop { pub offset:f64,pub color:ColorValue,#[serde(default="one")] pub opacity:f64 }
fn one()->f64{1.0}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag="type",rename_all="snake_case")]
pub enum Gradient { Linear{start:Point,end:Point,stops:Vec<GradientStop>,spread:String}, Radial{center:Point,radius_x:f64,radius_y:f64,focus:Option<Point>,stops:Vec<GradientStop>,spread:String}, Mesh{rows:usize,columns:usize,patches:Vec<Vec<ColorValue>>} }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag="type",rename_all="snake_case")]
pub enum Fill { Solid{color:ColorValue}, Gradient{gradient:Gradient}, Pattern{asset_id:String}, None }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stroke { pub paint:Fill, pub width:f64, #[serde(default)] pub line_cap:String, #[serde(default)] pub line_join:String, #[serde(default="four")] pub miter_limit:f64, #[serde(default)] pub dash_array:Vec<f64>, #[serde(default)] pub dash_offset:f64 }
fn four()->f64{4.0}
impl Default for Stroke { fn default()->Self{Self{paint:Fill::None,width:0.0,line_cap:"butt".into(),line_join:"miter".into(),miter_limit:4.0,dash_array:vec![],dash_offset:0.0}} }
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub enum BlendMode { #[default] Normal, Multiply, Screen, Overlay, Darken, Lighten, Difference, Erase, #[serde(alias = "pass through", alias = "passthrough")] PassThrough }
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct Transform { #[serde(default)] pub matrix:Matrix, #[serde(default="one")] pub opacity:f64 }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupData { #[serde(default)] pub child_ids:Vec<String>, #[serde(default)] pub isolated:bool }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClipPath { pub object_id:String, #[serde(default)] pub inverted:bool }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mask { pub object_id:String, #[serde(default)] pub luminance:bool }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextData { pub text:String,pub font_family:String,pub font_size:f64,#[serde(default)] pub x:f64,#[serde(default)] pub y:f64,#[serde(default)] pub font_weight:String,#[serde(default)] pub font_style:String,#[serde(default)] pub letter_spacing:f64,#[serde(default)] pub line_height:f64,#[serde(default)] pub text_path_id:Option<String>,#[serde(default)] pub outlined:bool }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag="kind",rename_all="snake_case")]
pub enum NativeObjectKind { Path{path:NativePath}, Rectangle{x:f64,y:f64,width:f64,height:f64,rx:f64,ry:f64}, Ellipse{cx:f64,cy:f64,rx:f64,ry:f64}, Text{data:TextData}, Image{asset_id:String,x:f64,y:f64,width:f64,height:f64}, Group{data:GroupData}, SymbolInstance{symbol_id:String}, Unknown{format:String,payload:String} }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeObject { pub id:String,pub name:String,pub layer_id:String,#[serde(default)] pub transform:Transform,#[serde(default)] pub projective_transform:Option<[f64;9]>,pub geometry:NativeObjectKind,#[serde(default)] pub fill:Option<Fill>,#[serde(default)] pub stroke:Stroke,#[serde(default)] pub clip_path:Option<ClipPath>,#[serde(default)] pub mask:Option<Mask>,#[serde(default)] pub blend_mode:BlendMode,#[serde(default="true_value")] pub visible:bool,#[serde(default)] pub locked:bool }
fn true_value()->bool{true}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub enum NativeLayerKind { Raster, #[default] Vector, Text, Adjustment, Group }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdLayerBounds { pub left:f64, pub top:f64, pub right:f64, pub bottom:f64 }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdChannelMetadata { pub channel_id:i16, #[serde(default)] pub asset_id:Option<String>, #[serde(default)] pub compression:Option<String>, #[serde(default)] pub bit_depth:Option<u16>, #[serde(default)] pub byte_length:Option<u64> }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdTaggedBlock { pub signature:String, pub key:String, #[serde(default)] pub payload_base64:Option<String> }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdMaskMetadata {
    #[serde(default)] pub bounds:Option<PsdLayerBounds>,
    #[serde(default)] pub default_color:u8,
    #[serde(default)] pub disabled:bool,
    #[serde(default)] pub inverted:bool,
    #[serde(default)] pub relative:bool,
    #[serde(default)] pub density:Option<f64>,
    #[serde(default)] pub feather:Option<f64>,
    #[serde(default)] pub channel_asset_id:Option<String>,
}

/// Native, editable representation of a PSD vector mask. Raw tagged-block data is
/// retained separately so unsupported Photoshop extensions can still round-trip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub struct PsdVectorMaskMetadata {
    #[serde(default)] pub paths: Vec<NativePath>,
    #[serde(default)] pub disabled: bool,
    #[serde(default)] pub inverted: bool,
    #[serde(default)] pub linked: bool,
    #[serde(default)] pub density: Option<f64>,
    #[serde(default)] pub feather: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub enum PsdLayerEffectKind {
    DropShadow, InnerShadow, OuterGlow, InnerGlow, BevelEmboss,
    Satin, ColorOverlay, GradientOverlay, PatternOverlay, Stroke,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdLayerEffect {
    pub id: String,
    pub kind: PsdLayerEffectKind,
    #[serde(default="true_value")] pub enabled: bool,
    #[serde(default)] pub blend_key: Option<String>,
    #[serde(default="one")] pub opacity: f64,
    #[serde(default)] pub color: Option<ColorValue>,
    #[serde(default)] pub angle_degrees: Option<f64>,
    #[serde(default)] pub distance: Option<f64>,
    #[serde(default)] pub size: Option<f64>,
    #[serde(default)] pub spread: Option<f64>,
    #[serde(default)] pub noise: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub struct PsdLayerEffects {
    #[serde(default="true_value")] pub enabled: bool,
    #[serde(default)] pub effects: Vec<PsdLayerEffect>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub enum PsdSmartObjectKind { Embedded, Linked, Cloud }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdSmartObjectMetadata {
    pub kind: PsdSmartObjectKind,
    #[serde(default)] pub asset_id: Option<String>,
    #[serde(default)] pub source_uri: Option<String>,
    #[serde(default)] pub placed_document_id: Option<String>,
    #[serde(default)] pub original_width: Option<u32>,
    #[serde(default)] pub original_height: Option<u32>,
    #[serde(default)] pub transform: Matrix,
    #[serde(default)] pub replaceable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub enum PsdAdjustmentKind {
    Levels, Curves, Exposure, BrightnessContrast, HueSaturation,
    ColorBalance, BlackWhite, PhotoFilter, ChannelMixer, GradientMap,
    SelectiveColor, Invert, Threshold, Posterize, Vibrance,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PsdCurvePoint { pub input: f64, pub output: f64 }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdAdjustmentData {
    pub kind: PsdAdjustmentKind,
    #[serde(default="true_value")] pub enabled: bool,
    /// Typed numeric controls keyed by the adjustment's documented channel/control name.
    #[serde(default)] pub values: HashMap<String, f64>,
    #[serde(default)] pub curves: HashMap<String, Vec<PsdCurvePoint>>,
    #[serde(default)] pub mask_asset_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdTextRun {
    pub start: u32,
    pub end: u32,
    #[serde(default)] pub font_family: Option<String>,
    #[serde(default)] pub font_size: Option<f64>,
    #[serde(default)] pub font_style: Option<String>,
    #[serde(default)] pub color: Option<ColorValue>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct PsdTextMetadata {
    pub text: String,
    #[serde(default)] pub engine_data: Option<String>,
    #[serde(default)] pub runs: Vec<PsdTextRun>,
    #[serde(default)] pub paragraph_data: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all="snake_case")]
pub struct PsdLayerMetadata {
    #[serde(default)] pub source_layer_id:Option<i32>,
    #[serde(default)] pub section_type:Option<String>,
    #[serde(default)] pub blend_key:Option<String>,
    #[serde(default)] pub clipping:bool,
    #[serde(default)] pub clipping_base_layer_id:Option<String>,
    #[serde(default)] pub transparency_protected:bool,
    #[serde(default)] pub position_protected:bool,
    #[serde(default)] pub composite_protected:bool,
    #[serde(default)] pub source_bounds:Option<PsdLayerBounds>,
    #[serde(default)] pub user_mask:Option<PsdMaskMetadata>,
    /// Legacy/raw vector-mask payload retained for compatibility.
    #[serde(default)] pub vector_mask:Option<serde_json::Value>,
    #[serde(default)] pub vector_mask_data:Option<PsdVectorMaskMetadata>,
    /// Legacy/raw layer-effects payload retained for compatibility.
    #[serde(default)] pub effects:Option<serde_json::Value>,
    #[serde(default)] pub effects_data:Option<PsdLayerEffects>,
    #[serde(default)] pub text_engine_data:Option<String>,
    #[serde(default)] pub text_data:Option<PsdTextMetadata>,
    /// Legacy/raw smart-object payload retained for compatibility.
    #[serde(default)] pub smart_object:Option<serde_json::Value>,
    #[serde(default)] pub smart_object_data:Option<PsdSmartObjectMetadata>,
    /// Legacy/raw adjustment payload retained for compatibility.
    #[serde(default)] pub adjustment:Option<serde_json::Value>,
    #[serde(default)] pub adjustment_data:Option<PsdAdjustmentData>,
    #[serde(default)] pub fill_data:Option<serde_json::Value>,
    #[serde(default)] pub additional_channels:Vec<PsdChannelMetadata>,
    #[serde(default)] pub tagged_blocks:Vec<PsdTaggedBlock>,
    #[serde(default)] pub unknown_data:Vec<PsdTaggedBlock>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeLayer { pub id:String,pub name:String,#[serde(default)] pub parent_id:Option<String>,#[serde(default)] pub object_ids:Vec<String>,#[serde(default="true_value")] pub visible:bool,#[serde(default)] pub locked:bool,#[serde(default="one")] pub opacity:f64,#[serde(default)] pub blend_mode:BlendMode,#[serde(default)] pub kind:NativeLayerKind,#[serde(default)] pub fill_opacity:Option<f64>,#[serde(default)] pub psd:Option<PsdLayerMetadata> }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeArtboard { pub id:String,pub name:String,pub x:f64,pub y:f64,pub width:f64,pub height:f64,#[serde(default)] pub layer_ids:Vec<String>,#[serde(default)] pub background:Option<ColorValue> }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub enum NativeAssetKind { Image, EmbeddedFont, Pattern, Symbol, IccProfile, Other }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeAsset { pub id:String,pub mime_type:String,pub kind:NativeAssetKind,#[serde(default)] pub data:Arc<Vec<u8>>,#[serde(default)] pub external_uri:Option<String>,#[serde(default)] pub content_hash:Option<String> }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeGuide {
 pub id:String,
 pub axis:String,
 pub position:f64,
 #[serde(default)] pub locked:bool,
 #[serde(default="true_value")] pub visible:bool,
 #[serde(default)] pub color:Option<ColorValue>,
 #[serde(default)] pub artboard_id:Option<String>,
 #[serde(default="default_guide_scope")] pub scope:String,
}
fn default_guide_scope()->String{"artboard".into()}
fn default_units()->String{"px".into()}
fn default_resolution_dpi()->f64{300.0}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="snake_case")]
pub struct NativeSourceFileV3 { pub id:String, pub name:String, pub mime_type:String, pub asset_id:String, pub byte_length:u64 }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NativeDocumentV3 { pub magic:String,pub schema_version:u32,pub id:String,pub name:String,pub color_space:String,#[serde(default="default_units")] pub units:String,#[serde(default="default_resolution_dpi")] pub resolution_dpi:f64,#[serde(default)] pub artboards:Vec<NativeArtboard>,#[serde(default)] pub layers:Vec<NativeLayer>,#[serde(default)] pub objects:Vec<NativeObject>,#[serde(default)] pub assets:Vec<NativeAsset>,#[serde(default)] pub guides:Vec<NativeGuide>,#[serde(default)] pub color_management:Option<serde_json::Value>,#[serde(default)] pub document_setup:Option<serde_json::Value>,#[serde(default)] pub packaging:Option<serde_json::Value>,#[serde(default)] pub spot_inks:Vec<serde_json::Value>,#[serde(default)] pub adjustments:HashMap<String,Vec<serde_json::Value>>,#[serde(default)] pub source_files:Vec<NativeSourceFileV3>,#[serde(default)] pub source_payloads:HashMap<String,String> }
impl NativeDocumentV3 {
 pub fn validate(&self)->Result<(),String>{
  if self.magic!="YGS3"||self.schema_version!=3{return Err("Unsupported native document schema".into())}
  if !matches!(self.units.as_str(),"px"|"mm"|"cm"|"in"|"pt")||!self.resolution_dpi.is_finite()||self.resolution_dpi<=0.0{return Err("Invalid document units or resolution".into())}
  let mut ids=HashSet::new();
  for id in std::iter::once(&self.id).chain(self.artboards.iter().map(|x|&x.id)).chain(self.layers.iter().map(|x|&x.id)).chain(self.objects.iter().map(|x|&x.id)).chain(self.assets.iter().map(|x|&x.id)).chain(self.guides.iter().map(|x|&x.id)){if id.trim().is_empty()||!ids.insert(id.as_str()){return Err(format!("Empty or duplicate ID: {id}"))}}
  let lids:HashSet<&str>=self.layers.iter().map(|x|x.id.as_str()).collect();let oids:HashSet<&str>=self.objects.iter().map(|x|x.id.as_str()).collect();let aids:HashSet<&str>=self.assets.iter().map(|x|x.id.as_str()).collect();
  let mut source_file_ids=HashSet::new();
  for source in &self.source_files {
   if source.id.trim().is_empty()||source.name.trim().is_empty()||source.mime_type.trim().is_empty()||!source_file_ids.insert(source.id.as_str()){return Err(format!("Invalid or duplicate source file metadata: {}",source.id))}
   let asset=self.assets.iter().find(|asset|asset.id==source.asset_id).ok_or_else(||format!("Missing source file asset: {}",source.asset_id))?;
   if asset.external_uri.is_none()&&asset.data.len() as u64!=source.byte_length{return Err(format!("Source file byte length mismatch: {}",source.id))}
  }
  for (owner,items) in &self.adjustments {
   if owner.trim().is_empty(){return Err("Adjustment owner ID cannot be empty".into())}
   for item in items {if let Some(asset_id)=item.get("maskAssetId").and_then(serde_json::Value::as_str){if !aids.contains(asset_id){return Err(format!("Adjustment references missing mask asset: {asset_id}"))}}}
  }
  fn finite_point(point:&Point)->bool{point.x.is_finite()&&point.y.is_finite()}
  fn unit(value:f64)->bool{value.is_finite()&&(0.0..=1.0).contains(&value)}
  fn valid_color(color:&ColorValue)->bool{match color{
   ColorValue::Rgb{a,..}=>unit(*a),
   ColorValue::Cmyk{c,m,y,k,a}=>[c,m,y,k].iter().all(|v|unit(**v))&&unit(*a),
   ColorValue::Gray{value,a}=>unit(*value)&&unit(*a),
   ColorValue::Spot{alternate,..}=>valid_color(alternate),
   ColorValue::Icc{components,a,..}=>components.iter().all(|v|v.is_finite())&&unit(*a),
  }}
  fn valid_stops(stops:&[GradientStop])->bool{!stops.is_empty()&&stops.iter().all(|stop|stop.offset.is_finite()&&(0.0..=1.0).contains(&stop.offset)&&unit(stop.opacity)&&valid_color(&stop.color))}
  fn valid_fill(fill:&Fill)->bool{match fill{
   Fill::None=>true,
   Fill::Solid{color}=>valid_color(color),
   Fill::Pattern{asset_id}=>!asset_id.trim().is_empty(),
   Fill::Gradient{gradient}=>match gradient{
    Gradient::Linear{start,end,stops,..}=>finite_point(start)&&finite_point(end)&&valid_stops(stops),
    Gradient::Radial{center,radius_x,radius_y,focus,stops,..}=>finite_point(center)&&radius_x.is_finite()&&*radius_x>=0.0&&radius_y.is_finite()&&*radius_y>=0.0&&focus.as_ref().is_none_or(finite_point)&&valid_stops(stops),
    Gradient::Mesh{rows,columns,patches}=>*rows>0&&*columns>0&&!patches.is_empty()&&patches.iter().flatten().all(valid_color),
   },
  }}
  // Reject parent cycles before the editor traverses the layer tree.
  for layer in &self.layers {
   let mut chain=HashSet::new();
   let mut cursor=Some(layer.id.as_str());
   while let Some(id)=cursor {
    if !chain.insert(id.to_owned()){return Err(format!("Layer parent cycle: {id}"))}
    cursor=self.layers.iter().find(|candidate|candidate.id==id).and_then(|candidate|candidate.parent_id.as_deref());
   }
  }
  // Every object belongs to exactly one layer, and the layer index agrees with the object owner.
  let mut assigned=HashSet::new();
  for layer in &self.layers {
   for object_id in &layer.object_ids {
    if !assigned.insert(object_id.as_str()){return Err(format!("Object listed in multiple layers: {object_id}"))}
    let object=self.objects.iter().find(|object|object.id==*object_id).ok_or_else(||format!("Missing object: {object_id}"))?;
    if object.layer_id!=layer.id{return Err(format!("Object layer ownership mismatch: {object_id}"))}
   }
  }
  for object in &self.objects {
   if !assigned.contains(object.id.as_str()){return Err(format!("Object is not indexed by its layer: {}",object.id))}
  }
  for l in &self.layers {if let Some(psd)=&l.psd {
    let valid_bounds=|bounds:&PsdLayerBounds|[bounds.left,bounds.top,bounds.right,bounds.bottom].iter().all(|v|v.is_finite())&&bounds.right>=bounds.left&&bounds.bottom>=bounds.top;
    if psd.source_bounds.as_ref().is_some_and(|b|!valid_bounds(b))||psd.user_mask.as_ref().and_then(|m|m.bounds.as_ref()).is_some_and(|b|!valid_bounds(b)) { return Err(format!("Invalid PSD layer bounds: {}",l.id)); }
    if psd.user_mask.as_ref().is_some_and(|m|m.density.is_some_and(|v|!unit(v))||m.feather.is_some_and(|v|!v.is_finite()||v<0.0)) { return Err(format!("Invalid PSD mask parameters: {}",l.id)); }
    if psd.user_mask.as_ref().and_then(|m|m.channel_asset_id.as_ref()).is_some_and(|id|!aids.contains(id.as_str())) { return Err(format!("PSD user mask references missing channel asset: {}",l.id)); }
    if let Some(mask)=&psd.vector_mask_data {
      if mask.density.is_some_and(|v|!unit(v))||mask.feather.is_some_and(|v|!v.is_finite()||v<0.0) { return Err(format!("Invalid PSD vector mask parameters: {}",l.id)); }
      for path in &mask.paths {
        if path.nodes.iter().any(|n|!finite_point(&n.anchor)||n.in_handle.as_ref().is_some_and(|p|!finite_point(p))||n.out_handle.as_ref().is_some_and(|p|!finite_point(p))) {
          return Err(format!("Invalid PSD vector mask path: {}",l.id));
        }
      }
    }
    if let Some(effects)=&psd.effects_data {
      let mut effect_ids=HashSet::new();
      if effects.effects.iter().any(|effect|effect.id.trim().is_empty()||!effect_ids.insert(effect.id.as_str())||!unit(effect.opacity)||effect.angle_degrees.is_some_and(|v|!v.is_finite())||[effect.distance,effect.size,effect.spread,effect.noise].into_iter().flatten().any(|v|!v.is_finite()||v<0.0)||effect.color.as_ref().is_some_and(|color|!valid_color(color))) {
        return Err(format!("Invalid PSD layer effects: {}",l.id));
      }
    }
    if let Some(smart)=&psd.smart_object_data {
      if smart.asset_id.as_ref().is_some_and(|id|!aids.contains(id.as_str()))||smart.original_width==Some(0)||smart.original_height==Some(0)||!smart.transform.0.iter().all(|v|v.is_finite()) {
        return Err(format!("Invalid PSD smart object metadata: {}",l.id));
      }
      if smart.kind==PsdSmartObjectKind::Embedded&&smart.asset_id.is_none() {
        return Err(format!("Embedded PSD smart object is missing its source asset: {}",l.id));
      }
    }
    if let Some(adjustment)=&psd.adjustment_data {
      if adjustment.values.values().any(|v|!v.is_finite())||adjustment.curves.values().any(|points|points.iter().any(|p|!p.input.is_finite()||!p.output.is_finite()))||adjustment.mask_asset_id.as_ref().is_some_and(|id|!aids.contains(id.as_str())) {
        return Err(format!("Invalid PSD adjustment data: {}",l.id));
      }
    }
    if let Some(text)=&psd.text_data {
      if text.runs.iter().any(|run|run.start>run.end||run.end as usize>text.text.encode_utf16().count()||run.font_size.is_some_and(|size|!size.is_finite()||size<=0.0)||run.color.as_ref().is_some_and(|color|!valid_color(color))) {
        return Err(format!("Invalid PSD text runs: {}",l.id));
      }
    }
    if psd.clipping_base_layer_id.as_ref().is_some_and(|id|!lids.contains(id.as_str())||id==&l.id) { return Err(format!("Invalid PSD clipping base layer: {}",l.id)); }
    if psd.additional_channels.iter().any(|c|c.byte_length.is_some_and(|n|n>2_147_483_648)||c.bit_depth.is_some_and(|d|!matches!(d,1|8|16|32))) { return Err(format!("Invalid PSD channel metadata: {}",l.id)); }
    if psd.tagged_blocks.iter().chain(psd.unknown_data.iter()).any(|b|b.signature.len()!=4||b.key.trim().is_empty()) { return Err(format!("Invalid PSD tagged block: {}",l.id)); }
  } if !l.opacity.is_finite()||!(0.0..=1.0).contains(&l.opacity)||l.fill_opacity.is_some_and(|value|!value.is_finite()||!(0.0..=1.0).contains(&value)){return Err(format!("Invalid layer opacity: {}",l.id))}if let Some(p)=&l.parent_id{if !lids.contains(p.as_str()){return Err(format!("Missing parent layer: {p}"))}}for id in &l.object_ids{if !oids.contains(id.as_str()){return Err(format!("Missing object: {id}"))}}}
  for b in &self.artboards{if ![b.x,b.y,b.width,b.height].iter().all(|v|v.is_finite())||b.width<=0.0||b.height<=0.0||b.background.as_ref().is_some_and(|color|!valid_color(color)){return Err(format!("Invalid artboard: {}",b.id))}for id in &b.layer_ids{if !lids.contains(id.as_str()){return Err(format!("Missing layer: {id}"))}}}
  let board_ids:HashSet<&str>=self.artboards.iter().map(|board|board.id.as_str()).collect();
  for guide in &self.guides{
   if !guide.position.is_finite()||!matches!(guide.axis.as_str(),"x"|"y")||!matches!(guide.scope.as_str(),"artboard"|"canvas")||guide.color.as_ref().is_some_and(|color|!valid_color(color)){
    return Err(format!("Invalid guide: {}",guide.id));
   }
   if guide.artboard_id.as_ref().is_some_and(|id|!board_ids.contains(id.as_str())){
    return Err(format!("Guide references missing artboard: {}",guide.id));
   }
  }
  // Guard the transform and editable path data before render or hit-test code consumes them.
  for object in &self.objects {
   if !object.transform.matrix.0.iter().all(|value|value.is_finite())||!object.transform.opacity.is_finite()||!(0.0..=1.0).contains(&object.transform.opacity){
    return Err(format!("Invalid object transform: {}",object.id))
   }
   if let Some(matrix) = object.projective_transform {
    if !matrix.iter().all(|value| value.is_finite()) {
     return Err(format!("Invalid projective transform: {}", object.id));
    }
    // Homographies are scale-invariant: compare the determinant after
    // normalizing the matrix so a small but valid scalar multiple of identity
    // is not incorrectly classified as singular.
    let scale = matrix.iter().fold(0.0_f64, |largest, value| largest.max(value.abs()));
    if scale == 0.0 {
     return Err(format!("Singular projective transform: {}", object.id));
    }
    let normalized = matrix.map(|value| value / scale);
    let [a,b,c,d,e,f,g,h,i] = normalized;
    let determinant = a*(e*i-f*h) + b*(f*g-d*i) + c*(d*h-e*g);
    if !determinant.is_finite() || determinant.abs() < 1e-12 {
     return Err(format!("Singular projective transform: {}", object.id));
    }
   }
   if !object.stroke.width.is_finite()||object.stroke.width<0.0||!object.stroke.miter_limit.is_finite()||object.stroke.miter_limit<0.0||!object.stroke.dash_offset.is_finite()||object.stroke.dash_array.iter().any(|value|!value.is_finite()||*value<0.0)||!valid_fill(&object.stroke.paint)||object.fill.as_ref().is_some_and(|fill|!valid_fill(fill)){
    return Err(format!("Invalid stroke geometry: {}",object.id))
   }
   match &object.geometry {
    NativeObjectKind::Path{path}=>{
     for node in &path.nodes {
      let finite=|point:&Point|point.x.is_finite()&&point.y.is_finite();
      if !finite(&node.anchor)||node.in_handle.as_ref().is_some_and(|point|!finite(point))||node.out_handle.as_ref().is_some_and(|point|!finite(point)){
       return Err(format!("Non-finite path node: {}",object.id))
      }
     }
    }
    NativeObjectKind::Rectangle{x,y,width,height,rx,ry}=>{
     if ![x,y,width,height,rx,ry].iter().all(|value|value.is_finite())||*width<0.0||*height<0.0||*rx<0.0||*ry<0.0{return Err(format!("Invalid rectangle geometry: {}",object.id))}
    }
    NativeObjectKind::Ellipse{cx,cy,rx,ry}=>{
     if ![cx,cy,rx,ry].iter().all(|value|value.is_finite())||*rx<0.0||*ry<0.0{return Err(format!("Invalid ellipse geometry: {}",object.id))}
    }
    NativeObjectKind::Image{x,y,width,height,..}=>{
     if ![x,y,width,height].iter().all(|value|value.is_finite())||*width<0.0||*height<0.0{return Err(format!("Invalid image geometry: {}",object.id))}
    }
    _=>{}
   }
  }
  // Groups form a directed acyclic graph; a corrupt cycle would recurse forever in the editor.
  fn visit_group(id:&str,objects:&[NativeObject],visiting:&mut HashSet<String>,visited:&mut HashSet<String>)->Result<(),String>{
   if visited.contains(id){return Ok(())}
   if !visiting.insert(id.to_owned()){return Err(format!("Group cycle: {id}"))}
   if let Some(object)=objects.iter().find(|object|object.id==id){
    if let NativeObjectKind::Group{data}=&object.geometry {
     for child in &data.child_ids {
      if child==id{return Err(format!("Group contains itself: {id}"))}
      visit_group(child,objects,visiting,visited)?;
     }
    }
   }
   visiting.remove(id);visited.insert(id.to_owned());Ok(())
  }
  let mut visiting=HashSet::new();let mut visited=HashSet::new();
  for object in &self.objects {if matches!(&object.geometry,NativeObjectKind::Group{..}){visit_group(&object.id,&self.objects,&mut visiting,&mut visited)?;}}
  for o in &self.objects{if let Some(Fill::Pattern{asset_id})=o.fill.as_ref(){if !aids.contains(asset_id.as_str()){return Err(format!("Missing pattern asset: {asset_id}"))}}if let Fill::Pattern{asset_id}=&o.stroke.paint{if !aids.contains(asset_id.as_str()){return Err(format!("Missing stroke pattern asset: {asset_id}"))}}if !lids.contains(o.layer_id.as_str()){return Err(format!("Missing owner layer: {}",o.layer_id))}if let Some(c)=&o.clip_path{if !oids.contains(c.object_id.as_str()){return Err(format!("Missing clip object: {}",c.object_id))}}if let Some(m)=&o.mask{if !oids.contains(m.object_id.as_str()){return Err(format!("Missing mask object: {}",m.object_id))}}match &o.geometry{NativeObjectKind::Image{asset_id,..}=>if !aids.contains(asset_id.as_str()){return Err(format!("Missing image asset: {asset_id}"))},NativeObjectKind::Group{data}=>{for id in &data.child_ids{if !oids.contains(id.as_str()){return Err(format!("Missing group child: {id}"))}}},NativeObjectKind::SymbolInstance{symbol_id}=>if !aids.contains(symbol_id.as_str()){return Err(format!("Missing symbol: {symbol_id}"))},NativeObjectKind::Path{path}=>for s in &path.segments{let ix:Vec<usize>=match s{PathSegment::Move{to}|PathSegment::Line{to}|PathSegment::Quadratic{to,..}=>vec![*to],PathSegment::Cubic{from,to}=>vec![*from,*to]};if ix.iter().any(|i|*i>=path.nodes.len()){return Err(format!("Invalid path node: {}",o.id))}},NativeObjectKind::Text{data}=>if !data.font_size.is_finite()||data.font_size<=0.0{return Err(format!("Invalid font size: {}",o.id))},_=>{}}}
  Ok(())
 }
}
#[cfg(test)] mod tests {
 use super::*;
 fn sample()->NativeDocumentV3{NativeDocumentV3{magic:"YGS3".into(),schema_version:3,id:"doc".into(),name:"Test".into(),color_space:"srgb".into(),units:"px".into(),resolution_dpi:300.0,artboards:vec![NativeArtboard{id:"board".into(),name:"Board".into(),x:0.0,y:0.0,width:100.0,height:100.0,layer_ids:vec!["layer".into()],background:None}],layers:vec![NativeLayer{id:"layer".into(),name:"Layer".into(),parent_id:None,object_ids:vec!["path".into()],visible:true,locked:false,opacity:1.0,blend_mode:BlendMode::Normal,kind:NativeLayerKind::Vector,fill_opacity:None, psd: None}],objects:vec![NativeObject{id:"path".into(),name:"Bezier".into(),layer_id:"layer".into(),transform:Transform::default(),projective_transform:None,geometry:NativeObjectKind::Path{path:NativePath{nodes:vec![PathNode{anchor:Point{x:0.0,y:0.0},in_handle:None,out_handle:Some(Point{x:20.0,y:0.0}),kind:NodeKind::Smooth},PathNode{anchor:Point{x:100.0,y:100.0},in_handle:Some(Point{x:80.0,y:100.0}),out_handle:None,kind:NodeKind::Smooth}],segments:vec![PathSegment::Move{to:0},PathSegment::Cubic{from:0,to:1}],closed:false,fill_rule:FillRule::Nonzero}},fill:None,stroke:Stroke::default(),clip_path:None,mask:None,blend_mode:BlendMode::Normal,visible:true,locked:false}],assets:vec![],guides:vec![],color_management: None, document_setup: None, packaging: None, spot_inks: vec![], adjustments: HashMap::new(), source_files: vec![], source_payloads:Default::default()}}
 #[test]fn validates(){assert!(sample().validate().is_ok())}
 #[test]fn rejects_singular_projective_transforms(){let mut d=sample();d.objects[0].projective_transform=Some([1.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,1.0]);assert!(d.validate().unwrap_err().contains("Singular projective transform"))}
 #[test]fn rejects_non_finite_projective_transforms(){let mut d=sample();d.objects[0].projective_transform=Some([1.0,0.0,0.0,0.0,f64::NAN,0.0,0.0,0.0,1.0]);assert!(d.validate().unwrap_err().contains("Invalid projective transform"))}
 #[test]fn accepts_scale_equivalent_projective_identity(){let mut d=sample();d.objects[0].projective_transform=Some([1e-6,0.0,0.0,0.0,1e-6,0.0,0.0,0.0,1e-6]);assert!(d.validate().is_ok())}
 #[test]fn document_metadata_and_source_file_references_round_trip(){let mut d=sample();let bytes=Arc::new(vec![65u8,66,67]);d.assets.push(NativeAsset{id:"source-asset".into(),mime_type:"application/postscript".into(),kind:NativeAssetKind::Other,data:bytes,external_uri:None,content_hash:None});d.color_management=Some(serde_json::json!({"workingRgbProfile":"sRGB","blackPointCompensation":true}));d.document_setup=Some(serde_json::json!({"bitDepth":16,"rasterEffectsPpi":300}));d.packaging=Some(serde_json::json!({"widthCm":18.0,"heightCm":28.0}));d.spot_inks=vec![serde_json::json!({"id":"spot-1","name":"PANTONE 186 C"})];d.adjustments.insert("layer".into(),vec![serde_json::json!({"kind":"levels","enabled":true})]);d.source_files.push(NativeSourceFileV3{id:"source-1".into(),name:"original.ai".into(),mime_type:"application/postscript".into(),asset_id:"source-asset".into(),byte_length:3});assert!(d.validate().is_ok());let json=serde_json::to_string(&d).unwrap();let decoded:NativeDocumentV3=serde_json::from_str(&json).unwrap();assert_eq!(decoded,d)}
 #[test]fn rejects_source_file_asset_length_mismatch(){let mut d=sample();d.assets.push(NativeAsset{id:"source-asset".into(),mime_type:"application/postscript".into(),kind:NativeAssetKind::Other,data:Arc::new(vec![1,2]),external_uri:None,content_hash:None});d.source_files.push(NativeSourceFileV3{id:"source-1".into(),name:"original.ai".into(),mime_type:"application/postscript".into(),asset_id:"source-asset".into(),byte_length:3});assert!(d.validate().unwrap_err().contains("byte length mismatch"))}
 #[test]fn json_roundtrip_keeps_handles(){let d=sample();let s=serde_json::to_string(&d).unwrap();let r:NativeDocumentV3=serde_json::from_str(&s).unwrap();assert_eq!(d,r)}
 #[test]fn rejects_bad_node_index(){let mut d=sample();if let NativeObjectKind::Path{path}=&mut d.objects[0].geometry{path.segments.push(PathSegment::Line{to:9})}assert!(d.validate().is_err())}

 #[test]fn rejects_layer_parent_cycles(){let mut d=sample();d.layers[0].parent_id=Some("layer".into());assert!(d.validate().unwrap_err().contains("Layer parent cycle"))}
 #[test]fn rejects_group_cycles(){let mut d=sample();d.objects[0].geometry=NativeObjectKind::Group{data:GroupData{child_ids:vec!["path".into()],isolated:false}};assert!(d.validate().unwrap_err().contains("Group contains itself"))}
 #[test]fn rejects_non_finite_object_transforms(){let mut d=sample();d.objects[0].transform.matrix.0[4]=f64::NAN;assert!(d.validate().unwrap_err().contains("Invalid object transform"))}
 #[test]fn rejects_unindexed_objects(){let mut d=sample();d.layers[0].object_ids.clear();assert!(d.validate().unwrap_err().contains("not indexed by its layer"))}
 #[test]fn rejects_non_finite_gradient_coordinates(){let mut d=sample();d.objects[0].fill=Some(Fill::Gradient{gradient:Gradient::Linear{start:Point{x:f64::NAN,y:0.0},end:Point{x:100.0,y:100.0},stops:vec![GradientStop{offset:0.0,color:ColorValue::Rgb{r:0,g:0,b:0,a:1.0},opacity:1.0}],spread:"pad".into()}});assert!(d.validate().unwrap_err().contains("Invalid stroke geometry"))}
 #[test]fn rejects_invalid_gradient_stop_alpha(){let mut d=sample();d.objects[0].stroke.paint=Fill::Solid{color:ColorValue::Gray{value:0.5,a:1.5}};assert!(d.validate().unwrap_err().contains("Invalid stroke geometry"))}
 #[test]fn rejects_invalid_document_units_and_resolution(){let mut d=sample();d.units="em".into();assert!(d.validate().unwrap_err().contains("Invalid document units"));let mut d=sample();d.resolution_dpi=f64::NAN;assert!(d.validate().unwrap_err().contains("Invalid document units"))}
 #[test]fn rejects_invalid_layer_fill_opacity(){let mut d=sample();d.layers[0].fill_opacity=Some(1.5);assert!(d.validate().unwrap_err().contains("Invalid layer opacity"))}
 #[test]fn validates_scoped_guides(){let mut d=sample();d.guides.push(NativeGuide{id:"guide".into(),axis:"x".into(),position:25.0,locked:true,visible:true,color:None,artboard_id:Some("board".into()),scope:"artboard".into()});assert!(d.validate().is_ok())}
 #[test]fn rejects_non_finite_guide_position(){let mut d=sample();d.guides.push(NativeGuide{id:"guide".into(),axis:"y".into(),position:f64::NAN,locked:false,visible:true,color:None,artboard_id:Some("board".into()),scope:"artboard".into()});assert!(d.validate().unwrap_err().contains("Invalid guide"))}
 #[test]fn rejects_guide_with_missing_artboard(){let mut d=sample();d.guides.push(NativeGuide{id:"guide".into(),axis:"x".into(),position:25.0,locked:false,visible:true,color:None,artboard_id:Some("missing".into()),scope:"artboard".into()});assert!(d.validate().unwrap_err().contains("missing artboard"))}
 #[test]fn psd_layer_metadata_round_trips_without_losing_descriptors(){let mut d=sample();d.layers[0].psd=Some(PsdLayerMetadata{source_layer_id:Some(42),section_type:Some("pixel".into()),blend_key:Some("norm".into()),clipping:true,clipping_base_layer_id:None,transparency_protected:true,position_protected:false,composite_protected:false,source_bounds:Some(PsdLayerBounds{left:-10.0,top:2.0,right:90.0,bottom:102.0}),user_mask:Some(PsdMaskMetadata{bounds:None,default_color:255,disabled:false,inverted:false,relative:false,density:Some(0.8),feather:Some(1.5),channel_asset_id:None}),vector_mask:Some(serde_json::json!({"paths":[{"closed":true}]})),vector_mask_data:None,effects:Some(serde_json::json!({"dropShadow":{"enabled":true}})),effects_data:None,text_engine_data:Some("EngineData".into()),text_data:None,smart_object:Some(serde_json::json!({"uniqueId":"abc"})),smart_object_data:None,adjustment:Some(serde_json::json!({"type":"curves"})),adjustment_data:None,fill_data:None,additional_channels:vec![PsdChannelMetadata{channel_id:-2,asset_id:None,compression:Some("zip".into()),bit_depth:Some(16),byte_length:Some(128)}],tagged_blocks:vec![PsdTaggedBlock{signature:"8BIM".into(),key:"luni".into(),payload_base64:Some("AQID".into())}],unknown_data:vec![]});let json=serde_json::to_string(&d).unwrap();let decoded:NativeDocumentV3=serde_json::from_str(&json).unwrap();assert_eq!(decoded,d);assert!(decoded.validate().is_ok())}
 #[test]fn rejects_invalid_psd_layer_bounds_and_mask_values(){let mut d=sample();d.layers[0].psd=Some(PsdLayerMetadata{source_bounds:Some(PsdLayerBounds{left:10.0,top:0.0,right:0.0,bottom:10.0}),..PsdLayerMetadata::default()});assert!(d.validate().unwrap_err().contains("Invalid PSD layer bounds"));let mut d=sample();d.layers[0].psd=Some(PsdLayerMetadata{user_mask:Some(PsdMaskMetadata{density:Some(1.5),..PsdMaskMetadata{bounds:None,default_color:0,disabled:false,inverted:false,relative:false,density:None,feather:None,channel_asset_id:None}}),..PsdLayerMetadata::default()});assert!(d.validate().unwrap_err().contains("Invalid PSD mask parameters"))}
 #[test]fn accepts_photoshop_pass_through_blend_mode(){let mut value=serde_json::to_value(sample()).unwrap();value["layers"][0]["blend_mode"]=serde_json::Value::String("pass through".into());let decoded:NativeDocumentV3=serde_json::from_value(value).unwrap();assert_eq!(decoded.layers[0].blend_mode,BlendMode::PassThrough);let encoded=serde_json::to_value(&decoded).unwrap();assert_eq!(encoded["layers"][0]["blend_mode"],"pass_through");assert!(decoded.validate().is_ok())}

 #[test]
 fn typed_psd_layer_features_round_trip_as_native_editable_data() {
  let mut d=sample();
  d.assets.push(NativeAsset{id:"smart-source".into(),mime_type:"application/psd".into(),kind:NativeAssetKind::Other,data:Arc::new(vec![1,2,3]),external_uri:None,content_hash:None});
  d.layers[0].psd=Some(PsdLayerMetadata{
   vector_mask_data:Some(PsdVectorMaskMetadata{paths:vec![NativePath{nodes:vec![PathNode{anchor:Point{x:1.0,y:2.0},in_handle:None,out_handle:None,kind:NodeKind::Corner}],segments:vec![PathSegment::Move{to:0}],closed:true,fill_rule:FillRule::Evenodd}],disabled:false,inverted:false,linked:true,density:Some(0.9),feather:Some(0.5)}),
   effects_data:Some(PsdLayerEffects{enabled:true,effects:vec![PsdLayerEffect{id:"shadow".into(),kind:PsdLayerEffectKind::DropShadow,enabled:true,blend_key:Some("mul ".into()),opacity:0.75,color:Some(ColorValue::Rgb{r:0,g:0,b:0,a:1.0}),angle_degrees:Some(120.0),distance:Some(8.0),size:Some(12.0),spread:Some(0.2),noise:Some(0.0)}]}),
   smart_object_data:Some(PsdSmartObjectMetadata{kind:PsdSmartObjectKind::Embedded,asset_id:Some("smart-source".into()),source_uri:None,placed_document_id:None,original_width:Some(800),original_height:Some(600),transform:Matrix::default(),replaceable:true}),
   adjustment_data:Some(PsdAdjustmentData{kind:PsdAdjustmentKind::Curves,enabled:true,values:HashMap::from([("opacity".into(),0.8)]),curves:HashMap::from([("composite".into(),vec![PsdCurvePoint{input:0.0,output:0.0},PsdCurvePoint{input:1.0,output:0.95}])]),mask_asset_id:None}),
   text_data:Some(PsdTextMetadata{text:"Hello".into(),engine_data:Some("EngineData".into()),runs:vec![PsdTextRun{start:0,end:5,font_family:Some("Arial".into()),font_size:Some(24.0),font_style:Some("Bold".into()),color:None}],paragraph_data:vec![]}),
   ..PsdLayerMetadata::default()
  });
  assert!(d.validate().is_ok());
  let encoded=serde_json::to_string(&d).unwrap();
  let decoded:NativeDocumentV3=serde_json::from_str(&encoded).unwrap();
  assert_eq!(decoded,d);
 }

 #[test]
 fn rejects_typed_psd_features_with_dangling_assets_or_invalid_values() {
  let mut d=sample();
  d.layers[0].psd=Some(PsdLayerMetadata{smart_object_data:Some(PsdSmartObjectMetadata{kind:PsdSmartObjectKind::Embedded,asset_id:Some("missing".into()),source_uri:None,placed_document_id:None,original_width:Some(10),original_height:Some(10),transform:Matrix::default(),replaceable:true}),..PsdLayerMetadata::default()});
  assert!(d.validate().unwrap_err().contains("smart object"));
  let mut d=sample();
  d.layers[0].psd=Some(PsdLayerMetadata{effects_data:Some(PsdLayerEffects{enabled:true,effects:vec![PsdLayerEffect{id:"fx".into(),kind:PsdLayerEffectKind::Stroke,enabled:true,blend_key:None,opacity:1.5,color:None,angle_degrees:None,distance:None,size:None,spread:None,noise:None}]}),..PsdLayerMetadata::default()});
  assert!(d.validate().unwrap_err().contains("layer effects"));
  let mut d=sample();
  d.layers[0].psd=Some(PsdLayerMetadata{text_data:Some(PsdTextMetadata{text:"abc".into(),engine_data:None,runs:vec![PsdTextRun{start:0,end:4,font_family:None,font_size:None,font_style:None,color:None}],paragraph_data:vec![]}),..PsdLayerMetadata::default()});
  assert!(d.validate().unwrap_err().contains("text runs"));
 }

}
