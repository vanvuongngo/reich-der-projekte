mod accounts;
mod client_cert;
mod open_link;
mod secret;
mod sync_fetch;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  // Neustart nach dem Selbst-Update, nur auf dem Desktop.
  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_process::init());
  builder
    .plugin(tauri_plugin_opener::init())
    .manage(sync_fetch::SyncState::default())
    .invoke_handler(tauri::generate_handler![
      token_get,
      token_set,
      token_delete,
      sync_key_get,
      sync_key_set,
      sync_key_delete,
      client_cert::sync_fetch,
      client_cert::client_cert_import,
      client_cert::client_cert_info,
      client_cert::client_cert_remove,
      open_link::open_link,
    ])
    .setup(|app| {
      // Der Updater braucht `plugins.updater` (Schlüssel und Adresse) in der Konfiguration.
      // scripts/tauri.mjs setzt sie nur, wenn TAURI_UPDATER_PUBKEY da ist (im Release-Build).
      // Lokale Builds ohne Schlüssel laufen ohne Updater, statt beim Start abzubrechen.
      // Auf dem Handy gibt es keinen Updater (Verteilung über Store bzw. APK).
      #[cfg(desktop)]
      {
        if app.config().plugins.0.contains_key("updater") {
          app
            .handle()
            .plugin(tauri_plugin_updater::Builder::new().build())?;
        }
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      #[cfg(target_os = "linux")]
      enable_peer_sync(app)?;
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

/// Der Abgleich zwischen Geräten braucht WebRTC und zum Scannen der QR-Codes die Kamera.
/// WebKitGTK hat beides standardmäßig aus und lehnt Kamera-Anfragen ohne eigene Behandlung ab.
/// Windows (WebView2) und macOS (WKWebView) fragen selbst nach.
#[cfg(target_os = "linux")]
fn enable_peer_sync(app: &mut tauri::App) -> tauri::Result<()> {
  use tauri::Manager;
  use webkit2gtk::glib::object::Cast;
  use webkit2gtk::{
    PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt,
    WebViewExt,
  };

  let Some(window) = app.get_webview_window("main") else {
    return Ok(());
  };
  window.with_webview(|webview| {
    let view = webview.inner();
    if let Some(settings) = WebViewExt::settings(&view) {
      settings.set_enable_webrtc(true);
      settings.set_enable_media_stream(true);
    }
    // Nur die Kamera erlauben (der Browser fragt sie erst an, wenn man „Scannen“ wählt).
    view.connect_permission_request(|_, request| {
      match request.downcast_ref::<UserMediaPermissionRequest>() {
        Some(media) if !media.is_for_audio_device() => {
          request.allow();
          true
        }
        _ => false,
      }
    });
  })
}

// --- Tokens und Sync-Schlüssel ----------------------------------------------------------------
// Im sicheren Speicher (`secret.rs`): Schlüsselbund auf dem Desktop. Fehlt er (Handy), melden die
// Befehle einen Fehler, und die Seite speichert wie im Browser (`src/lib/tokens.ts` verschlüsselt,
// `src/lib/cloud.ts` im localStorage).
//
// Die Seite nennt nur den Server bzw. das Reich, nie das Konto selbst: So kommt sie nicht an
// andere Einträge, etwa den Schlüssel des Client-Zertifikats.

/// Token für einen Server (z. B. `https://github.com`) aus dem sicheren Speicher, falls vorhanden.
#[tauri::command]
async fn token_get(origin: String) -> Result<Option<String>, String> {
  secret::get(accounts::token_account(&origin)?).await
}

#[tauri::command]
async fn token_set(origin: String, token: String) -> Result<(), String> {
  secret::set(accounts::token_account(&origin)?, token).await
}

#[tauri::command]
async fn token_delete(origin: String) -> Result<(), String> {
  secret::delete(accounts::token_account(&origin)?).await
}

/// Sync-Schlüssel eines Reichs (interne Kennung, `''` für das erste) für den Abgleich-Dienst.
#[tauri::command]
async fn sync_key_get(realm: String) -> Result<Option<String>, String> {
  secret::get(accounts::sync_key_account(&realm)?).await
}

#[tauri::command]
async fn sync_key_set(realm: String, key: String) -> Result<(), String> {
  accounts::check_sync_key(&key)?;
  secret::set(accounts::sync_key_account(&realm)?, key).await
}

#[tauri::command]
async fn sync_key_delete(realm: String) -> Result<(), String> {
  secret::delete(accounts::sync_key_account(&realm)?).await
}
