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
