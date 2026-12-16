//! Links nach draußen (Repo, Meilensteine, Token-Seiten) im Browser des Systems öffnen.
//!
//! Normalerweise über das opener-Plugin. Im AppImage geht das unter Linux schief (#75): Das
//! Plugin startet `xdg-open` mit der Umgebung der App, und die zeigt mit `LD_LIBRARY_PATH`,
//! `GIO_MODULE_DIR`, `GTK_PATH`, `XDG_DATA_DIRS` usw. in das eingehängte AppImage. Der Browser
//! lädt dann die Bibliotheken der App statt seiner eigenen und startet nicht, ohne Fehlermeldung.
//! Deshalb dort `xdg-open` selbst starten, mit einer Umgebung ohne das AppImage.

use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

/// Nur Adressen, die in einen Browser gehören.
fn check(url: &str) -> Result<(), String> {
  let parsed = url::Url::parse(url).map_err(|e| format!("Keine gültige Adresse: {e}"))?;
  match parsed.scheme() {
    "http" | "https" => Ok(()),
    other => Err(format!("Adressen mit „{other}:“ öffnet die App nicht")),
  }
}

/// Die Umgebung ohne Spuren des AppImage: aus jeder Variable die Einträge (durch `:` getrennt)
/// entfernen, die im eingehängten AppImage (`appdir`) liegen; was dann leer ist, ganz weglassen.
/// Dazu die Variablen, die nur das AppImage selbst beschreiben.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn clean_env(
  vars: impl IntoIterator<Item = (String, String)>,
  appdir: &str,
) -> Vec<(String, Option<String>)> {
  const APPIMAGE_ONLY: [&str; 4] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD"];
  let appdir = appdir.trim_end_matches('/');
  let inside = |p: &str| p == appdir || p.starts_with(&format!("{appdir}/"));
  vars
    .into_iter()
    .filter_map(|(key, value)| {
      if APPIMAGE_ONLY.contains(&key.as_str()) {
        return Some((key, None));
      }
      if appdir.is_empty() || !value.contains(appdir) {
        return None;
      }
      let kept: Vec<&str> = value.split(':').filter(|p| !inside(p)).collect();
      let kept = kept.join(":");
      Some((key, (!kept.is_empty()).then_some(kept)))
    })
    .collect()
}

#[cfg(target_os = "linux")]
fn open_outside_appimage(url: &str, appdir: &str) -> Result<(), String> {
  let mut cmd = std::process::Command::new("xdg-open");
  cmd.arg(url);
  for (key, value) in clean_env(std::env::vars(), appdir) {
    match value {
      Some(v) => cmd.env(key, v),
      None => cmd.env_remove(key),
    };
  }
  let mut child = cmd
    .spawn()
    .map_err(|e| format!("Browser ließ sich nicht starten (xdg-open: {e})"))?;
  // Nicht auf den Browser warten, aber den Prozess abholen, damit kein Zombie bleibt.
  std::thread::spawn(move || {
    if let Ok(status) = child.wait()
      && !status.success()
    {
      log::warn!("xdg-open endete mit {status}");
    }
  });
  Ok(())
}

#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
  check(&url)?;
  #[cfg(target_os = "linux")]
  if std::env::var_os("APPIMAGE").is_some()
    && let Ok(appdir) = std::env::var("APPDIR")
  {
    return open_outside_appimage(&url, &appdir);
  }
  app
    .opener()
    .open_url(url, None::<&str>)
    .map_err(|e| format!("Browser ließ sich nicht starten: {e}"))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn env(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
  }

  #[test]
  fn nur_browser_adressen() {
    assert!(check("https://github.com/x/y").is_ok());
    assert!(check("http://git.example.org:3000/owner/app").is_ok());
    assert!(check("file:///etc/passwd").is_err());
    assert!(check("javascript:alert(1)").is_err());
    assert!(check("kein link").is_err());
  }

  #[test]
  fn entfernt_das_appimage_aus_der_umgebung() {
    let dir = "/tmp/.mount_ReichXy";
    let out = clean_env(
      env(&[
        ("LD_LIBRARY_PATH", "/tmp/.mount_ReichXy/usr/lib:/tmp/.mount_ReichXy/usr/lib64"),
        ("PATH", "/tmp/.mount_ReichXy/usr/bin:/usr/local/bin:/usr/bin"),
        ("XDG_DATA_DIRS", "/tmp/.mount_ReichXy/usr/share:/usr/share"),
        ("APPDIR", dir),
        ("APPIMAGE", "/home/u/Reich.AppImage"),
        ("HOME", "/home/u"),
        // Nur ein ähnlicher Name, nicht im AppImage.
        ("OTHER", "/tmp/.mount_ReichXyz/lib"),
      ]),
      dir,
    );
    let get = |k: &str| out.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone());
    assert_eq!(get("LD_LIBRARY_PATH"), Some(None));
    assert_eq!(get("PATH"), Some(Some("/usr/local/bin:/usr/bin".into())));
    assert_eq!(get("XDG_DATA_DIRS"), Some(Some("/usr/share".into())));
    assert_eq!(get("APPDIR"), Some(None));
    assert_eq!(get("APPIMAGE"), Some(None));
    assert_eq!(get("HOME"), None);
    assert_eq!(get("OTHER"), Some(Some("/tmp/.mount_ReichXyz/lib".into())));
  }
}
