//! Kontonamen im sicheren Speicher (`secret.rs`).
//!
//! Die Seite gibt nur Server oder Reich an; das Konto bildet Rust. So kann sie keine anderen
//! Einträge lesen (etwa `client-certificate` mit dem privaten Schlüssel).

/// Konto für den Token eines Servers: die Adresse selbst, wie bisher (bestehende Einträge
/// bleiben gültig), aber nur `https://…` oder `http://…`.
pub fn token_account(origin: &str) -> Result<String, String> {
  let ok = (origin.starts_with("https://") || origin.starts_with("http://"))
    && origin.len() <= 512
    && !origin.chars().any(char::is_control);
  if ok {
    Ok(origin.to_string())
  } else {
    Err("Ungültige Adresse für einen Token".into())
  }
}

/// Konto für den Sync-Schlüssel eines Reichs. Kennungen sind kurz und alphanumerisch, das erste
/// Reich hat die leere Kennung.
pub fn sync_key_account(realm: &str) -> Result<String, String> {
  if realm.len() <= 40 && realm.chars().all(|c| c.is_ascii_alphanumeric()) {
    Ok(format!("sync-key:{realm}"))
  } else {
    Err("Ungültige Kennung eines Reichs".into())
  }
}

/// Ein Sync-Schlüssel: 32 Bytes, base64url ohne Auffüllung (43 Zeichen).
pub fn check_sync_key(key: &str) -> Result<(), String> {
  let ok = key.len() == 43
    && key
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
  if ok {
    Ok(())
  } else {
    Err("Ungültiger Sync-Schlüssel".into())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn token_accounts_are_addresses() {
    assert_eq!(token_account("https://github.com").unwrap(), "https://github.com");
    assert!(token_account("http://gitea.lan:3000").is_ok());
    assert!(token_account("client-certificate").is_err());
    assert!(token_account("sync-key:").is_err());
    assert!(token_account("https://a\nb").is_err());
  }

  #[test]
  fn sync_key_accounts() {
    assert_eq!(sync_key_account("").unwrap(), "sync-key:");
    assert_eq!(sync_key_account("rm4x1abcd").unwrap(), "sync-key:rm4x1abcd");
    assert!(sync_key_account("../client-certificate").is_err());
    assert!(sync_key_account("a:b").is_err());
  }

  #[test]
  fn sync_keys() {
    assert!(check_sync_key(&"A".repeat(43)).is_ok());
    assert!(check_sync_key("abc-_DEF0123456789abcdefghijklmnopqrstuvwxy").is_ok());
    assert!(check_sync_key(&"A".repeat(42)).is_err());
    assert!(check_sync_key(&format!("{}=", "A".repeat(42))).is_err());
  }
}
