use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColorSpace { Srgb, DisplayP3, Cmyk, Gray }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerKind { Raster, Vector, Text, Group, Adjustment }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bounds { pub x: f64, pub y: f64, pub width: f64, pub height: f64 }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GraphicObjectKind {
    Rectangle,
    Ellipse,
    Path { data: String, closed: bool },
    Text { text: String, font_family: String, font_size: f64 },
    Image { asset_id: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphicObject {
    pub id: String,
    pub layer_id: String,
    pub bounds: Bounds,
    pub kind: GraphicObjectKind,
    pub fill: Option<String>,
    pub stroke: Option<String>,
    pub stroke_width: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub id: String,
    pub name: String,
    pub kind: LayerKind,
    pub visible: bool,
    pub locked: bool,
    /// Normalized opacity in the inclusive range 0.0..=1.0.
    pub opacity: f64,
    /// Object order is back-to-front; the final object is topmost.
    pub object_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Artboard {
    pub id: String,
    pub name: String,
    pub width: f64,
    pub height: f64,
    pub dpi: f64,
    /// Layer order is back-to-front; the final layer is topmost.
    pub layer_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: String,
    pub mime_type: String,
    /// Binary payload is kept separate from vector object geometry in the model.
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Document {
    pub id: String,
    pub name: String,
    pub color_space: ColorSpace,
    pub artboards: Vec<Artboard>,
    pub layers: Vec<Layer>,
    pub objects: Vec<GraphicObject>,
    pub assets: Vec<MediaAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocumentError(pub String);

impl fmt::Display for DocumentError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}
impl std::error::Error for DocumentError {}

impl Document {
    /// Validate IDs, references, numeric geometry, and normalized layer opacity
    /// before a document is accepted or serialized.
    pub fn validate(&self) -> Result<(), DocumentError> {
        let mut ids = HashSet::new();
        for id in std::iter::once(&self.id)
            .chain(self.artboards.iter().map(|v| &v.id))
            .chain(self.layers.iter().map(|v| &v.id))
            .chain(self.objects.iter().map(|v| &v.id))
            .chain(self.assets.iter().map(|v| &v.id))
        {
            if id.trim().is_empty() { return Err(DocumentError("Document contains an empty ID".into())); }
            if !ids.insert(id.as_str()) { return Err(DocumentError(format!("Duplicate ID: {id}"))); }
        }

        for board in &self.artboards {
            if !finite_positive(board.width) || !finite_positive(board.height) || !finite_positive(board.dpi) {
                return Err(DocumentError(format!("Artboard {} has invalid dimensions or DPI", board.id)));
            }
            for layer_id in &board.layer_ids {
                if !self.layers.iter().any(|layer| layer.id == *layer_id) {
                    return Err(DocumentError(format!("Artboard {} references missing layer {}", board.id, layer_id)));
                }
            }
        }

        for layer in &self.layers {
            if !layer.opacity.is_finite() || !(0.0..=1.0).contains(&layer.opacity) {
                return Err(DocumentError(format!("Layer {} opacity must be between 0 and 1", layer.id)));
            }
            for object_id in &layer.object_ids {
                let object = self.objects.iter().find(|object| object.id == *object_id)
                    .ok_or_else(|| DocumentError(format!("Layer {} references missing object {}", layer.id, object_id)))?;
                if object.layer_id != layer.id {
                    return Err(DocumentError(format!("Object {} has inconsistent layer ownership", object.id)));
                }
            }
        }

        for object in &self.objects {
            if !self.layers.iter().any(|layer| layer.id == object.layer_id) {
                return Err(DocumentError(format!("Object {} references missing layer {}", object.id, object.layer_id)));
            }
            let b = &object.bounds;
            if !b.x.is_finite() || !b.y.is_finite() || !finite_positive(b.width) || !finite_positive(b.height) {
                return Err(DocumentError(format!("Object {} has invalid bounds", object.id)));
            }
            if !object.stroke_width.is_finite() || object.stroke_width < 0.0 {
                return Err(DocumentError(format!("Object {} has invalid stroke width", object.id)));
            }
            if let GraphicObjectKind::Image { asset_id } = &object.kind {
                if !self.assets.iter().any(|asset| asset.id == *asset_id) {
                    return Err(DocumentError(format!("Image object {} references missing asset {}", object.id, asset_id)));
                }
            }
        }
        Ok(())
    }
}

fn finite_positive(value: f64) -> bool { value.is_finite() && value > 0.0 }
