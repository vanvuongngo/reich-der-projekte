//! Tauri-Befehle zum Client-Zertifikat und zu `sync_fetch` (Logik in `sync_fetch.rs`). Das
//! Zertifikat liegt als JSON im sicheren Speicher (`secret.rs`).

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;

use crate::sync_fetch::{
  ACCOUNT, BAD_FILE, CertInfo, NO_CERT, Ready, Reply, Stored, SyncState, build_client,
  default_roots, err, origin_of, parse_p12, send,
};

async fn load(state: &SyncState) -> Result<Option<Ready>, String> {
  if let Some(ready) = state.0.lock().map_err(|e| e.to_string())?.clone() {
    return Ok(Some(ready));
  }
  let Some(json) = crate::secret::get(ACCOUNT.into()).await? else {
    return Ok(None);
  };
  let stored: Stored = serde_json::from_str(&json).map_err(|e| e.to_string())?;
  let ready = Ready {
    origin: stored.origin.clone(),
    client: build_client(&stored, default_roots())?,
  };
  *state.0.lock().map_err(|e| e.to_string())? = Some(ready.clone());
  Ok(Some(ready))
}

/// Zertifikat aus einer `.p12`/`.pfx`-Datei (base64) übernehmen, für den Dienst unter `origin`.
#[tauri::command]
pub async fn client_cert_import(
  state: tauri::State<'_, SyncState>,
  origin: String,
  p12: String,
  password: String,
) -> Result<CertInfo, String> {
  let origin = origin_of(&origin)?;
  let data = B64
    .decode(p12.trim())
    .map_err(|_| err(BAD_FILE, "Datei unlesbar"))?;
  // Das Entschlüsseln (PBKDF) kann dauern: nicht im Hauptthread.
  let stored = tauri::async_runtime::spawn_blocking(move || parse_p12(origin, &data, &password))
    .await
    .map_err(|e| e.to_string())??;
  let client = build_client(&stored, default_roots())?;
  let json = serde_json::to_string(&stored).map_err(|e| e.to_string())?;
  crate::secret::set(ACCOUNT.into(), json).await?;
  *state.0.lock().map_err(|e| e.to_string())? = Some(Ready {
    origin: stored.origin.clone(),
    client,
  });
  Ok(CertInfo::from(&stored))
}

/// Das gespeicherte Zertifikat (ohne Schlüssel), falls es eins gibt.
#[tauri::command]
pub async fn client_cert_info() -> Result<Option<CertInfo>, String> {
  let Some(json) = crate::secret::get(ACCOUNT.into()).await? else {
    return Ok(None);
  };
  let stored: Stored = serde_json::from_str(&json).map_err(|e| e.to_string())?;
  Ok(Some(CertInfo::from(&stored)))
}

#[tauri::command]
pub async fn client_cert_remove(state: tauri::State<'_, SyncState>) -> Result<(), String> {
  *state.0.lock().map_err(|e| e.to_string())? = None;
  crate::secret::delete(ACCOUNT.into()).await
}

/// Abruf beim Abgleich-Dienst mit dem Client-Zertifikat. Nur zur Adresse des Zertifikats.
#[tauri::command]
pub async fn sync_fetch(
  state: tauri::State<'_, SyncState>,
  url: String,
  method: String,
  headers: Vec<(String, String)>,
  body: Option<String>,
) -> Result<Reply, String> {
  let ready = load(&state)
    .await?
    .ok_or_else(|| err(NO_CERT, "kein Client-Zertifikat"))?;
  send(&ready, &url, &method, headers, body).await
}
