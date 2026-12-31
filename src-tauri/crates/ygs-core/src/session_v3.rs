use crate::{EditCommandV3, EditErrorV3, EditorSessionV3, NativeDocumentV3};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;

/// Serializable view of one long-lived native editor session.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSessionSnapshotV3 {
    pub session_id: String,
    pub document: NativeDocumentV3,
    pub can_undo: bool,
    pub can_redo: bool,
    pub revision: u64,
    pub is_dirty: bool,
    pub selection: Vec<String>,
}

/// Process-wide registry. Each document tab receives a unique session ID;
/// the mutex serializes edits to the same registry and prevents races between
/// concurrent Tauri invoke calls.
#[derive(Default)]
pub struct NativeSessionRegistryV3 {
    sessions: Mutex<HashMap<String, EditorSessionV3>>,
}

impl NativeSessionRegistryV3 {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, EditorSessionV3>>, EditErrorV3> {
        self.sessions.lock().map_err(|_| EditErrorV3("YGS3 会话锁已损坏".into()))
    }

    fn validate_id(session_id: &str) -> Result<(), EditErrorV3> {
        if session_id.trim().is_empty() {
            return Err(EditErrorV3("YGS3 会话 ID 不能为空".into()));
        }
        Ok(())
    }

    fn snapshot_of(session_id: &str, session: &EditorSessionV3) -> NativeSessionSnapshotV3 {
        NativeSessionSnapshotV3 {
            session_id: session_id.to_owned(),
            document: session.document().clone(),
            can_undo: session.can_undo(),
            can_redo: session.can_redo(),
            revision: session.revision(),
            is_dirty: session.is_dirty(),
            selection: session.selection().to_vec(),
        }
    }

    pub fn create(&self, session_id: String, document: NativeDocumentV3) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        Self::validate_id(&session_id)?;
        let session = EditorSessionV3::new(document)?;
        let mut sessions = self.lock()?;
        if sessions.contains_key(&session_id) {
            return Err(EditErrorV3(format!("YGS3 会话已存在：{session_id}")));
        }
        let snapshot = Self::snapshot_of(&session_id, &session);
        sessions.insert(session_id, session);
        Ok(snapshot)
    }

    pub fn apply(&self, session_id: &str, command: EditCommandV3) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.apply(command)?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn apply_batch(&self, session_id: &str, commands: Vec<EditCommandV3>) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.apply_batch(commands)?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn select_objects(&self, session_id: &str, object_ids: Vec<String>) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.select_objects(object_ids)?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn undo(&self, session_id: &str) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.undo()?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn redo(&self, session_id: &str) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.redo()?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn mark_saved(&self, session_id: &str) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.mark_saved();
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn snapshot(&self, session_id: &str) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let sessions = self.lock()?;
        let session = sessions.get(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn replace(&self, session_id: &str, document: NativeDocumentV3) -> Result<NativeSessionSnapshotV3, EditErrorV3> {
        let mut sessions = self.lock()?;
        let session = sessions.get_mut(session_id)
            .ok_or_else(|| EditErrorV3(format!("YGS3 会话不存在：{session_id}")))?;
        session.replace_document(document)?;
        Ok(Self::snapshot_of(session_id, session))
    }

    pub fn close(&self, session_id: &str) -> Result<bool, EditErrorV3> {
        let mut sessions = self.lock()?;
        Ok(sessions.remove(session_id).is_some())
    }

    pub fn session_count(&self) -> Result<usize, EditErrorV3> {
        Ok(self.lock()?.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{BlendMode, FillRule, NativeArtboard, NativeLayer, NativeLayerKind, NativeObject, NativeObjectKind, NativePath, NodeKind, PathNode, PathSegment, Point, Transform};
    use std::collections::HashMap;

    fn document(id: &str, name: &str) -> NativeDocumentV3 {
        NativeDocumentV3 {
            magic: "YGS3".into(),
            schema_version: 3,
            id: id.into(),
            name: name.into(),
            color_space: "srgb".into(),
            units: "px".into(),
            resolution_dpi: 300.0,
            artboards: vec![NativeArtboard {
                id: format!("{id}-board"),
                name: "Artboard".into(),
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
                layer_ids: vec![format!("{id}-layer")],
                background: None,
            }],
            layers: vec![NativeLayer {
                id: format!("{id}-layer"),
                name: "Layer".into(),
                parent_id: None,
                object_ids: vec![],
                visible: true,
                locked: false,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                kind: NativeLayerKind::Vector,
                fill_opacity: None,
                psd: None,
            }],
            objects: vec![],
            assets: vec![],
            guides: vec![],
            color_management: None, document_setup: None, packaging: None, spot_inks: vec![], adjustments: HashMap::new(), source_files: vec![], source_payloads: HashMap::new(),
        }
    }

    #[test]
    fn sessions_are_isolated_and_keep_independent_undo_redo() {
        let registry = NativeSessionRegistryV3::default();
        registry.create("tab-a".into(), document("doc-a", "Document A")).unwrap();
        registry.create("tab-b".into(), document("doc-b", "Document B")).unwrap();

        let changed = registry.apply("tab-a", EditCommandV3::RenameLayer {
            layer_id: "doc-a-layer".into(),
            name: "Changed A".into(),
        }).unwrap();
        assert!(changed.can_undo);
        assert_eq!(changed.document.layers[0].name, "Changed A");
        assert_eq!(registry.snapshot("tab-b").unwrap().document.layers[0].name, "Layer");

        let undone = registry.undo("tab-a").unwrap();
        assert_eq!(undone.document.layers[0].name, "Layer");
        assert!(undone.can_redo);
        let redone = registry.redo("tab-a").unwrap();
        assert_eq!(redone.document.layers[0].name, "Changed A");
        assert!(!redone.can_redo);
        assert_eq!(registry.session_count().unwrap(), 2);
    }

    #[test]
    fn replace_resets_history_and_close_does_not_close_other_tabs() {
        let registry = NativeSessionRegistryV3::default();
        registry.create("tab-a".into(), document("doc-a", "Document A")).unwrap();
        registry.create("tab-b".into(), document("doc-b", "Document B")).unwrap();
        registry.apply("tab-a", EditCommandV3::RenameLayer {
            layer_id: "doc-a-layer".into(),
            name: "Changed".into(),
        }).unwrap();

        let reopened = registry.replace("tab-a", document("doc-a-reopened", "Reopened")).unwrap();
        assert_eq!(reopened.document.name, "Reopened");
        assert!(!reopened.can_undo);
        assert!(!reopened.can_redo);
        assert!(registry.close("tab-a").unwrap());
        assert_eq!(registry.snapshot("tab-b").unwrap().document.name, "Document B");
        assert_eq!(registry.session_count().unwrap(), 1);
    }

    #[test]
    fn duplicate_or_unknown_session_ids_are_rejected() {
        let registry = NativeSessionRegistryV3::default();
        registry.create("tab-a".into(), document("doc-a", "Document A")).unwrap();
        assert!(registry.create("tab-a".into(), document("doc-b", "Document B")).is_err());
        assert!(registry.snapshot("missing").is_err());
        assert!(registry.create("  ".into(), document("doc-c", "Document C")).is_err());
    }

    #[test]
    fn path_geometry_topology_edits_are_native_atomic_and_undoable() {
        let registry = NativeSessionRegistryV3::default();
        let mut doc = document("path-doc", "Path document");
        doc.layers[0].object_ids.push("path-1".into());
        doc.objects.push(NativeObject {
            id: "path-1".into(),
            name: "Path".into(),
            layer_id: "path-doc-layer".into(),
            transform: Transform::default(),
            projective_transform: None,
            geometry: NativeObjectKind::Path {
                path: NativePath {
                    nodes: vec![PathNode {
                        anchor: Point { x: 0.0, y: 0.0 },
                        in_handle: None,
                        out_handle: None,
                        kind: NodeKind::Corner,
                    }],
                    segments: vec![PathSegment::Move { to: 0 }],
                    closed: false,
                    fill_rule: FillRule::Nonzero,
                },
            },
            fill: None,
            stroke: Default::default(),
            clip_path: None,
            mask: None,
            blend_mode: BlendMode::Normal,
            visible: true,
            locked: false,
        });
        registry.create("path-tab".into(), doc).unwrap();

        let updated_path = NativePath {
            nodes: vec![
                PathNode {
                    anchor: Point { x: 0.0, y: 0.0 },
                    in_handle: None,
                    out_handle: None,
                    kind: NodeKind::Corner,
                },
                PathNode {
                    anchor: Point { x: 20.0, y: 10.0 },
                    in_handle: None,
                    out_handle: None,
                    kind: NodeKind::Corner,
                },
            ],
            segments: vec![PathSegment::Move { to: 0 }, PathSegment::Line { to: 1 }],
            closed: false,
            fill_rule: FillRule::Nonzero,
        };
        let changed = registry.apply("path-tab", EditCommandV3::SetPathGeometry {
            object_id: "path-1".into(),
            path: updated_path,
        }).unwrap();
        assert!(changed.is_dirty);
        let NativeObjectKind::Path { path } = &changed.document.objects[0].geometry else {
            panic!("expected native path geometry");
        };
        assert_eq!(path.nodes.len(), 2);

        let undone = registry.undo("path-tab").unwrap();
        let NativeObjectKind::Path { path } = &undone.document.objects[0].geometry else {
            panic!("expected native path geometry after undo");
        };
        assert_eq!(path.nodes.len(), 1);

        let redone = registry.redo("path-tab").unwrap();
        let NativeObjectKind::Path { path } = &redone.document.objects[0].geometry else {
            panic!("expected native path geometry after redo");
        };
        assert_eq!(path.nodes.len(), 2);
    }
}
