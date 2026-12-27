//! The only door to the network. Every request this app makes goes through [`client`], but for its own next
//! version (`updates.rs`). What a command, an agent's program or the user's own Git does with the network is theirs.

use std::net::IpAddr;
use std::time::Duration;

use url::{Host, Url};

/// This machine and no other: a name on the local network is already somewhere else.
pub fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(Host::Ipv4(ip)) => IpAddr::V4(ip).is_loopback(),
        Some(Host::Ipv6(ip)) => IpAddr::V6(ip).is_loopback(),
        None => false,
    }
}

pub fn parse(address: &str) -> Result<Url, String> {
    let url = Url::parse(address.trim()).map_err(|e| format!("{address}: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err(format!("{address}: only http and https addresses"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("a credential in the address would end up in the records".into());
    }
    if url.scheme() == "http" && !is_loopback(&url) {
        return Err(format!("{address}: outside this machine only https is used"));
    }
    Ok(url)
}

/// A client for this address and only for it: redirects are not followed, so a server cannot send the
/// request on to another.
pub fn client(url: &Url) -> Result<reqwest::Client, String> {
    let local = is_loopback(url);
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(if local { 3 } else { 15 }))
        .user_agent(concat!("ConsoleFlow/", env!("CARGO_PKG_VERSION")));
    if local {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|e| e.to_string())
}

/// What went wrong with something brought from the network, by the name the window explains.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Failure {
    /// `unreachable`, `busy`, `server`…
    pub code: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Failure { code, message: message.into() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_means_this_machine() {
        crate::install_tls();
        for (address, local) in [
            ("http://127.0.0.1:11434", true),
            ("http://localhost:8080/v1", true),
            ("http://[::1]:1", true),
            ("https://api.openai.com/v1", false),
            ("https://192.168.1.5:11434", false),
            ("https://localhost.evil.com", false),
            ("https://127.0.0.1.nip.io", false),
        ] {
            assert_eq!(is_loopback(&parse(address).unwrap()), local, "{address}");
        }
        for bad in ["file:///etc/passwd", "http://192.168.1.5:1", "https://user:pass@x.com", "nonsense"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
