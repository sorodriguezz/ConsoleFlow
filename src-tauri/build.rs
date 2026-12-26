use tauri_build::{AppManifest, Attributes, WindowsAttributes};

fn main() {
    // Every command of the app gets a permission of its own (`allow-…`), so the capability file is an
    // allow-list the window really is held to. The names are read from the handler itself.
    println!("cargo:rerun-if-changed=src/lib.rs");
    let commands: &'static [&'static str] = Vec::leak(registered_commands());
    let attributes = Attributes::new()
        .app_manifest(AppManifest::new().commands(commands))
        .windows_attributes(WindowsAttributes::new_without_app_manifest());
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("failed to run tauri-build: {error:#}");
    }
    app_manifest();
}

fn registered_commands() -> Vec<&'static str> {
    let source = std::fs::read_to_string("src/lib.rs").expect("src/lib.rs");
    let start = source.find("generate_handler![").expect("the command handler") + "generate_handler![".len();
    let list = &source[start..start + source[start..].find(']').expect("the end of the handler")];
    list.split(',')
        .filter_map(|path| path.trim().rsplit("::").next().map(str::trim).filter(|name| !name.is_empty()))
        .map(|name| &*Box::leak(name.to_string().into_boxed_str()))
        .collect()
}

/// Embeds the Windows application manifest (Common Controls v6) into every executable this package
/// links, the test harnesses included. `tauri_build` gives it to the app binary alone, and a test
/// executable without it does not start on Windows: the dialog plugin imports `TaskDialogIndirect`,
/// which only exists in v6. The content is tauri-build's own default. MSVC only.
fn app_manifest() {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if os != "windows" || env != "msvc" {
        return;
    }
    let out_dir = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR is set for build scripts"));
    let manifest = out_dir.join("app.manifest");
    std::fs::write(
        &manifest,
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
"#,
    )
    .expect("the manifest is written next to the other build outputs");
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
