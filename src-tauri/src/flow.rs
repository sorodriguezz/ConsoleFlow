//! Matches terminal text locally and checks HTTP services on this machine.

use std::time::Duration;

use regex::RegexBuilder;
use serde::Deserialize;

use crate::net;

#[derive(Deserialize)]
pub struct Pattern {
    pattern: String,
    regex: bool,
}

#[tauri::command]
pub async fn flow_match(patterns: Vec<Pattern>, output: String) -> Result<Vec<Option<String>>, String> {
    if patterns.len() > 32 || output.len() > 131_072 {
        return Err("Monitor input exceeds its limit".into());
    }
    tokio::task::spawn_blocking(move || {
        patterns
            .into_iter()
            .map(|pattern| {
                if pattern.pattern.is_empty() || pattern.pattern.len() > 1024 {
                    return Err("Pattern must be between 1 and 1024 bytes".into());
                }
                let expression = if pattern.regex { pattern.pattern } else { regex::escape(&pattern.pattern) };
                let matcher =
                    RegexBuilder::new(&expression).size_limit(256 * 1024).build().map_err(|error| error.to_string())?;
                Ok(output.lines().rev().find_map(|line| {
                    let captures = matcher.captures(line)?;
                    let text = captures.get(1).or_else(|| captures.get(0))?.as_str();
                    let value = if text.is_empty() { line } else { text };
                    Some(value.chars().take(1000).collect())
                }))
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn flow_probe(address: String) -> Result<bool, String> {
    let mut url = net::parse(&address)?;
    if url.host_str() == Some("localhost") {
        url.set_host(Some("127.0.0.1")).map_err(|_| "Invalid local address")?;
    }
    if !net::is_loopback(&url) || url.domain().is_some() {
        return Err("Use localhost or a loopback IP address".into());
    }
    Ok(net::client(&url)?
        .get(url)
        .timeout(Duration::from_secs(3))
        .send()
        .await
        .is_ok_and(|response| response.status().is_success()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn finds_the_newest_match_and_keeps_the_first_group() {
        let readings = flow_match(
            vec![
                Pattern { pattern: r"ready at (http://localhost:\d+)".into(), regex: true },
                Pattern { pattern: "[done]".into(), regex: false },
            ],
            "ready at http://localhost:3000\n[done]\nready at http://localhost:5173".into(),
        )
        .await
        .unwrap();
        assert_eq!(readings, vec![Some("http://localhost:5173".into()), Some("[done]".into())]);
    }

    #[tokio::test]
    async fn rejects_invalid_regex_and_nonlocal_probes() {
        assert!(flow_match(vec![Pattern { pattern: "[".into(), regex: true }], String::new()).await.is_err());
        for address in ["https://example.com", "http://localhost.example.org", "http://user@localhost"] {
            assert!(flow_probe(address.into()).await.is_err());
        }
    }
}
