//! The only door to the network. Every request this app makes goes through [`Net::client`], which knows
//! whether the user asked for "Local only".
//!
//! It governs this app's own connections. What a command, an agent's program or a separate server does
//! with the network is theirs, and the app says so instead of promising an isolation it does not have.

use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use url::{Host, Url};

pub const LOCAL_ONLY: &str = "LOCAL_ONLY";

#[derive(Default)]
pub struct Net {
    local_only: AtomicBool,
}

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

impl Net {
    pub fn set_local_only(&self, on: bool) {
        self.local_only.store(on, Ordering::SeqCst);
    }
    pub fn local_only(&self) -> bool {
        self.local_only.load(Ordering::SeqCst)
    }

    /// A client for this address and only for it: redirects are not followed, so a server cannot send
    /// the request on to another.
    pub fn client(&self, url: &Url) -> Result<reqwest::Client, String> {
        let local = is_loopback(url);
        if self.local_only() && !local {
            return Err(LOCAL_ONLY.into());
        }
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(if local { 3 } else { 15 }))
            .user_agent(concat!("ConsoleFlow/", env!("CARGO_PKG_VERSION")));
        if local {
            builder = builder.no_proxy();
        }
        builder.build().map_err(|e| e.to_string())
    }
}

/// What went wrong with something brought from the network, by the name the window explains.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Failure {
    /// `local_only`, `unreachable`, `busy`, `server`…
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
        let net = Net::default();
        net.set_local_only(true);
        assert_eq!(net.client(&parse("https://api.openai.com").unwrap()).unwrap_err(), LOCAL_ONLY);
        assert!(net.client(&parse("http://127.0.0.1:1").unwrap()).is_ok());
    }
}
