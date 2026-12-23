use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct JamEnvelope {
    pub id: String,
    pub message: String,
    pub time: i64,
}

static JAM_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn jam_client() -> Result<&'static reqwest::Client, String> {
    if let Some(c) = JAM_CLIENT.get() {
        return Ok(c);
    }
    let built = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(6))
        .pool_max_idle_per_host(2)
        .http1_only()
        .user_agent("Wav-Jam/1.1.2")
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;
    let _ = JAM_CLIENT.set(built);
    JAM_CLIENT
        .get()
        .ok_or_else(|| "HTTP client init failed".to_string())
}

fn sanitize_topic(topic: &str) -> String {
    topic
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect()
}

fn sanitize_since(since: &str) -> String {
    let s: String = since
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(32)
        .collect();
    if s.is_empty() {
        "10m".to_string()
    } else {
        s
    }
}

#[tauri::command]
pub async fn jam_publish(topic: String, payload: String) -> Result<(), String> {
    let safe_topic = sanitize_topic(&topic);
    if safe_topic.is_empty() {
        return Err("Invalid room code.".to_string());
    }
    if payload.len() > 16_384 {
        return Err("Message payload too large.".to_string());
    }

    let client = jam_client()?;
    let url = format!("https://ntfy.sh/{}", safe_topic);
    let res = client
        .post(&url)
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(payload)
        .send()
        .await
        .map_err(|e| format!("Relay send failed: {}", e))?;

    if !res.status().is_success() {
        let code = res.status().as_u16();
        if code == 429 {
            return Err("Relay rate-limited (429) — thoda wait karo.".to_string());
        }
        return Err(format!("Relay HTTP {}", code));
    }

    Ok(())
}

#[tauri::command]
pub async fn jam_poll(topic: String, since: String) -> Result<Vec<JamEnvelope>, String> {
    let safe_topic = sanitize_topic(&topic);
    if safe_topic.is_empty() {
        return Err("Invalid room code.".to_string());
    }
    let safe_since = sanitize_since(&since);

    let client = jam_client()?;
    let url = format!(
        "https://ntfy.sh/{}/json?poll=1&since={}",
        safe_topic, safe_since
    );
    let res = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Relay unreachable: {}", e))?;

    if !res.status().is_success() {
        let code = res.status().as_u16();
        if code == 429 {
            return Err("Relay rate-limited (429)".to_string());
        }
        return Err(format!("Relay HTTP {}", code));
    }

    if res.content_length().unwrap_or(0) > 512_000 {
        return Err("Relay response too large.".to_string());
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("Relay read failed: {}", e))?;
    if bytes.len() > 512_000 {
        return Err("Relay response too large.".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);

    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
            if v.get("event").and_then(|e| e.as_str()) == Some("message") {
                let id = v
                    .get("id")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let message = v
                    .get("message")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let time = v.get("time").and_then(|x| x.as_i64()).unwrap_or(0);
                if !id.is_empty() && !message.is_empty() {
                    out.push(JamEnvelope { id, message, time });
                }
            }
        }
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_jam_sanitizers() {
        assert_eq!(sanitize_topic("wav_jam/WAV-1234?!"), "wav_jamWAV-1234");
        assert_eq!(sanitize_since(""), "10m");
        assert_eq!(sanitize_since("../10m&x=1"), "10mx1");
    }
}
