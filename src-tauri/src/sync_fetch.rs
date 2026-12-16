//! Abrufe zum Abgleich-Dienst mit Client-Zertifikat (mTLS), in Rust statt im WebView. Ohne Tauri,
//! damit es sich auch ohne die Desktop-Bibliotheken testen lässt; die Befehle stehen in
//! `client_cert.rs`.
//!
//! Die WebViews schicken ein Client-Zertifikat nicht einheitlich mit: WebKitGTK nur mit eigenem
//! Code, Android-WebView und WKWebView gar nicht. Deshalb gehen die Abrufe zum Dienst hinter mTLS
//! auf allen Plattformen über den Befehl `sync_fetch`. Das Zertifikat kommt einmal aus einer `.p12`/`.pfx`-Datei und liegt dann im
//! sicheren Speicher (`secret.rs`); die Datei selbst wird nicht aufbewahrt.
//!
//! Das Zertifikat gehört zu genau einer Adresse (Origin, z. B. `https://sync.example.org`), und nur
//! dorthin geht `sync_fetch`: nur `https://`, keine Umleitungen. Sonst wäre der Befehl ein offener
//! Proxy, der jedem Ziel das Zertifikat zeigt.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use serde::{Deserialize, Serialize};

/// Konto im sicheren Speicher.
pub const ACCOUNT: &str = "client-certificate";

/// Fehlercodes vor dem Doppelpunkt; `src/lib/client-cert.ts` wertet sie aus.
pub const NO_CERT: &str = "NO_CERT";
pub const FORBIDDEN: &str = "FORBIDDEN";
pub const CERT_REJECTED: &str = "CERT_REJECTED";
pub const UNREACHABLE: &str = "UNREACHABLE";
pub const BAD_FILE: &str = "BAD_FILE";

/// So liegt das Zertifikat im sicheren Speicher (als JSON).
#[derive(Serialize, Deserialize, Clone)]
pub struct Stored {
  pub origin: String,
  /// Privater Schlüssel, PKCS#8 DER, base64.
  key: String,
  /// Zertifikat und Zwischenzertifikate, DER, base64; das eigene zuerst.
  chain: Vec<String>,
  subject: String,
  issuer: String,
}

/// Was die Oberfläche über das Zertifikat erfährt. Ohne Schlüssel.
#[derive(Serialize, Debug, PartialEq)]
pub struct CertInfo {
  origin: String,
  subject: String,
  issuer: String,
}

/// Ohne den Schlüssel, damit er nie in einem Protokoll landet.
impl std::fmt::Debug for Stored {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.debug_struct("Stored")
      .field("origin", &self.origin)
      .field("subject", &self.subject)
      .finish_non_exhaustive()
  }
}

impl From<&Stored> for CertInfo {
  fn from(s: &Stored) -> Self {
    Self {
      origin: s.origin.clone(),
      subject: s.subject.clone(),
      issuer: s.issuer.clone(),
    }
  }
}

#[derive(Serialize, Debug)]
pub struct Reply {
  status: u16,
  headers: Vec<(String, String)>,
  body: String,
}

/// Der fertige Client zum Zertifikat, damit nicht jeder Abruf den Speicher liest und neu verbindet.
#[derive(Default)]
pub struct SyncState(pub Mutex<Option<Ready>>);

#[derive(Clone)]
pub struct Ready {
  pub origin: String,
  pub client: reqwest::Client,
}

pub fn err(code: &str, text: impl std::fmt::Display) -> String {
  format!("{code}: {text}")
}

/// Origin einer Adresse (`https://host[:port]`). Nur https, ohne Zugangsdaten in der Adresse.
pub fn origin_of(address: &str) -> Result<String, String> {
  let url = url::Url::parse(address.trim()).map_err(|_| err(FORBIDDEN, "keine gültige Adresse"))?;
  if url.scheme() != "https" {
    return Err(err(FORBIDDEN, "nur https"));
  }
  if !url.username().is_empty() || url.password().is_some() {
    return Err(err(FORBIDDEN, "keine Zugangsdaten in der Adresse"));
  }
  if url.host_str().is_none_or(str::is_empty) {
    return Err(err(FORBIDDEN, "keine Adresse"));
  }
  Ok(url.origin().ascii_serialization())
}

/// Liest Schlüssel und Zertifikate aus einer PKCS#12-Datei.
pub fn parse_p12(origin: String, data: &[u8], password: &str) -> Result<Stored, String> {
  use p12_keystore::{KeyStore, Pkcs12ImportPolicy};
  let store = KeyStore::from_pkcs12(data, password, Pkcs12ImportPolicy::Relaxed)
    .map_err(|_| err(BAD_FILE, "Datei oder Passwort passt nicht"))?;
  let (_, chain) = store
    .private_key_chain()
    .ok_or_else(|| err(BAD_FILE, "kein privater Schlüssel in der Datei"))?;
  let first = chain
    .certs()
    .first()
    .ok_or_else(|| err(BAD_FILE, "kein Zertifikat zum Schlüssel in der Datei"))?;
  Ok(Stored {
    origin,
    key: B64.encode(chain.key().as_der()),
    chain: chain
      .certs()
      .iter()
      .map(|c| B64.encode(c.as_der()))
      .collect(),
    subject: first.subject().to_owned(),
    issuer: first.issuer().to_owned(),
  })
}

/// Wurzelzertifikate für den Server: die von Mozilla (webpki-roots), wie ein Browser.
pub fn default_roots() -> rustls::RootCertStore {
  let mut roots = rustls::RootCertStore::empty();
  roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
  roots
}

/// ring statt aws-lc-rs: baut ohne cmake/NASM für Android. Ohne Post-Quanten-Schlüsseltausch (daher
/// die Warnung von rustls), wie der Updater von Tauri.
#[allow(deprecated)]
pub fn provider() -> Arc<rustls::crypto::CryptoProvider> {
  Arc::new(rustls::crypto::ring::default_provider())
}

pub fn build_client(s: &Stored, roots: rustls::RootCertStore) -> Result<reqwest::Client, String> {
  let bad = |what: &str| err(BAD_FILE, what);
  let chain = s
    .chain
    .iter()
    .map(|c| B64.decode(c).map(CertificateDer::from))
    .collect::<Result<Vec<_>, _>>()
    .map_err(|_| bad("Zertifikat unlesbar"))?;
  let key = B64.decode(&s.key).map_err(|_| bad("Schlüssel unlesbar"))?;
  let key = PrivateKeyDer::try_from(key).map_err(|_| bad("Schlüssel unlesbar"))?;
  let mut config = rustls::ClientConfig::builder_with_provider(provider())
    .with_safe_default_protocol_versions()
    .map_err(|e| e.to_string())?
    .with_root_certificates(roots)
    .with_client_auth_cert(chain, key)
    .map_err(|_| bad("Schlüssel passt nicht zum Zertifikat oder wird nicht unterstützt"))?;
  config.alpn_protocols = vec![b"http/1.1".to_vec()];
  reqwest::Client::builder()
    .tls_backend_preconfigured(config)
    .redirect(reqwest::redirect::Policy::none())
    .connect_timeout(Duration::from_secs(15))
    .timeout(Duration::from_secs(60))
    .build()
    .map_err(|e| e.to_string())
}

/// Ob ein Fehler heißt: Der Server will ein (anderes) Client-Zertifikat. Wie `certRequired` in
/// `mcp/src/fetch.ts`.
fn cert_rejected(e: &reqwest::Error) -> bool {
  let text = format!("{e:?}");
  [
    "CertificateRequired",
    "BadCertificate",
    "UnknownCA",
    "CertificateUnknown",
    "CertificateRevoked",
    "CertificateExpired",
    "AccessDenied",
  ]
  .iter()
  .any(|alert| text.contains(alert))
}

/// Kopfzeilen, die nicht von der Seite kommen dürfen.
fn allowed_header(name: &str) -> bool {
  !matches!(
    name.to_ascii_lowercase().as_str(),
    "host" | "connection" | "content-length" | "transfer-encoding" | "upgrade" | "te"
  )
}

pub async fn send(
  ready: &Ready,
  url: &str,
  method: &str,
  headers: Vec<(String, String)>,
  body: Option<String>,
) -> Result<Reply, String> {
  if origin_of(url)? != ready.origin {
    return Err(err(FORBIDDEN, "nur zur Adresse des Zertifikats"));
  }
  let method = match method.to_ascii_uppercase().as_str() {
    "GET" => reqwest::Method::GET,
    "HEAD" => reqwest::Method::HEAD,
    "POST" => reqwest::Method::POST,
    "PUT" => reqwest::Method::PUT,
    "DELETE" => reqwest::Method::DELETE,
    _ => return Err(err(FORBIDDEN, "Methode nicht erlaubt")),
  };
  let mut req = ready.client.request(method, url);
  for (name, value) in headers.into_iter().filter(|(n, _)| allowed_header(n)) {
    req = req.header(name, value);
  }
  if let Some(body) = body {
    req = req.body(body);
  }
  let res = req.send().await.map_err(|e| {
    if cert_rejected(&e) {
      err(CERT_REJECTED, "der Dienst lehnt das Client-Zertifikat ab")
    } else {
      err(UNREACHABLE, e)
    }
  })?;
  let status = res.status().as_u16();
  let headers = res
    .headers()
    .iter()
    .filter_map(|(k, v)| Some((k.as_str().to_owned(), v.to_str().ok()?.to_owned())))
    .collect();
  let body = res.text().await.map_err(|e| err(UNREACHABLE, e))?;
  Ok(Reply {
    status,
    headers,
    body,
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn origin_only_https() {
    assert_eq!(
      origin_of("https://sync.example.org/v1/health").unwrap(),
      "https://sync.example.org"
    );
    assert_eq!(
      origin_of("https://Sync.Example.org:8443/").unwrap(),
      "https://sync.example.org:8443"
    );
    // Standard-Port fällt weg, damit es mit und ohne :443 dasselbe ist.
    assert_eq!(
      origin_of("https://sync.example.org:443/x").unwrap(),
      "https://sync.example.org"
    );
    for bad in [
      "http://sync.example.org/",
      "file:///etc/passwd",
      "https://user:pw@sync.example.org/",
      "sync.example.org",
      "",
    ] {
      assert!(origin_of(bad).unwrap_err().starts_with(FORBIDDEN), "{bad}");
    }
  }

  #[test]
  fn other_hosts_are_not_the_origin() {
    let o = origin_of("https://sync.example.org/").unwrap();
    for other in [
      "https://sync.example.org.evil.test/v1/health",
      "https://evil.test/?https://sync.example.org/",
      "https://sync.example.org:8443/v1/health",
      "https://evil.test#@sync.example.org",
    ] {
      assert_ne!(origin_of(other).unwrap(), o, "{other}");
    }
  }

  #[test]
  fn page_cannot_set_transport_headers() {
    assert!(allowed_header("Authorization"));
    assert!(allowed_header("Content-Type"));
    assert!(allowed_header("X-Invite"));
    assert!(!allowed_header("Host"));
    assert!(!allowed_header("content-length"));
    assert!(!allowed_header("Transfer-Encoding"));
  }

  // --- Mit echtem TLS: ein kleiner Server, der ein Client-Zertifikat verlangt -----------------

  use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair};
  use tokio::io::{AsyncReadExt, AsyncWriteExt};

  struct Ca {
    issuer: Issuer<'static, KeyPair>,
    der: CertificateDer<'static>,
  }

  fn ca(name: &str) -> Ca {
    let mut params = CertificateParams::new(Vec::<String>::new()).unwrap();
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    params
      .distinguished_name
      .push(rcgen::DnType::CommonName, name);
    let key = KeyPair::generate().unwrap();
    let cert = params.self_signed(&key).unwrap();
    Ca {
      der: cert.der().clone(),
      issuer: Issuer::new(params, key),
    }
  }

  /// Zertifikat mit Schlüssel, ausgestellt von `ca`.
  fn leaf(ca: &Ca, name: &str) -> (CertificateDer<'static>, KeyPair) {
    let mut params = CertificateParams::new(vec![name.to_owned()]).unwrap();
    params
      .distinguished_name
      .push(rcgen::DnType::CommonName, name);
    let key = KeyPair::generate().unwrap();
    let cert = params.signed_by(&key, &ca.issuer).unwrap();
    (cert.der().clone(), key)
  }

  /// Eine .p12-Datei wie vom Betreiber, mit Passwort.
  fn p12(cert: &CertificateDer<'static>, key: &KeyPair, password: &str) -> Vec<u8> {
    use p12_keystore::{Certificate, KeyStore, KeyStoreEntry, PrivateKey, PrivateKeyChain};
    let chain = PrivateKeyChain::new(
      [1u8; 20].as_slice(),
      PrivateKey::from_der(&key.serialize_der()).unwrap(),
      [Certificate::from_der(cert).unwrap()],
    );
    let mut store = KeyStore::new();
    store.add_entry("client", KeyStoreEntry::PrivateKeyChain(chain));
    store.writer(password).write().unwrap()
  }

  /// Startet einen HTTPS-Server auf 127.0.0.1, der Zertifikate von `client_ca` verlangt und auf
  /// jede Anfrage mit `{"ok":true}` antwortet. Liefert Port und die Wurzel für den Server.
  async fn server(client_ca: &Ca) -> (u16, rustls::RootCertStore) {
    let server_ca = ca("Test Server CA");
    let (cert, key) = leaf(&server_ca, "localhost");
    let mut client_roots = rustls::RootCertStore::empty();
    client_roots.add(client_ca.der.clone()).unwrap();
    let provider = provider();
    let verifier = rustls::server::WebPkiClientVerifier::builder_with_provider(
      client_roots.into(),
      provider.clone(),
    )
    .build()
    .unwrap();
    let config = rustls::ServerConfig::builder_with_provider(provider)
      .with_safe_default_protocol_versions()
      .unwrap()
      .with_client_cert_verifier(verifier)
      .with_single_cert(
        vec![cert],
        PrivateKeyDer::try_from(key.serialize_der()).unwrap(),
      )
      .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
      loop {
        let Ok((tcp, _)) = listener.accept().await else {
          return;
        };
        let acceptor = acceptor.clone();
        tokio::spawn(async move {
          let Ok(mut tls) = acceptor.accept(tcp).await else {
            return;
          };
          let mut buf = [0u8; 4096];
          let _ = tls.read(&mut buf).await;
          let body = r#"{"ok":true}"#;
          let res = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
          );
          let _ = tls.write_all(res.as_bytes()).await;
          let _ = tls.shutdown().await;
        });
      }
    });
    let mut roots = rustls::RootCertStore::empty();
    roots.add(server_ca.der.clone()).unwrap();
    (port, roots)
  }

  fn ready(stored: &Stored, roots: rustls::RootCertStore) -> Ready {
    Ready {
      origin: stored.origin.clone(),
      client: build_client(stored, roots).unwrap(),
    }
  }

  #[tokio::test]
  async fn mtls_with_imported_p12() {
    let client_ca = ca("Reich Test CA");
    let (port, roots) = server(&client_ca).await;
    let origin = format!("https://localhost:{port}");

    let (cert, key) = leaf(&client_ca, "geraet-1");
    let file = p12(&cert, &key, "geheim");
    assert!(
      parse_p12(origin.clone(), &file, "falsch")
        .unwrap_err()
        .starts_with(BAD_FILE)
    );
    let stored = parse_p12(origin.clone(), &file, "geheim").unwrap();
    assert_eq!(stored.subject, "CN=geraet-1");
    assert_eq!(stored.issuer, "CN=Reich Test CA");

    let r = ready(&stored, roots.clone());
    let reply = send(&r, &format!("{origin}/v1/health"), "GET", vec![], None)
      .await
      .unwrap();
    assert_eq!(reply.status, 200);
    assert_eq!(reply.body, r#"{"ok":true}"#);

    // Fremder Host: wird gar nicht erst gefragt.
    let e = send(&r, "https://example.org/v1/health", "GET", vec![], None)
      .await
      .unwrap_err();
    assert!(e.starts_with(FORBIDDEN), "{e}");
  }

  #[tokio::test]
  async fn wrong_certificate_is_reported() {
    let client_ca = ca("Reich Test CA");
    let (port, roots) = server(&client_ca).await;
    let origin = format!("https://localhost:{port}");

    let other = ca("Fremde CA");
    let (cert, key) = leaf(&other, "fremd");
    let stored = parse_p12(origin.clone(), &p12(&cert, &key, "x"), "x").unwrap();
    let e = send(
      &ready(&stored, roots),
      &format!("{origin}/v1/health"),
      "GET",
      vec![],
      None,
    )
    .await
    .unwrap_err();
    assert!(e.starts_with(CERT_REJECTED), "{e}");
  }
}
