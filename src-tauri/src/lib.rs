mod accounts;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  // Neustart nach dem Selbst-Update, nur auf dem Desktop.
  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_process::init());
  builder
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      token_get,
      token_set,
      token_delete,
      sync_key_get,
      sync_key_set,
      sync_key_delete,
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
      #[cfg(target_os = "linux")]
      enable_client_certificate(app)?;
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

/// Abgleich-Dienste hinter mTLS verlangen ein Client-Zertifikat. WebKitGTK nimmt keins aus dem
/// System, sondern fragt die App über das Signal `authenticate`; ohne Antwort geht die Anfrage ohne
/// Zertifikat raus und der Proxy lehnt ab. Liegen `client.crt` und `client.key` (PEM) im
/// Konfigurationsordner der App (`~/.config/ch.devn.reich-der-projekte/`), schicken wir sie mit.
#[cfg(target_os = "linux")]
fn enable_client_certificate(app: &mut tauri::App) -> tauri::Result<()> {
  use tauri::Manager;
  use webkit2gtk::glib::translate::{ToGlibPtr, ToGlibPtrMut};
  use webkit2gtk::{
    AuthenticationRequestExt, AuthenticationScheme, Credential, CredentialPersistence, WebViewExt,
  };

  let Some(window) = app.get_webview_window("main") else {
    return Ok(());
  };
  let dir = app.path().app_config_dir()?;
  let (cert, key) = (dir.join("client.crt"), dir.join("client.key"));
  window.with_webview(move |webview| {
    webview.inner().connect_authenticate(move |_, request| {
      if request.scheme() != AuthenticationScheme::ClientCertificateRequested {
        return false;
      }
      let host = request.host().unwrap_or_default();
      // Ein zweiter Versuch heißt: Der Server hat das Zertifikat abgelehnt. Nicht endlos probieren.
      if request.is_retry() {
        log::warn!("{host} lehnt das Client-Zertifikat ab");
        request.cancel();
        return true;
      }
      if !cert.exists() {
        log::warn!("{host} verlangt ein Client-Zertifikat, aber {} fehlt", cert.display());
        return false;
      }
      let tls = match webkit2gtk::gio::TlsCertificate::from_files(&cert, &key) {
        Ok(tls) => tls,
        Err(e) => {
          log::warn!("Client-Zertifikat unlesbar ({}): {e}", cert.display());
          return false;
        }
      };
      let mut credential =
        Credential::for_certificate(Some(&tls), CredentialPersistence::ForSession);
      // Die Rust-Bindung bietet `authenticate` nicht an, deshalb direkt über die C-Funktion.
      unsafe {
        webkit2gtk::ffi::webkit_authentication_request_authenticate(
          request.to_glib_none().0,
          credential.to_glib_none_mut().0,
        );
      }
      true
    });
  })
}

/// Name, unter dem Tokens und Sync-Schlüssel im Schlüsselbund stehen; je Eintrag ein Konto
/// (`accounts.rs`).
#[cfg(desktop)]
const KEYRING_SERVICE: &str = "Reich der Projekte";

/// Der Schlüsselbund kann blockieren (Entsperren, D-Bus), daher nicht im Hauptthread.
#[cfg(desktop)]
async fn keyring_call<T: Send + 'static>(
  f: impl FnOnce() -> keyring::Result<T> + Send + 'static,
) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f)
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[cfg(desktop)]
async fn secret_get(account: String) -> Result<Option<String>, String> {
  keyring_call(move || {
    match keyring::Entry::new(KEYRING_SERVICE, &account)?.get_password() {
      Ok(secret) => Ok(Some(secret)),
      Err(keyring::Error::NoEntry) => Ok(None),
      Err(e) => Err(e),
    }
  })
  .await
}

#[cfg(desktop)]
async fn secret_set(account: String, secret: String) -> Result<(), String> {
  keyring_call(move || keyring::Entry::new(KEYRING_SERVICE, &account)?.set_password(&secret)).await
}

#[cfg(desktop)]
async fn secret_delete(account: String) -> Result<(), String> {
  keyring_call(move || {
    match keyring::Entry::new(KEYRING_SERVICE, &account)?.delete_credential() {
      Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
      Err(e) => Err(e),
    }
  })
  .await
}

// Ohne Schlüsselbund (Handy): Die Befehle melden einen Fehler, die Seite speichert dann wie im
// Browser (`src/lib/tokens.ts` verschlüsselt, `src/lib/cloud.ts` im localStorage).
#[cfg(mobile)]
const NO_KEYCHAIN: &str = "Kein Schlüsselbund auf diesem Gerät";

#[cfg(mobile)]
async fn secret_get(_account: String) -> Result<Option<String>, String> {
  Err(NO_KEYCHAIN.into())
}

#[cfg(mobile)]
async fn secret_set(_account: String, _secret: String) -> Result<(), String> {
  Err(NO_KEYCHAIN.into())
}

#[cfg(mobile)]
async fn secret_delete(_account: String) -> Result<(), String> {
  Err(NO_KEYCHAIN.into())
}

// Die Seite nennt nur den Server bzw. das Reich, nie das Konto selbst: So kommt sie über die
// Token-Befehle nicht an andere Einträge (etwa Sync-Schlüssel) und umgekehrt.

/// Token für einen Server (z. B. `https://github.com`) aus dem Schlüsselbund, falls vorhanden.
#[tauri::command]
async fn token_get(origin: String) -> Result<Option<String>, String> {
  secret_get(accounts::token_account(&origin)?).await
}

#[tauri::command]
async fn token_set(origin: String, token: String) -> Result<(), String> {
  secret_set(accounts::token_account(&origin)?, token).await
}

#[tauri::command]
async fn token_delete(origin: String) -> Result<(), String> {
  secret_delete(accounts::token_account(&origin)?).await
}

/// Sync-Schlüssel eines Reichs (interne Kennung, `''` für das erste) für den Abgleich-Dienst.
#[tauri::command]
async fn sync_key_get(realm: String) -> Result<Option<String>, String> {
  secret_get(accounts::sync_key_account(&realm)?).await
}

#[tauri::command]
async fn sync_key_set(realm: String, key: String) -> Result<(), String> {
  accounts::check_sync_key(&key)?;
  secret_set(accounts::sync_key_account(&realm)?, key).await
}

#[tauri::command]
async fn sync_key_delete(realm: String) -> Result<(), String> {
  secret_delete(accounts::sync_key_account(&realm)?).await
}
