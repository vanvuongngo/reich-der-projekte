//! Sicherer Speicher für kleine Geheimnisse als Text (Tokens, Sync-Schlüssel, Client-Zertifikat),
//! je Eintrag ein Konto (`accounts.rs` bzw. `sync_fetch::ACCOUNT`).
//!
//! - Desktop: Schlüsselbund des Systems (Keychain, Credential Manager, Secret Service).
//! - Handy: noch keiner; die Aufrufe melden einen Fehler, die Seite speichert dann wie im Browser.
//!
//! Der Schlüsselbund kann blockieren (Entsperren, D-Bus), deshalb nie im Hauptthread.

/// Name, unter dem die Einträge im Schlüsselbund stehen.
#[cfg(desktop)]
const SERVICE: &str = "Reich der Projekte";

#[cfg(mobile)]
const NO_STORE: &str = "Kein sicherer Speicher auf diesem Gerät";

#[cfg(desktop)]
fn entry(account: &str) -> Result<keyring::Entry, String> {
  keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())
}

#[cfg(desktop)]
async fn blocking<T: Send + 'static>(
  f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f)
    .await
    .map_err(|e| e.to_string())?
}

/// Liest ein Geheimnis; `None`, wenn es keins gibt.
pub async fn get(account: String) -> Result<Option<String>, String> {
  #[cfg(desktop)]
  return blocking(move || match entry(&account)?.get_password() {
    Ok(secret) => Ok(Some(secret)),
    Err(keyring::Error::NoEntry) => Ok(None),
    Err(e) => Err(e.to_string()),
  })
  .await;
  #[cfg(mobile)]
  {
    let _ = account;
    Err(NO_STORE.into())
  }
}

pub async fn set(account: String, secret: String) -> Result<(), String> {
  #[cfg(desktop)]
  return blocking(move || {
    entry(&account)?
      .set_password(&secret)
      .map_err(|e| e.to_string())
  })
  .await;
  #[cfg(mobile)]
  {
    let _ = (account, secret);
    Err(NO_STORE.into())
  }
}

/// Löscht ein Geheimnis; fehlt es, ist das auch gut.
pub async fn delete(account: String) -> Result<(), String> {
  #[cfg(desktop)]
  return blocking(move || match entry(&account)?.delete_credential() {
    Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
    Err(e) => Err(e.to_string()),
  })
  .await;
  #[cfg(mobile)]
  {
    let _ = account;
    Err(NO_STORE.into())
  }
}
