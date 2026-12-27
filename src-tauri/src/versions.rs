//! Which is the latest version of this app and of each agent, asked where each one publishes its own.
//!
//! Only a public number is read: nothing says who asks, and nothing is downloaded or installed here. The page
//! asks for the programs that are on this computer and for no other.

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;

use crate::net;

pub const APP: &str = "app";

enum Says {
    /// `{ "version": "1.2.3" }`, as the npm registry.
    Npm,
    /// Where it sends to: `…/releases/tag/v1.2.3`. The API of GitHub says it too, but answers sixty times an hour to
    /// everybody behind one address, and any other program there uses them up.
    GitHub,
    /// A sentence with the number in it.
    Words,
}

/// OpenCode's second version is not on npm, where the first one still is. What Antigravity's own updater
/// asks is a sentence, and its list of releases is behind it.
fn source(id: &str) -> Option<(&'static str, Says)> {
    Some(match id {
        APP => ("https://github.com/sorodriguezz/ConsoleFlow/releases/latest", Says::GitHub),
        "claude" => ("https://registry.npmjs.org/@anthropic-ai/claude-code/latest", Says::Npm),
        "codex" => ("https://registry.npmjs.org/@openai/codex/latest", Says::Npm),
        "gemini" => ("https://registry.npmjs.org/@google/gemini-cli/latest", Says::Npm),
        "opencode" => ("https://github.com/anomalyco/opencode/releases/latest", Says::GitHub),
        "agy" => ("https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/", Says::Words),
        _ => return None,
    })
}

/// `1.2.3` out of what was answered, or nothing: a page that says something else is not a version.
fn number(text: &str) -> Option<String> {
    text.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|word| word.trim_matches('.'))
        .find(|word| {
            let parts: Vec<_> = word.split('.').collect();
            (2..=4).contains(&parts.len()) && parts.iter().all(|part| (1..=9).contains(&part.len()))
        })
        .map(str::to_string)
}

fn read(says: &Says, body: &str) -> Option<String> {
    let field = |name: &str| {
        let value: Value = serde_json::from_str(body).ok()?;
        number(value[name].as_str()?)
    };
    match says {
        Says::Npm => field("version"),
        Says::GitHub => number(body.split_once("/releases/tag/")?.1),
        Says::Words => number(body),
    }
}

async fn ask(id: &str) -> Option<String> {
    let (public, says) = source(id)?;
    #[cfg(not(feature = "test-bridge"))]
    let address = public;
    // The suite answers from its own machine: it asks nobody else.
    #[cfg(feature = "test-bridge")]
    let address = &{
        let _ = public;
        format!("{}/{id}", std::env::var("CONSOLEFLOW_TEST_VERSIONS").ok()?)
    };
    let url = net::parse(address).ok()?;
    let mut answer = net::client(&url).ok()?.get(url).timeout(Duration::from_secs(15)).send().await.ok()?;
    if matches!(says, Says::GitHub) {
        // The client goes nowhere it is sent to, and here being sent is the answer.
        return read(&says, answer.headers().get("location")?.to_str().ok()?);
    }
    if !answer.status().is_success() {
        return None;
    }
    let mut body = Vec::new();
    while let Some(piece) = answer.chunk().await.ok()? {
        body.extend_from_slice(&piece);
        if body.len() > 2 * 1024 * 1024 {
            return None;
        }
    }
    read(&says, &String::from_utf8_lossy(&body))
}

/// The latest of each one that answered. One that did not is not an error: it is asked another day.
pub async fn latest(ids: &[String]) -> HashMap<String, String> {
    let asked = ids.iter().map(|id| async move { Some((id.clone(), ask(id).await?)) });
    futures_util::future::join_all(asked).await.into_iter().flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_each_one_answers() {
        assert_eq!(read(&Says::Npm, r#"{"name":"x","version":"2.1.358"}"#).as_deref(), Some("2.1.358"));
        assert_eq!(read(&Says::GitHub, "https://github.com/a/b2.0/releases/tag/v0.1.2").as_deref(), Some("0.1.2"));
        let words = "Antigravity CLI auto updater is running! Stable Version: 1.6.4. Rolled out to 100%";
        assert_eq!(read(&Says::Words, words).as_deref(), Some("1.6.4"));
        for bad in [
            "",
            "https://github.com/a/b2.0/releases",
            "<html>404</html>",
            r#"{"message":"rate limit"}"#,
            r#"{"version":7}"#,
        ] {
            assert!(read(&Says::Npm, bad).is_none() && read(&Says::GitHub, bad).is_none(), "{bad}");
        }
        assert!(read(&Says::Words, "All good, 100% of it.").is_none());
    }

    #[test]
    fn every_known_agent_has_where_to_ask() {
        for one in crate::agents::KNOWN {
            assert!(net::parse(source(one.id).unwrap().0).unwrap().scheme() == "https", "{}", one.id);
        }
        assert!(source("custom:mine").is_none());
    }

    /// Asks the real ones: `cargo test versions::tests::the_real_ones -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn the_real_ones() {
        crate::install_tls();
        let ids: Vec<String> = [APP, "claude", "codex", "opencode", "agy", "gemini"].map(String::from).into();
        let found = latest(&ids).await;
        println!("{found:?}");
        assert_eq!(found.len(), ids.len());
    }
}
