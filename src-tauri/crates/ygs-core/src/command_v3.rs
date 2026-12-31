use crate::{
    NativeDocumentV3, NativeGuide, NativeObject, NativeObjectKind, NativePath, PathNode, Transform, Fill, Stroke, ColorValue, PsdLayerMetadata,
};
use std::fmt;

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "command", rename_all = "snake_case")]
pub enum EditCommandV3 {
    RenameObject { object_id: String, name: String },
    SetObjectVisibility { object_id: String, visible: bool },
    SetObjectLocked { object_id: String, locked: bool },
    SetObjectTransform { object_id: String, transform: Transform },
    SetObjectProjectiveTransform { object_id: String, transform: Option<[f64; 9]> },
    SetObjectFill { object_id: String, fill: Option<Fill> },
    SetObjectStroke { object_id: String, stroke: Stroke },
    SetTextContent { object_id: String, text: String },
    InsertObject { object: NativeObject, layer_index: usize },
    DeleteObject { object_id: String },
    SetPathNode { object_id: String, node_index: usize, node: PathNode },
    SetPathGeometry { object_id: String, path: NativePath },
    InsertLayer { layer: crate::NativeLayer, artboard_id: String, layer_index: usize },
    DeleteLayer { layer_id: String },
    SetLayerVisibility { layer_id: String, visible: bool },
    SetLayerLocked { layer_id: String, locked: bool },
    SetLayerOpacity { layer_id: String, opacity: f64 },
    SetLayerFillOpacity { layer_id: String, fill_opacity: Option<f64> },
    SetLayerBlendMode { layer_id: String, blend_mode: crate::BlendMode },
    ReorderLayer { layer_id: String, artboard_id: String, target_index: usize },
    RenameLayer { layer_id: String, name: String },
    SetLayerPsdMetadata { layer_id: String, metadata: Option<PsdLayerMetadata> },
    SetLayerPsdUserMask { layer_id: String, mask: Option<crate::PsdMaskMetadata> },
    SetLayerPsdClipping { layer_id: String, clipping: bool, base_layer_id: Option<String> },
    MoveObjectToLayer { object_id: String, target_layer_id: String, target_index: usize },
    AddGuide { guide: NativeGuide },
    MoveGuide { guide_id: String, position: f64 },
    SetGuideLocked { guide_id: String, locked: bool },
    SetGuideVisibility { guide_id: String, visible: bool },
    SetGuideColor { guide_id: String, color: Option<ColorValue> },
    DeleteGuide { guide_id: String },
    ClearGuides,
    SetDocumentUnits { units: String, resolution_dpi: f64 },
    SetDocumentColorManagement { settings: Option<serde_json::Value> },
    SetDocumentSetup { settings: Option<serde_json::Value> },
    SetDocumentPackaging { settings: Option<serde_json::Value> },
    SetDocumentSpotInks { spot_inks: Vec<serde_json::Value> },
    SetDocumentAdjustments { adjustments: std::collections::HashMap<String, Vec<serde_json::Value>> },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditErrorV3(pub String);

impl fmt::Display for EditErrorV3 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}
impl std::error::Error for EditErrorV3 {}

/// A history entry stores a document version token. Native image payloads are
/// shared through Arc, so retaining history does not duplicate their byte buffers.
struct DocumentHistoryEntry {
    document: NativeDocumentV3,
    revision: u64,
}

/// Rust-owned YGS3 editing session. Commands are validated before commit.
/// Revision tokens let undo/redo return exactly to a saved checkpoint.
pub struct EditorSessionV3 {
    document: NativeDocumentV3,
    undo: Vec<DocumentHistoryEntry>,
    redo: Vec<DocumentHistoryEntry>,
    revision: u64,
    next_revision: u64,
    saved_revision: u64,
    selection: Vec<String>,
}

impl EditorSessionV3 {
    pub fn new(document: NativeDocumentV3) -> Result<Self, EditErrorV3> {
        document.validate().map_err(EditErrorV3)?;
        Ok(Self {
            document, undo: Vec::new(), redo: Vec::new(),
            revision: 0, next_revision: 1, saved_revision: 0, selection: Vec::new(),
        })
    }

    pub fn document(&self) -> &NativeDocumentV3 { &self.document }
    pub fn can_undo(&self) -> bool { !self.undo.is_empty() }
    pub fn can_redo(&self) -> bool { !self.redo.is_empty() }
    pub fn revision(&self) -> u64 { self.revision }
    pub fn is_dirty(&self) -> bool { self.revision != self.saved_revision }
    pub fn mark_saved(&mut self) { self.saved_revision = self.revision; }
    pub fn selection(&self) -> &[String] { &self.selection }
    pub fn select_objects(&mut self, object_ids: Vec<String>) -> Result<(), EditErrorV3> {
        let mut unique = std::collections::HashSet::new();
        for id in &object_ids {
            if !unique.insert(id) { return Err(EditErrorV3(format!("选择列表包含重复对象：{id}"))); }
            if !self.document.objects.iter().any(|object| object.id == *id) {
                return Err(EditErrorV3(format!("无法选择不存在的 YGS3 对象：{id}")));
            }
        }
        self.selection = object_ids;
        Ok(())
    }

    /// Replace the loaded document and reset the history/save checkpoint.
    pub fn replace_document(&mut self, document: NativeDocumentV3) -> Result<(), EditErrorV3> {
        document.validate().map_err(EditErrorV3)?;
        self.document = document;
        self.undo.clear();
        self.redo.clear();
        self.revision = 0;
        self.next_revision = 1;
        self.saved_revision = 0;
        self.selection.clear();
        Ok(())
    }

    pub fn apply(&mut self, command: EditCommandV3) -> Result<(), EditErrorV3> {
        let mut next = self.document.clone();
        match command {
            EditCommandV3::RenameObject { object_id, name } => {
                if name.trim().is_empty() { return Err(EditErrorV3("对象名称不能为空".into())); }
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.name = name;
            }
            EditCommandV3::SetObjectVisibility { object_id, visible } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.visible = visible;
            }
            EditCommandV3::SetObjectLocked { object_id, locked } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.locked = locked;
            }
            EditCommandV3::SetObjectTransform { object_id, transform } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.transform = transform;
            }
            EditCommandV3::SetObjectProjectiveTransform { object_id, transform } => {
                if transform.as_ref().is_some_and(|matrix| !matrix.iter().all(|value| value.is_finite())) {
                    return Err(EditErrorV3(format!("对象透视变换包含非有限数值：{object_id}")));
                }
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.projective_transform = transform;
            }
            EditCommandV3::SetObjectFill { object_id, fill } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.fill = fill;
            }
            EditCommandV3::SetObjectStroke { object_id, stroke } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                object.stroke = stroke;
            }
            EditCommandV3::SetTextContent { object_id, text } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                let NativeObjectKind::Text { data } = &mut object.geometry else {
                    return Err(EditErrorV3(format!("对象不是可编辑文字：{object_id}")));
                };
                data.text = text;
            }
            EditCommandV3::InsertObject { object, layer_index } => {
                let object_id = object.id.clone();
                let layer_id = object.layer_id.clone();
                if next.objects.iter().any(|item| item.id == object_id)
                    || next.layers.iter().any(|item| item.id == object_id)
                    || next.artboards.iter().any(|item| item.id == object_id)
                    || next.assets.iter().any(|item| item.id == object_id)
                    || next.id == object_id {
                    return Err(EditErrorV3(format!("对象 ID 已存在：{object_id}")));
                }
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("目标图层不存在：{layer_id}")))?;
                if layer_index > layer.object_ids.len() {
                    return Err(EditErrorV3("对象插入位置越界".into()));
                }
                layer.object_ids.insert(layer_index, object_id);
                next.objects.push(object);
            }
            EditCommandV3::DeleteObject { object_id } => {
                let exists = next.objects.iter().any(|item| item.id == object_id);
                if !exists { return Err(EditErrorV3(format!("对象不存在：{object_id}"))); }
                let referenced = next.objects.iter().any(|item| {
                    item.id != object_id
                        && (item.clip_path.as_ref().is_some_and(|clip| clip.object_id == object_id)
                            || item.mask.as_ref().is_some_and(|mask| mask.object_id == object_id)
                            || matches!(&item.geometry, NativeObjectKind::Group { data } if data.child_ids.iter().any(|id| id == &object_id)))
                });
                if referenced {
                    return Err(EditErrorV3(format!("对象仍被裁剪、蒙版或分组引用，不能删除：{object_id}")));
                }
                let object = next.objects.iter().find(|item| item.id == object_id).unwrap();
                let layer_id = object.layer_id.clone();
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("所属图层不存在：{layer_id}")))?;
                layer.object_ids.retain(|id| id != &object_id);
                next.objects.retain(|item| item.id != object_id);
            }
            EditCommandV3::SetPathNode { object_id, node_index, node } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                let NativeObjectKind::Path { path } = &mut object.geometry else {
                    return Err(EditErrorV3(format!("对象不是可编辑路径：{object_id}")));
                };
                let target = path.nodes.get_mut(node_index)
                    .ok_or_else(|| EditErrorV3(format!("路径节点索引越界：{node_index}")))?;
                *target = node;
            }
            EditCommandV3::SetPathGeometry { object_id, path } => {
                let object = next.objects.iter_mut().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?;
                let NativeObjectKind::Path { path: current } = &mut object.geometry else {
                    return Err(EditErrorV3(format!("对象不是可编辑路径：{object_id}")));
                };
                *current = path;
            }
            EditCommandV3::InsertLayer { layer, artboard_id, layer_index } => {
                if next.layers.iter().any(|item| item.id == layer.id)
                    || next.objects.iter().any(|item| item.id == layer.id)
                    || next.artboards.iter().any(|item| item.id == layer.id)
                    || next.assets.iter().any(|item| item.id == layer.id)
                    || next.id == layer.id {
                    return Err(EditErrorV3(format!("图层 ID 已存在：{}", layer.id)));
                }
                if !layer.object_ids.is_empty() {
                    return Err(EditErrorV3("新建图层必须先为空；对象应通过独立对象命令插入".into()));
                }
                if layer.parent_id.as_ref().is_some_and(|parent| !next.layers.iter().any(|item| item.id == *parent)) {
                    return Err(EditErrorV3("父图层不存在".into()));
                }
                let artboard = next.artboards.iter_mut().find(|item| item.id == artboard_id)
                    .ok_or_else(|| EditErrorV3(format!("画板不存在：{artboard_id}")))?;
                if layer_index > artboard.layer_ids.len() {
                    return Err(EditErrorV3("图层插入位置越界".into()));
                }
                artboard.layer_ids.insert(layer_index, layer.id.clone());
                next.layers.push(layer);
            }
            EditCommandV3::DeleteLayer { layer_id } => {
                let layer = next.layers.iter().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                if !layer.object_ids.is_empty() {
                    return Err(EditErrorV3("请先移动或删除图层中的对象".into()));
                }
                if next.layers.iter().any(|item| item.parent_id.as_deref() == Some(layer_id.as_str())) {
                    return Err(EditErrorV3("请先移动或删除该图层的子图层".into()));
                }
                next.layers.retain(|item| item.id != layer_id);
                next.adjustments.remove(&layer_id);
                for artboard in &mut next.artboards {
                    artboard.layer_ids.retain(|id| id != &layer_id);
                }
            }
            EditCommandV3::SetLayerVisibility { layer_id, visible } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.visible = visible;
            }
            EditCommandV3::SetLayerLocked { layer_id, locked } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.locked = locked;
            }
            EditCommandV3::SetLayerOpacity { layer_id, opacity } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.opacity = opacity;
            }
            EditCommandV3::SetLayerFillOpacity { layer_id, fill_opacity } => {
                if fill_opacity.is_some_and(|value| !value.is_finite() || !(0.0..=1.0).contains(&value)) {
                    return Err(EditErrorV3("图层填充不透明度必须在 0 到 1 之间".into()));
                }
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.fill_opacity = fill_opacity;
            }
            EditCommandV3::SetLayerBlendMode { layer_id, blend_mode } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.blend_mode = blend_mode;
            }
            EditCommandV3::ReorderLayer { layer_id, artboard_id, target_index } => {
                let artboard = next.artboards.iter_mut().find(|item| item.id == artboard_id)
                    .ok_or_else(|| EditErrorV3(format!("画板不存在：{artboard_id}")))?;
                let from_index = artboard.layer_ids.iter().position(|id| id == &layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不属于指定画板：{layer_id}")))?;
                if target_index >= artboard.layer_ids.len() {
                    return Err(EditErrorV3("图层目标位置越界".into()));
                }
                let moved = artboard.layer_ids.remove(from_index);
                artboard.layer_ids.insert(target_index, moved);
            }
            EditCommandV3::RenameLayer { layer_id, name } => {
                if name.trim().is_empty() { return Err(EditErrorV3("图层名称不能为空".into())); }
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.name = name;
            }
            EditCommandV3::SetLayerPsdMetadata { layer_id, metadata } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                layer.psd = metadata;
            }
            EditCommandV3::SetLayerPsdUserMask { layer_id, mask } => {
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                let metadata = layer.psd.get_or_insert_with(PsdLayerMetadata::default);
                metadata.user_mask = mask;
            }
            EditCommandV3::SetLayerPsdClipping { layer_id, clipping, base_layer_id } => {
                if clipping {
                    let base = base_layer_id.as_ref().ok_or_else(|| EditErrorV3("剪贴图层必须指定基底图层".into()))?;
                    if base == &layer_id || !next.layers.iter().any(|item| item.id == *base) {
                        return Err(EditErrorV3("剪贴基底图层不存在或不能引用自身".into()));
                    }
                } else if base_layer_id.is_some() {
                    return Err(EditErrorV3("取消剪贴时不能保留基底图层引用".into()));
                }
                let layer = next.layers.iter_mut().find(|item| item.id == layer_id)
                    .ok_or_else(|| EditErrorV3(format!("图层不存在：{layer_id}")))?;
                let metadata = layer.psd.get_or_insert_with(PsdLayerMetadata::default);
                metadata.clipping = clipping;
                metadata.clipping_base_layer_id = base_layer_id;
            }
            EditCommandV3::MoveObjectToLayer { object_id, target_layer_id, target_index } => {
                let old_layer_id = next.objects.iter().find(|item| item.id == object_id)
                    .ok_or_else(|| EditErrorV3(format!("对象不存在：{object_id}")))?.layer_id.clone();
                if !next.layers.iter().any(|item| item.id == target_layer_id) {
                    return Err(EditErrorV3(format!("目标图层不存在：{target_layer_id}")));
                }
                let old_layer = next.layers.iter_mut().find(|item| item.id == old_layer_id)
                    .ok_or_else(|| EditErrorV3(format!("原图层不存在：{old_layer_id}")))?;
                let old_index = old_layer.object_ids.iter().position(|id| id == &object_id)
                    .ok_or_else(|| EditErrorV3(format!("原图层未索引对象：{object_id}")))?;
                old_layer.object_ids.remove(old_index);
                let target_layer = next.layers.iter_mut().find(|item| item.id == target_layer_id).unwrap();
                if target_index > target_layer.object_ids.len() {
                    return Err(EditErrorV3("目标图层插入位置越界".into()));
                }
                target_layer.object_ids.insert(target_index, object_id.clone());
                let object = next.objects.iter_mut().find(|item| item.id == object_id).unwrap();
                object.layer_id = target_layer_id;
            }
            EditCommandV3::AddGuide { guide } => {
                if next.guides.iter().any(|item| item.id == guide.id) {
                    return Err(EditErrorV3(format!("参考线 ID 已存在：{}", guide.id)));
                }
                next.guides.push(guide);
            }
            EditCommandV3::MoveGuide { guide_id, position } => {
                let guide = next.guides.iter_mut().find(|item| item.id == guide_id)
                    .ok_or_else(|| EditErrorV3(format!("参考线不存在：{guide_id}")))?;
                guide.position = position;
            }
            EditCommandV3::SetGuideLocked { guide_id, locked } => {
                let guide = next.guides.iter_mut().find(|item| item.id == guide_id)
                    .ok_or_else(|| EditErrorV3(format!("参考线不存在：{guide_id}")))?;
                guide.locked = locked;
            }
            EditCommandV3::SetGuideVisibility { guide_id, visible } => {
                let guide = next.guides.iter_mut().find(|item| item.id == guide_id)
                    .ok_or_else(|| EditErrorV3(format!("参考线不存在：{guide_id}")))?;
                guide.visible = visible;
            }
            EditCommandV3::SetGuideColor { guide_id, color } => {
                let guide = next.guides.iter_mut().find(|item| item.id == guide_id)
                    .ok_or_else(|| EditErrorV3(format!("参考线不存在：{guide_id}")))?;
                guide.color = color;
            }
            EditCommandV3::DeleteGuide { guide_id } => {
                let before = next.guides.len();
                next.guides.retain(|item| item.id != guide_id);
                if next.guides.len() == before { return Err(EditErrorV3(format!("参考线不存在：{guide_id}"))); }
            }
            EditCommandV3::ClearGuides => { next.guides.clear(); }
            EditCommandV3::SetDocumentUnits { units, resolution_dpi } => {
                if !matches!(units.as_str(), "px" | "mm" | "cm" | "in" | "pt") || !resolution_dpi.is_finite() || resolution_dpi <= 0.0 {
                    return Err(EditErrorV3("文档单位或分辨率无效".into()));
                }
                next.units = units;
                next.resolution_dpi = resolution_dpi;
            }
            EditCommandV3::SetDocumentColorManagement { settings } => {
                if settings.as_ref().is_some_and(|value| !value.is_object()) {
                    return Err(EditErrorV3("色彩管理配置必须是 JSON 对象或空值".into()));
                }
                next.color_management = settings;
            }
            EditCommandV3::SetDocumentSetup { settings } => {
                if settings.as_ref().is_some_and(|value| !value.is_object()) {
                    return Err(EditErrorV3("文档设置必须是 JSON 对象或空值".into()));
                }
                next.document_setup = settings;
            }
            EditCommandV3::SetDocumentPackaging { settings } => {
                if settings.as_ref().is_some_and(|value| !value.is_object()) {
                    return Err(EditErrorV3("包装设置必须是 JSON 对象或空值".into()));
                }
                next.packaging = settings;
            }
            EditCommandV3::SetDocumentSpotInks { spot_inks } => {
                let mut ids = std::collections::HashSet::new();
                for ink in &spot_inks {
                    let Some(object) = ink.as_object() else {
                        return Err(EditErrorV3("专色条目必须是 JSON 对象".into()));
                    };
                    let id = object.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
                    let name = object.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
                    let kind = object.get("kind").and_then(serde_json::Value::as_str).unwrap_or("");
                    if id.trim().is_empty() || name.trim().is_empty() || !ids.insert(id.to_owned())
                        || !matches!(kind, "spot" | "process") || !object.get("color").is_some_and(serde_json::Value::is_object) {
                        return Err(EditErrorV3(format!("专色条目无效或 ID 重复：{id}")));
                    }
                }
                next.spot_inks = spot_inks;
            }
            EditCommandV3::SetDocumentAdjustments { adjustments } => {
                for (owner, entries) in &adjustments {
                    if owner.trim().is_empty() || entries.iter().any(|entry| !entry.is_object()) {
                        return Err(EditErrorV3("调整层配置必须使用非空所有者 ID 和 JSON 对象条目".into()));
                    }
                }
                next.adjustments = adjustments;
            }
        }

        next.validate().map_err(EditErrorV3)?;
        self.undo.push(DocumentHistoryEntry { document: std::mem::replace(&mut self.document, next), revision: self.revision });
        self.revision = self.next_revision;
        self.next_revision = self.next_revision.checked_add(1).ok_or_else(|| EditErrorV3("文档版本号溢出".into()))?;
        self.redo.clear();
        self.selection.retain(|id| self.document.objects.iter().any(|object| object.id == *id));
        Ok(())
    }

    /// Apply a group of native commands as one atomic, undoable history entry.
    /// Commands are first evaluated on an isolated working session; any failure
    /// leaves the live document, revision, and history untouched.
    pub fn apply_batch(&mut self, commands: Vec<EditCommandV3>) -> Result<(), EditErrorV3> {
        if commands.is_empty() {
            return Err(EditErrorV3("YGS3 命令批次不能为空".into()));
        }
        if commands.len() > 10_000 {
            return Err(EditErrorV3("单个 YGS3 命令批次超过 10000 条限制".into()));
        }
        let mut working = EditorSessionV3::new(self.document.clone())?;
        for command in commands {
            working.apply(command)?;
        }
        let next = working.document;
        next.validate().map_err(EditErrorV3)?;
        let previous = std::mem::replace(&mut self.document, next);
        self.undo.push(DocumentHistoryEntry { document: previous, revision: self.revision });
        self.revision = self.next_revision;
        self.next_revision = self.next_revision.checked_add(1)
            .ok_or_else(|| EditErrorV3("文档版本号溢出".into()))?;
        self.redo.clear();
        self.selection.retain(|id| self.document.objects.iter().any(|object| object.id == *id));
        Ok(())
    }

    pub fn undo(&mut self) -> Result<bool, EditErrorV3> {
        if let Some(previous) = self.undo.pop() {
            self.redo.push(DocumentHistoryEntry { document: std::mem::replace(&mut self.document, previous.document), revision: self.revision });
            self.revision = previous.revision;
            Ok(true)
        } else { Ok(false) }
    }

    pub fn redo(&mut self) -> Result<bool, EditErrorV3> {
        if let Some(next) = self.redo.pop() {
            self.undo.push(DocumentHistoryEntry { document: std::mem::replace(&mut self.document, next.document), revision: self.revision });
            self.revision = next.revision;
            Ok(true)
        } else { Ok(false) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        BlendMode, FillRule, NativeArtboard, NativeLayer, NativeObject, NativePath,
        NodeKind, PathSegment, Point, Stroke, TextData,
    };

    fn sample() -> NativeDocumentV3 {
        let object = NativeObject {
            id: "shape".into(), name: "Shape".into(), layer_id: "layer-a".into(),
            transform: Transform::default(), projective_transform: None,
            geometry: NativeObjectKind::Path { path: NativePath {
                nodes: vec![PathNode { anchor: Point { x: 0.0, y: 0.0 }, in_handle: None, out_handle: None, kind: NodeKind::Corner }],
                segments: vec![PathSegment::Move { to: 0 }], closed: false, fill_rule: FillRule::Nonzero,
            }},
            fill: None, stroke: Stroke::default(), clip_path: None, mask: None,
            blend_mode: BlendMode::Normal, visible: true, locked: false,
        };
        NativeDocumentV3 {
            magic: "YGS3".into(), schema_version: 3, id: "doc".into(), name: "Test".into(), color_space: "srgb".into(), units: "px".into(), resolution_dpi: 300.0,
            artboards: vec![NativeArtboard { id: "board".into(), name: "Board".into(), x: 0.0, y: 0.0, width: 100.0, height: 100.0, layer_ids: vec!["layer-a".into(), "layer-b".into()], background: None }],
            layers: vec![
                NativeLayer { id: "layer-a".into(), name: "A".into(), parent_id: None, object_ids: vec!["shape".into()], visible: true, locked: false, opacity: 1.0, blend_mode: BlendMode::Normal, kind: crate::NativeLayerKind::Vector, fill_opacity: None, psd: None },
                NativeLayer { id: "layer-b".into(), name: "B".into(), parent_id: None, object_ids: vec![], visible: true, locked: false, opacity: 1.0, blend_mode: BlendMode::Normal, kind: crate::NativeLayerKind::Vector, fill_opacity: None, psd: None },
            ],
            objects: vec![object], assets: vec![], guides: vec![], color_management: None, document_setup: None, packaging: None, spot_inks: vec![], adjustments: std::collections::HashMap::new(), source_files: vec![], source_payloads: Default::default(),
        }
    }


    #[test]
    fn command_batch_is_atomic_and_undoes_as_one_history_entry() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply_batch(vec![
            EditCommandV3::RenameObject { object_id: "shape".into(), name: "Batch renamed".into() },
            EditCommandV3::SetLayerOpacity { layer_id: "layer-a".into(), opacity: 0.5 },
        ]).unwrap();
        assert_eq!(session.document().objects[0].name, "Batch renamed");
        assert_eq!(session.document().layers[0].opacity, 0.5);
        assert_eq!(session.revision(), 1, "one batch must create exactly one revision");
        assert!(session.can_undo());
        session.undo().unwrap();
        assert_eq!(session.document().objects[0].name, "Shape");
        assert_eq!(session.document().layers[0].opacity, 1.0);
        assert!(session.can_redo());
    }

    #[test]
    fn failed_command_batch_leaves_document_and_history_unchanged() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let before = session.document().clone();
        let result = session.apply_batch(vec![
            EditCommandV3::RenameObject { object_id: "shape".into(), name: "Must roll back".into() },
            EditCommandV3::RenameObject { object_id: "missing".into(), name: "Invalid".into() },
        ]);
        assert!(result.is_err());
        assert_eq!(session.document(), &before);
        assert_eq!(session.revision(), 0);
        assert!(!session.can_undo());
    }

    #[test]
    fn layer_creation_and_deletion_are_native_undoable_commands() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let layer = crate::NativeLayer {
            id: "layer-c".into(), name: "C".into(), parent_id: None, object_ids: vec![],
            visible: true, locked: false, opacity: 1.0, blend_mode: BlendMode::Normal,
            kind: crate::NativeLayerKind::Vector, fill_opacity: None, psd: None,
        };
        session.apply(EditCommandV3::InsertLayer { layer, artboard_id: "board".into(), layer_index: 1 }).unwrap();
        assert_eq!(session.document().artboards[0].layer_ids, vec!["layer-a", "layer-c", "layer-b"]);
        session.apply(EditCommandV3::DeleteLayer { layer_id: "layer-c".into() }).unwrap();
        assert_eq!(session.document().artboards[0].layer_ids, vec!["layer-a", "layer-b"]);
        session.undo().unwrap();
        assert!(session.document().layers.iter().any(|item| item.id == "layer-c"));
        session.undo().unwrap();
        assert!(!session.document().layers.iter().any(|item| item.id == "layer-c"));
        session.redo().unwrap();
        session.redo().unwrap();
        assert!(!session.document().layers.iter().any(|item| item.id == "layer-c"));
    }

    #[test]
    fn layer_state_and_order_commands_are_undoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply_batch(vec![
            EditCommandV3::SetLayerLocked { layer_id: "layer-a".into(), locked: true },
            EditCommandV3::SetLayerOpacity { layer_id: "layer-a".into(), opacity: 0.6 },
            EditCommandV3::SetLayerFillOpacity { layer_id: "layer-a".into(), fill_opacity: Some(0.4) },
            EditCommandV3::SetLayerBlendMode { layer_id: "layer-a".into(), blend_mode: BlendMode::Multiply },
            EditCommandV3::ReorderLayer { layer_id: "layer-b".into(), artboard_id: "board".into(), target_index: 0 },
        ]).unwrap();
        let layer = session.document().layers.iter().find(|item| item.id == "layer-a").unwrap();
        assert!(layer.locked);
        assert_eq!(layer.opacity, 0.6);
        assert_eq!(layer.fill_opacity, Some(0.4));
        assert_eq!(layer.blend_mode, BlendMode::Multiply);
        assert_eq!(session.document().artboards[0].layer_ids, vec!["layer-b", "layer-a"]);
        session.undo().unwrap();
        let restored = session.document().layers.iter().find(|item| item.id == "layer-a").unwrap();
        assert!(!restored.locked);
        assert_eq!(restored.opacity, 1.0);
        assert_eq!(restored.fill_opacity, None);
        assert_eq!(restored.blend_mode, BlendMode::Normal);
        assert_eq!(session.document().artboards[0].layer_ids, vec!["layer-a", "layer-b"]);
    }

    #[test]
    fn invalid_layer_fill_opacity_does_not_commit() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let before = session.document().clone();
        assert!(session.apply(EditCommandV3::SetLayerFillOpacity {
            layer_id: "layer-a".into(), fill_opacity: Some(1.5),
        }).is_err());
        assert_eq!(session.document(), &before);
        assert!(!session.can_undo());
    }

    #[test]
    fn projective_transforms_are_native_undoable_and_redoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let matrix = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.001, 0.002, 1.0];
        session.apply(EditCommandV3::SetObjectProjectiveTransform {
            object_id: "shape".into(), transform: Some(matrix),
        }).unwrap();
        assert_eq!(session.document().objects[0].projective_transform, Some(matrix));
        session.undo().unwrap();
        assert_eq!(session.document().objects[0].projective_transform, None);
        session.redo().unwrap();
        assert_eq!(session.document().objects[0].projective_transform, Some(matrix));
    }

    #[test]
    fn non_finite_projective_transforms_are_rejected_without_mutation() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let before = session.document().clone();
        assert!(session.apply(EditCommandV3::SetObjectProjectiveTransform {
            object_id: "shape".into(), transform: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, f64::NAN, 0.0, 1.0]),
        }).is_err());
        assert_eq!(session.document(), &before);
        assert!(!session.can_undo());
    }

    #[test]
    fn object_selection_is_validated_and_removed_objects_are_pruned() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.select_objects(vec!["shape".into()]).unwrap();
        assert_eq!(session.selection(), &["shape"]);
        assert!(session.select_objects(vec!["missing".into()]).is_err());
        assert!(session.select_objects(vec!["shape".into(), "shape".into()]).is_err());
        session.apply(EditCommandV3::DeleteObject { object_id: "shape".into() }).unwrap();
        assert!(session.selection().is_empty());
        assert!(session.undo().unwrap());
        assert!(session.selection().is_empty(), "undo must not silently reselect a restored object");
    }

    #[test]
    fn save_checkpoint_tracks_undo_and_redo_state() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        assert!(!session.is_dirty());
        session.apply(EditCommandV3::RenameObject { object_id: "shape".into(), name: "Saved".into() }).unwrap();
        assert!(session.is_dirty());
        session.mark_saved();
        assert!(!session.is_dirty());
        session.apply(EditCommandV3::RenameObject { object_id: "shape".into(), name: "Later".into() }).unwrap();
        assert!(session.is_dirty());
        assert!(session.undo().unwrap());
        assert!(!session.is_dirty(), "undo to the saved revision must clear dirty state");
        assert!(session.redo().unwrap());
        assert!(session.is_dirty());
        assert!(session.undo().unwrap());
        assert!(!session.is_dirty());
    }

    #[test]
    fn document_history_shares_large_asset_buffers() {
        use std::sync::Arc;
        let mut document = sample();
        document.assets.push(crate::NativeAsset {
            id: "shared-image".into(),
            mime_type: "image/png".into(),
            kind: crate::NativeAssetKind::Image,
            data: Arc::new(vec![7; 1024]),
            external_uri: None,
            content_hash: None,
        });
        let original_bytes = Arc::clone(&document.assets[0].data);
        let mut session = EditorSessionV3::new(document).unwrap();
        session.apply(EditCommandV3::RenameObject { object_id: "shape".into(), name: "Updated".into() }).unwrap();
        assert!(Arc::ptr_eq(&original_bytes, &session.document().assets[0].data));
        assert!(session.undo().unwrap());
        assert!(Arc::ptr_eq(&original_bytes, &session.document().assets[0].data));
    }

    #[test]
    fn object_edits_are_validated_and_undoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply(EditCommandV3::RenameObject { object_id: "shape".into(), name: "Renamed".into() }).unwrap();
        assert_eq!(session.document().objects[0].name, "Renamed");
        assert!(session.undo().unwrap());
        assert_eq!(session.document().objects[0].name, "Shape");
        assert!(session.redo().unwrap());
        assert_eq!(session.document().objects[0].name, "Renamed");
    }

    #[test]
    fn path_node_edits_retain_native_path_geometry() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let node = PathNode { anchor: Point { x: 12.0, y: 34.0 }, in_handle: None, out_handle: None, kind: NodeKind::Corner };
        session.apply(EditCommandV3::SetPathNode { object_id: "shape".into(), node_index: 0, node }).unwrap();
        let NativeObjectKind::Path { path } = &session.document().objects[0].geometry else { panic!("expected path") };
        assert_eq!(path.nodes[0].anchor, Point { x: 12.0, y: 34.0 });
    }

    #[test]
    fn psd_user_mask_is_structured_and_undoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let mask = crate::PsdMaskMetadata {
            bounds: Some(crate::PsdLayerBounds { left: 1.0, top: 2.0, right: 90.0, bottom: 91.0 }),
            default_color: 255, disabled: false, inverted: true, relative: false,
            density: Some(0.75), feather: Some(2.5), channel_asset_id: None,
        };
        session.apply(EditCommandV3::SetLayerPsdUserMask { layer_id: "layer-a".into(), mask: Some(mask.clone()) }).unwrap();
        assert_eq!(session.document().layers[0].psd.as_ref().unwrap().user_mask, Some(mask));
        assert!(session.undo().unwrap());
        assert!(session.document().layers[0].psd.is_none());
        assert!(session.redo().unwrap());
        assert!(session.document().layers[0].psd.as_ref().unwrap().user_mask.is_some());
    }

    #[test]
    fn psd_clipping_relationship_is_validated_and_undoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply(EditCommandV3::SetLayerPsdClipping {
            layer_id: "layer-a".into(), clipping: true, base_layer_id: Some("layer-b".into()),
        }).unwrap();
        let metadata = session.document().layers[0].psd.as_ref().unwrap();
        assert!(metadata.clipping);
        assert_eq!(metadata.clipping_base_layer_id.as_deref(), Some("layer-b"));
        assert!(session.undo().unwrap());
        assert!(session.document().layers[0].psd.is_none());
        assert!(session.apply(EditCommandV3::SetLayerPsdClipping {
            layer_id: "layer-a".into(), clipping: true, base_layer_id: Some("missing".into()),
        }).is_err());
    }

    #[test]
    fn moving_object_updates_both_layer_indexes_atomically() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply(EditCommandV3::MoveObjectToLayer { object_id: "shape".into(), target_layer_id: "layer-b".into(), target_index: 0 }).unwrap();
        assert!(session.document().layers[0].object_ids.is_empty());
        assert_eq!(session.document().layers[1].object_ids, vec!["shape"]);
        assert_eq!(session.document().objects[0].layer_id, "layer-b");
        assert!(session.undo().unwrap());
        assert_eq!(session.document().objects[0].layer_id, "layer-a");
    }

    #[test]
    fn invalid_commands_do_not_mutate_document_or_history() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let before = session.document().clone();
        assert!(session.apply(EditCommandV3::SetLayerOpacity { layer_id: "layer-a".into(), opacity: f64::NAN }).is_err());
        assert_eq!(session.document(), &before);
        assert!(!session.can_undo());
    }

    #[test]
    fn moving_object_to_same_layer_reorders_without_losing_index() {
        let mut document = sample();
        let mut second = document.objects[0].clone();
        second.id = "shape-2".into();
        second.name = "Shape 2".into();
        document.layers[0].object_ids.push("shape-2".into());
        document.objects.push(second);
        let mut session = EditorSessionV3::new(document).unwrap();
        session.apply(EditCommandV3::MoveObjectToLayer { object_id: "shape".into(), target_layer_id: "layer-a".into(), target_index: 1 }).unwrap();
        assert_eq!(session.document().layers[0].object_ids, vec!["shape-2", "shape"]);
        assert!(session.undo().unwrap());
        assert_eq!(session.document().layers[0].object_ids, vec!["shape", "shape-2"]);
    }

    #[test]
    fn edit_commands_round_trip_through_tauri_json_shape() {
        let command = EditCommandV3::SetObjectVisibility { object_id: "shape".into(), visible: false };
        let json = serde_json::to_string(&command).unwrap();
        let decoded: EditCommandV3 = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, command);
    }

    #[test]
    fn guide_commands_are_validated_undoable_and_redoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let guide = NativeGuide { id: "guide-a".into(), axis: "x".into(), position: 25.0, locked: false, visible: true, color: None, artboard_id: Some("board".into()), scope: "artboard".into() };
        session.apply(EditCommandV3::AddGuide { guide }).unwrap();
        session.apply(EditCommandV3::MoveGuide { guide_id: "guide-a".into(), position: 40.0 }).unwrap();
        session.apply(EditCommandV3::SetGuideLocked { guide_id: "guide-a".into(), locked: true }).unwrap();
        assert_eq!(session.document().guides[0].position, 40.0);
        assert!(session.document().guides[0].locked);
        assert!(session.undo().unwrap());
        assert!(!session.document().guides[0].locked);
        assert!(session.redo().unwrap());
        assert!(session.document().guides[0].locked);
        session.apply(EditCommandV3::DeleteGuide { guide_id: "guide-a".into() }).unwrap();
        assert!(session.document().guides.is_empty());
    }

    #[test]
    fn document_units_and_resolution_are_editable_and_undoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        session.apply(EditCommandV3::SetDocumentUnits { units: "mm".into(), resolution_dpi: 240.0 }).unwrap();
        assert_eq!(session.document().units, "mm");
        assert_eq!(session.document().resolution_dpi, 240.0);
        assert!(session.undo().unwrap());
        assert_eq!(session.document().units, "px");
        assert_eq!(session.document().resolution_dpi, 300.0);
    }

    #[test]
    fn native_document_metadata_commands_are_atomic_undoable_and_redoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let color = serde_json::json!({
            "workingRgbProfile": "sRGB IEC61966-2.1",
            "outputCmykProfile": null,
            "renderingIntent": "relative-colorimetric",
            "blackPointCompensation": true,
            "totalInkLimit": 300
        });
        let setup = serde_json::json!({"bitDepth": 16, "orientation": "landscape"});
        let packaging = serde_json::json!({"bagType": "stand-up", "widthCm": 20.0});
        let spot = serde_json::json!([{"id":"spot-red","name":"Brand Red","kind":"spot","color":{"space":"rgb","r":220,"g":20,"b":40,"a":1.0}}]);
        let adjustments = std::collections::HashMap::from([
            ("layer-a".to_string(), vec![serde_json::json!({"id":"adjust-1","kind":"curves","enabled":true})])
        ]);

        session.apply(EditCommandV3::SetDocumentColorManagement { settings: Some(color.clone()) }).unwrap();
        session.apply(EditCommandV3::SetDocumentSetup { settings: Some(setup.clone()) }).unwrap();
        session.apply(EditCommandV3::SetDocumentPackaging { settings: Some(packaging.clone()) }).unwrap();
        session.apply(EditCommandV3::SetDocumentSpotInks { spot_inks: spot.as_array().unwrap().clone() }).unwrap();
        session.apply(EditCommandV3::SetDocumentAdjustments { adjustments: adjustments.clone() }).unwrap();

        assert_eq!(session.document().color_management, Some(color.clone()));
        assert_eq!(session.document().document_setup, Some(setup.clone()));
        assert_eq!(session.document().packaging, Some(packaging.clone()));
        assert_eq!(session.document().spot_inks, spot.as_array().unwrap().clone());
        assert_eq!(session.document().adjustments, adjustments);

        for _ in 0..5 { assert!(session.undo().unwrap()); }
        assert!(session.document().color_management.is_none());
        assert!(session.document().document_setup.is_none());
        assert!(session.document().packaging.is_none());
        assert!(session.document().spot_inks.is_empty());
        assert!(session.document().adjustments.is_empty());

        for _ in 0..5 { assert!(session.redo().unwrap()); }
        assert_eq!(session.document().color_management, Some(color));
        assert_eq!(session.document().document_setup, Some(setup));
        assert_eq!(session.document().packaging, Some(packaging));
        assert_eq!(session.document().spot_inks, spot.as_array().unwrap().clone());
        assert_eq!(session.document().adjustments, adjustments);
    }

    #[test]
    fn invalid_document_metadata_commands_do_not_change_document_or_history() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let before = session.document().clone();
        assert!(session.apply(EditCommandV3::SetDocumentColorManagement {
            settings: Some(serde_json::json!(["not", "an", "object"]))
        }).is_err());
        assert!(session.apply(EditCommandV3::SetDocumentSpotInks {
            spot_inks: vec![serde_json::json!({"id":"same","name":"One","kind":"spot","color":{}}),
                            serde_json::json!({"id":"same","name":"Two","kind":"spot","color":{}})]
        }).is_err());
        assert_eq!(session.document(), &before);
        assert!(!session.can_undo());
    }

    #[test]
    fn text_objects_can_be_inserted_edited_deleted_and_undone() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let text = NativeObject {
            id: "label".into(), name: "Label".into(), layer_id: "layer-a".into(),
            transform: Transform::default(), projective_transform: None,
            geometry: NativeObjectKind::Text { data: TextData {
                text: "before".into(), font_family: "Arial".into(), font_size: 18.0, x: 0.0, y: 0.0,
                font_weight: "normal".into(), font_style: "normal".into(),
                letter_spacing: 0.0, line_height: 0.0, text_path_id: None, outlined: false,
            }},
            fill: None, stroke: Stroke::default(), clip_path: None, mask: None,
            blend_mode: BlendMode::Normal, visible: true, locked: false,
        };
        session.apply(EditCommandV3::InsertObject { object: text, layer_index: 1 }).unwrap();
        session.apply(EditCommandV3::SetTextContent { object_id: "label".into(), text: "edited".into() }).unwrap();
        session.apply(EditCommandV3::DeleteObject { object_id: "label".into() }).unwrap();
        assert!(session.document().objects.iter().all(|item| item.id != "label"));
        assert!(session.undo().unwrap());
        let label = session.document().objects.iter().find(|item| item.id == "label").unwrap();
        let NativeObjectKind::Text { data } = &label.geometry else { panic!("expected text object") };
        assert_eq!(data.text, "edited");
        assert!(session.undo().unwrap());
        let label = session.document().objects.iter().find(|item| item.id == "label").unwrap();
        let NativeObjectKind::Text { data } = &label.geometry else { panic!("expected text object") };
        assert_eq!(data.text, "before");
    }

    #[test]
    fn cannot_delete_an_object_referenced_by_a_clip_path() {
        let mut document = sample();
        let mut clipper = document.objects[0].clone();
        clipper.id = "clipper".into();
        clipper.name = "Clipper".into();
        clipper.clip_path = Some(crate::ClipPath { object_id: "shape".into(), inverted: false });
        document.layers[0].object_ids.push("clipper".into());
        document.objects.push(clipper);
        let mut session = EditorSessionV3::new(document).unwrap();
        let before = session.document().clone();
        assert!(session.apply(EditCommandV3::DeleteObject { object_id: "shape".into() }).is_err());
        assert_eq!(session.document(), &before);
    }
    #[test]
    fn psd_layer_metadata_edits_are_undoable_and_redoable() {
        let mut session = EditorSessionV3::new(sample()).unwrap();
        let metadata = crate::PsdLayerMetadata {
            source_layer_id: Some(7), section_type: Some("pixel".into()), blend_key: Some("mul ".into()),
            clipping: true, transparency_protected: false, position_protected: true, composite_protected: false,
            vector_mask_data: Some(crate::PsdVectorMaskMetadata {
                paths: vec![crate::NativePath {
                    nodes: vec![crate::PathNode { anchor: crate::Point { x: 2.0, y: 3.0 }, in_handle: None, out_handle: None, kind: crate::NodeKind::Corner }],
                    segments: vec![crate::PathSegment::Move { to: 0 }], closed: true, fill_rule: crate::FillRule::Nonzero,
                }],
                disabled: false, inverted: false, linked: true, density: Some(1.0), feather: Some(0.0),
            }),
            effects_data: Some(crate::PsdLayerEffects {
                enabled: true,
                effects: vec![crate::PsdLayerEffect {
                    id: "shadow".into(), kind: crate::PsdLayerEffectKind::DropShadow, enabled: true,
                    blend_key: Some("mul ".into()), opacity: 0.8, color: None,
                    angle_degrees: Some(-45.0), distance: Some(4.0), size: Some(8.0), spread: Some(0.0), noise: Some(0.0),
                }],
            }),
            adjustment_data: Some(crate::PsdAdjustmentData {
                kind: crate::PsdAdjustmentKind::Curves, enabled: true,
                values: std::collections::HashMap::new(), curves: std::collections::HashMap::new(), mask_asset_id: None,
            }),
            ..crate::PsdLayerMetadata::default()
        };
        session.apply(EditCommandV3::SetLayerPsdMetadata { layer_id: "layer-a".into(), metadata: Some(metadata.clone()) }).unwrap();
        assert_eq!(session.document().layers[0].psd, Some(metadata.clone()));
        assert!(session.undo().unwrap());
        assert!(session.document().layers[0].psd.is_none());
        assert!(session.redo().unwrap());
        assert_eq!(session.document().layers[0].psd, Some(metadata));
    }


}
