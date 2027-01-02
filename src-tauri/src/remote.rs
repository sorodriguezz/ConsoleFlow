//! The terminals that are shared with a phone. A single listener, that somebody starts each time.
use crate::{secrets, term::Terminals};
use consoleflow_remote::{Choice, Device, Event, Screen, Server, Words};
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, sync::Arc};
use tauri::{ipc::Channel, State};
use tokio::sync::Mutex;

/// The ones that fit in what Windows keeps of each thing.
const MOST: usize = 10;

#[derive(Default)]
pub struct Remote {
    server: Mutex<Option<Server>>,
    /// One change of the devices at a time.
    changes: Mutex<()>,
}

#[derive(Serialize)]
pub struct Status {
    address: String,
    fingerprint: String,
}
/// A phone that may come in, as it is kept in the keychain. In the database, whoever writes there could add one.
#[derive(Serialize, Deserialize)]
struct Kept {
    name: String,
    key: String,
}
#[derive(Serialize)]
pub struct Phone {
    name: String,
    fingerprint: String,
}
#[derive(Serialize)]
pub struct Address {
    ip: String,
    kind: &'static str,
}

fn kept() -> Result<Vec<Kept>, String> {
    match secrets::ssh_devices()? {
        Some(data) => serde_json::from_slice(&data).map_err(|e| e.to_string()),
        None => Ok(Vec::new()),
    }
}
fn devices(all: &[Kept]) -> Vec<Device> {
    let read =
        |one: &Kept| consoleflow_remote::phone_key(&one.key).ok().map(|key| Device { name: one.name.clone(), key });
    all.iter().filter_map(read).collect()
}
fn phones(all: &[Device]) -> Vec<Phone> {
    let show = |one: &Device| Phone { name: one.name.clone(), fingerprint: consoleflow_remote::fingerprint(&one.key) };
    all.iter().map(show).collect()
}
/// What is kept changes, and the server that is running hears of it.
async fn change(
    remote: &Remote,
    how: impl FnOnce(&mut Vec<Kept>) -> Result<(), String> + Send + 'static,
) -> Result<Vec<Phone>, String> {
    // The keychain may be asking the user. Meanwhile the server can still be stopped, and a phone sent away.
    let _one = remote.changes.lock().await;
    let work = move || {
        let mut all = kept()?;
        how(&mut all)?;
        secrets::keep_ssh_devices(&serde_json::to_vec(&all).map_err(|e| e.to_string())?)?;
        Ok::<_, String>(devices(&all))
    };
    let now = tokio::task::spawn_blocking(work).await.map_err(|e| e.to_string())??;
    let shown = phones(&now);
    if let Some(server) = remote.server.lock().await.as_ref() {
        server.devices(now);
    }
    Ok(shown)
}

#[tauri::command]
pub async fn remote_devices() -> Result<Vec<Phone>, String> {
    tokio::task::spawn_blocking(|| Ok(phones(&devices(&kept()?)))).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn remote_device_add(remote: State<'_, Remote>, name: String, key: String) -> Result<Vec<Phone>, String> {
    let name: String = name.chars().filter(|c| !c.is_control()).take(40).collect::<String>().trim().into();
    if name.is_empty() {
        return Err("Name the device.".into());
    }
    let key = consoleflow_remote::phone_key(&key)?;
    change(&remote, move |all| {
        if all.len() >= MOST {
            return Err("Too many devices.".into());
        }
        if all.iter().any(|one| one.name == name) {
            return Err("There is one with that name.".into());
        }
        if devices(all).iter().any(|one| one.key.key_data() == key.key_data()) {
            return Err("That key is already there.".into());
        }
        // Without the comment that came with it, which may be a name or an address.
        let key =
            consoleflow_remote::PublicKey::from(key.key_data().clone()).to_openssh().map_err(|e| e.to_string())?;
        all.push(Kept { name, key });
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn remote_device_remove(remote: State<'_, Remote>, name: String) -> Result<Vec<Phone>, String> {
    change(&remote, move |all| {
        all.retain(|one| one.name != name);
        Ok(())
    })
    .await
}

/// Where this computer can be reached without going out to the Internet.
#[tauri::command]
pub async fn remote_addresses() -> Result<Vec<Address>, String> {
    let all = tokio::task::spawn_blocking(if_addrs::get_if_addrs).await.map_err(|e| e.to_string())?;
    let mut found: Vec<Address> = Vec::new();
    for one in all.map_err(|e| e.to_string())? {
        let IpAddr::V4(ip) = one.ip() else { continue };
        if !consoleflow_remote::allowed(ip) || found.iter().any(|other| other.ip == ip.to_string()) {
            continue;
        }
        found.push(Address { ip: ip.to_string(), kind: kind(&one.name, ip) });
    }
    Ok(found)
}
fn kind(name: &str, ip: std::net::Ipv4Addr) -> &'static str {
    let name = name.to_lowercase();
    if ip.is_loopback() {
        "self"
    } else if ip.octets()[0] == 100 || name.contains("tailscale") {
        "tailscale"
    } else if ["utun", "tun", "wg", "ppp", "wireguard", "zt"].iter().any(|one| name.starts_with(one)) {
        "vpn"
    } else if ["bridge", "docker", "br-", "veth", "vmnet", "vethernet", "virbr"].iter().any(|one| name.starts_with(one))
    {
        "virtual"
    } else {
        "local"
    }
}

#[tauri::command]
pub async fn remote_start(
    remote: State<'_, Remote>,
    terminals: State<'_, Arc<Terminals>>,
    ip: String,
    port: u16,
    until: u64,
    choices: Vec<Choice>,
    words: Words,
    events: Channel<Event>,
) -> Result<Status, String> {
    let mut current = remote.server.lock().await;
    if current.is_some() {
        return Err("SSH already running.".into());
    }
    let addr = consoleflow_remote::address(ip.parse().map_err(|_| "Invalid IPv4.")?, port)?;
    let shares = choices.into_iter().map(|one| terminals.share(one)).collect::<Result<Vec<_>, _>>()?;
    let ours = || Ok::<_, String>((secrets::ssh_host()?, devices(&kept()?)));
    let (host, devices) = tokio::task::spawn_blocking(ours).await.map_err(|e| e.to_string())??;
    let report = Box::new(move |event| {
        let _ = events.send(event);
    });
    let server = Server::start(addr, host, devices, shares, until, words, report).await?;
    let info = Status { address: server.address.to_string(), fingerprint: server.fingerprint.clone() };
    *current = Some(server);
    Ok(info)
}

#[tauri::command]
pub async fn remote_stop(remote: State<'_, Remote>) -> Result<(), String> {
    let mut current = remote.server.lock().await;
    if let Some(server) = current.take() {
        server.stop().await
    }
    Ok(())
}
#[tauri::command]
pub async fn remote_renew(remote: State<'_, Remote>, until: u64) -> Result<(), String> {
    if let Some(server) = remote.server.lock().await.as_ref() {
        server.renew(until)
    }
    Ok(())
}
#[tauri::command]
pub async fn remote_kick(remote: State<'_, Remote>, name: String) -> Result<(), String> {
    if let Some(server) = remote.server.lock().await.as_ref() {
        server.kick(&name)
    }
    Ok(())
}
#[tauri::command]
pub async fn remote_frame(remote: State<'_, Remote>, ticket: String, screen: Screen) -> Result<(), String> {
    if let Some(server) = remote.server.lock().await.as_ref() {
        server.frame(&ticket, screen)
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_says_what_it_is() {
        for (name, ip, is) in [
            ("lo0", "127.0.0.1", "self"),
            ("en0", "192.168.1.4", "local"),
            ("utun4", "100.90.1.2", "tailscale"),
            ("utun5", "10.77.0.2", "vpn"),
            ("bridge100", "192.168.64.1", "virtual"),
            ("Wi-Fi", "10.0.0.4", "local"),
        ] {
            assert_eq!(kind(name, ip.parse().unwrap()), is, "{name}");
        }
    }
}
