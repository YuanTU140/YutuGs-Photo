use crate::{Document, DocumentError};
use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum EditCommand {
    RenameLayer { layer_id: String, name: String },
    SetLayerVisibility { layer_id: String, visible: bool },
    SetLayerOpacity { layer_id: String, opacity: f64 },
    ReorderLayer { artboard_id: String, layer_id: String, to_index: usize },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditError(pub String);
impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}
impl std::error::Error for EditError {}
impl From<DocumentError> for EditError {
    fn from(value: DocumentError) -> Self { Self(value.0) }
}

/// Rust-owned document session with snapshot-based undo/redo.
/// The first implementation favors correctness; a tiled/command-delta history
/// replaces snapshots before very large raster documents are enabled.
pub struct EditorSession {
    document: Document,
    undo: Vec<Document>,
    redo: Vec<Document>,
}

impl EditorSession {
    pub fn new(document: Document) -> Result<Self, EditError> {
        document.validate()?;
        Ok(Self { document, undo: Vec::new(), redo: Vec::new() })
    }

    pub fn document(&self) -> &Document { &self.document }

    pub fn apply(&mut self, command: EditCommand) -> Result<(), EditError> {
        let mut next = self.document.clone();
        match command {
            EditCommand::RenameLayer { layer_id, name } => {
                let layer = next.layers.iter_mut().find(|v| v.id == layer_id)
                    .ok_or_else(|| EditError(format!("Unknown layer: {layer_id}")))?;
                if name.trim().is_empty() { return Err(EditError("Layer name cannot be empty".into())); }
                layer.name = name;
            }
            EditCommand::SetLayerVisibility { layer_id, visible } => {
                let layer = next.layers.iter_mut().find(|v| v.id == layer_id)
                    .ok_or_else(|| EditError(format!("Unknown layer: {layer_id}")))?;
                layer.visible = visible;
            }
            EditCommand::SetLayerOpacity { layer_id, opacity } => {
                let layer = next.layers.iter_mut().find(|v| v.id == layer_id)
                    .ok_or_else(|| EditError(format!("Unknown layer: {layer_id}")))?;
                if !opacity.is_finite() || !(0.0..=1.0).contains(&opacity) {
                    return Err(EditError("Opacity must be between 0 and 1".into()));
                }
                layer.opacity = opacity;
            }
            EditCommand::ReorderLayer { artboard_id, layer_id, to_index } => {
                let board = next.artboards.iter_mut().find(|v| v.id == artboard_id)
                    .ok_or_else(|| EditError(format!("Unknown artboard: {artboard_id}")))?;
                let from = board.layer_ids.iter().position(|id| id == &layer_id)
                    .ok_or_else(|| EditError(format!("Layer {layer_id} is not on this artboard")))?;
                if to_index >= board.layer_ids.len() {
                    return Err(EditError("Layer destination index is out of range".into()));
                }
                let id = board.layer_ids.remove(from);
                board.layer_ids.insert(to_index, id);
            }
        }
        next.validate()?;
        self.undo.push(std::mem::replace(&mut self.document, next));
        self.redo.clear();
        Ok(())
    }

    pub fn undo(&mut self) -> Result<bool, EditError> {
        if let Some(previous) = self.undo.pop() {
            self.redo.push(std::mem::replace(&mut self.document, previous));
            Ok(true)
        } else { Ok(false) }
    }

    pub fn redo(&mut self) -> Result<bool, EditError> {
        if let Some(next) = self.redo.pop() {
            self.undo.push(std::mem::replace(&mut self.document, next));
            Ok(true)
        } else { Ok(false) }
    }
}
