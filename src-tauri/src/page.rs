//! Where a page of the user runs its programs: a frame of its own, empty until the window hands it the page
//! (`src/ui/Rendered.tsx`). It is sandboxed without an origin, so it cannot reach the window that holds it, and what this
//! answer allows is all it can do: nothing of any server. The orders of the app need a key that Tauri only gives to the
//! main frame. On Windows it gives it to every frame, so there this does not exist.

use tauri::http::{header, Response};

const RULES: &str = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'";

/// Without an origin there is no storage, and asking for it fails: what a page keeps lasts as long as the page.
const EMPTY: &str = r#"<!doctype html><script>
for (const name of ["localStorage", "sessionStorage"]) {
  const kept = new Map();
  Object.defineProperty(window, name, { value: {
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem: (key, value) => void kept.set(String(key), String(value)),
    removeItem: (key) => void kept.delete(String(key)),
    clear: () => kept.clear(),
    key: (at) => [...kept.keys()][at] ?? null,
    get length() { return kept.size; },
  } });
}
addEventListener("message", ({ source, data }) => {
  if (source !== parent) return;
  document.open();
  document.write(data);
  document.close();
}, { once: true });
</script>"#;

pub fn empty() -> Response<&'static [u8]> {
    let mut answer = Response::new(EMPTY.as_bytes());
    let headers = answer.headers_mut();
    headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static("text/html; charset=utf-8"));
    headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(RULES));
    answer
}
