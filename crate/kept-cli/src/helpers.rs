//! Shared CLI helpers for terminal interaction, size parsing, and path resolution.

use anyhow::Context;
use dialoguer::Input;
use std::ffi::{OsStr, OsString};
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};

pub fn is_interactive_terminal() -> bool {
    io::stdin().is_terminal() && io::stdout().is_terminal()
}

pub fn confirm_action(description: &str) -> anyhow::Result<bool> {
    eprint!("{description} ใช่หรือไม่? [y/N]: ");
    io::stderr().flush()?;
    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    Ok(matches!(input.trim(), "y" | "Y" | "yes" | "YES"))
}

pub fn prompt_optional(prompt: &str) -> anyhow::Result<Option<String>> {
    let value: String = Input::new()
        .with_prompt(prompt)
        .allow_empty(true)
        .interact_text()?;
    Ok((!value.trim().is_empty()).then_some(value))
}

pub fn require_absolute_user_path(path: &Path, label: &str) -> anyhow::Result<()> {
    if path.is_absolute() {
        Ok(())
    } else {
        anyhow::bail!("{label} ต้องเป็น absolute path ที่ผู้ใช้ระบุ: {}", path.display())
    }
}

pub fn read_input_file(path: &Path) -> anyhow::Result<String> {
    std::fs::read_to_string(path).with_context(|| format!("Cannot read '{}'", path.display()))
}

pub fn scan_root(
    root: &Path,
    options: &kept_core::ScanOptions,
) -> anyhow::Result<kept_core::ScanIndex> {
    kept_core::scan_directory(root, options)
        .with_context(|| format!("Cannot scan directory '{}'", root.display()))
}

/// Parses a scan snapshot and migrates older schema versions.
pub fn parse_scan_snapshot(
    path: &Path,
    content: &str,
) -> anyhow::Result<kept_core::PersistentScanSnapshot> {
    serde_json::from_str(content)
        .map_err(anyhow::Error::from)
        .and_then(|snapshot| kept_core::migrate_snapshot(snapshot).map_err(anyhow::Error::msg))
        .with_context(|| format!("Invalid scan index '{}'", path.display()))
}

/// Loads the scan snapshot of `root` and returns it with its canonical root and file path.
pub fn load_scan_snapshot(
    root: &Path,
    index: Option<PathBuf>,
) -> anyhow::Result<(PathBuf, PathBuf, kept_core::PersistentScanSnapshot)> {
    let canonical_root = root
        .canonicalize()
        .with_context(|| format!("Cannot open directory '{}'", root.display()))?;
    let root_text = canonical_root.display().to_string();
    let rescan = index.as_ref().map_or_else(
        || format!("kept scan '{root_text}'"),
        |path| format!("kept scan '{root_text}' --output '{}'", path.display()),
    );
    let snapshot_path = index.map_or_else(|| existing_scan_snapshot_path(&root_text), Ok)?;
    let content = std::fs::read_to_string(&snapshot_path).with_context(|| {
        format!(
            "Cannot read index '{}' for '{root_text}'; to create one, run {rescan}",
            snapshot_path.display()
        )
    })?;
    let snapshot = parse_scan_snapshot(&snapshot_path, &content)?;
    // NOTE-001: แผนลบไฟล์ซ้ำสร้างจาก root ชั้นใน ต้องตรวจทั้งสองชั้น ไม่งั้นอาจแก้ไฟล์ผิดโฟลเดอร์
    for owner in [&snapshot.root, &snapshot.index.root] {
        if *owner != root_text {
            anyhow::bail!(
                "Index '{}' belongs to '{owner}', not '{root_text}'; to index this directory, run {rescan}",
                snapshot_path.display()
            );
        }
    }
    Ok((canonical_root, snapshot_path, snapshot))
}

/// Directory for scan state, chosen from the platform's own variables.
fn scan_state_root(
    windows: bool,
    variable: impl Fn(&str) -> Option<OsString>,
    home: Option<PathBuf>,
) -> Option<PathBuf> {
    let absolute = |name: &str| {
        variable(name)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };
    absolute("XDG_STATE_HOME")
        .or_else(|| windows.then(|| absolute("LOCALAPPDATA")).flatten())
        .or_else(|| home.map(|home| home.join(".local").join("state")))
}

/// Path where a scan of `root` is written.
pub fn default_scan_snapshot_path(root: &str) -> anyhow::Result<PathBuf> {
    // NOTE-002: ห้ามถอยไปใช้โฟลเดอร์ temp เพราะระบบลบ index ทิ้งเองได้
    let state_root =
        scan_state_root(cfg!(windows), |name| std::env::var_os(name), std::env::home_dir())
            .context(
                "Cannot find a directory for scan indexes; to choose one, set XDG_STATE_HOME",
            )?;
    let key = kept_core::context::ContextRegistry::sha256_hex(root.as_bytes());
    Ok(state_root
        .join("kept")
        .join("scans")
        .join(format!("{key}.json")))
}

/// Path of the existing scan of `root`, including one written by an older version.
pub fn existing_scan_snapshot_path(root: &str) -> anyhow::Result<PathBuf> {
    let current = default_scan_snapshot_path(root)?;
    let legacy = legacy_scan_snapshot_path(root);
    Ok(if !current.is_file() && legacy.is_file() {
        legacy
    } else {
        current
    })
}

// NOTE-003: ตำแหน่งและชื่อไฟล์ของ kept <= 0.4.0 ใช้อ่านอย่างเดียว การสแกนครั้งถัดไปจะเขียนที่ใหม่
fn legacy_scan_snapshot_path(root: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};

    let state_root = std::env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/state")))
        .unwrap_or_else(std::env::temp_dir);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hasher);
    state_root
        .join("kept")
        .join("scans")
        .join(format!("{:016x}.json", hasher.finish()))
}

// NOTE-004: Windows ไม่มี nano ติดมากับเครื่อง และ editor_is_available เทียบชื่อไฟล์เต็มจึงต้องมี .exe
pub const DEFAULT_EDITOR: &str = if cfg!(windows) { "notepad.exe" } else { "nano" };

pub fn resolve_config_editor(explicit_editor: Option<OsString>) -> OsString {
    explicit_editor
        .or_else(|| std::env::var_os("KEPT_EDITOR"))
        .unwrap_or_else(|| OsString::from(DEFAULT_EDITOR))
}

pub fn editor_is_available(editor: &OsStr) -> bool {
    let editor_path = Path::new(editor);
    if editor_path.is_absolute() || editor_path.components().count() > 1 {
        return editor_path.is_file();
    }
    std::env::var_os("PATH").is_some_and(|path| {
        std::env::split_paths(&path).any(|directory| directory.join(editor_path).is_file())
    })
}

pub fn parse_human_size(value: &str) -> anyhow::Result<u64> {
    let value = value.trim();
    if value.is_empty() {
        anyhow::bail!("ขนาดไฟล์ต้องไม่ว่าง");
    }
    let lower = value.to_lowercase();
    if let Some(number) = lower.strip_suffix("gb").or_else(|| lower.strip_suffix('g')) {
        return parse_size_multiplier(number, 1024 * 1024 * 1024);
    }
    if let Some(number) = lower.strip_suffix("mb").or_else(|| lower.strip_suffix('m')) {
        return parse_size_multiplier(number, 1024 * 1024);
    }
    if let Some(number) = lower.strip_suffix("kb").or_else(|| lower.strip_suffix('k')) {
        return parse_size_multiplier(number, 1024);
    }
    if let Some(number) = lower.strip_suffix('b') {
        return parse_size_multiplier(number, 1);
    }
    value
        .parse::<u64>()
        .map_err(|_| anyhow::anyhow!("ขนาดไฟล์ไม่ถูกต้อง '{value}'; ใช้เช่น 10mb, 512kb หรือจำนวน bytes"))
}

fn parse_size_multiplier(value: &str, multiplier: u64) -> anyhow::Result<u64> {
    let base = value
        .trim()
        .parse::<u64>()
        .map_err(|_| anyhow::anyhow!("ตัวเลขขนาดไฟล์ไม่ถูกต้อง '{value}'"))?;
    Ok(base.saturating_mul(multiplier))
}

pub fn parse_boolean(value: &str, field: &str) -> anyhow::Result<bool> {
    value
        .parse::<bool>()
        .map_err(|_| anyhow::anyhow!("{field} ต้องเป็น true หรือ false"))
}

pub fn parse_usize(value: &str, field: &str) -> anyhow::Result<usize> {
    value
        .parse::<usize>()
        .map_err(|_| anyhow::anyhow!("{field} ต้องเป็น integer ตั้งแต่ 0"))
}

pub fn parse_string_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_owned)
        .collect()
}

pub fn parse_map_field<'a>(field: &'a str, prefix: &str) -> anyhow::Result<&'a str> {
    field
        .strip_prefix(prefix)
        .filter(|key| !key.trim().is_empty())
        .ok_or_else(|| anyhow::anyhow!("field ต้องอยู่ในรูปแบบ {prefix}<name>"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state_root(
        windows: bool,
        variables: &[(&str, &str)],
        home: Option<&str>,
    ) -> Option<PathBuf> {
        scan_state_root(
            windows,
            |name| {
                variables
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| OsString::from(value))
            },
            home.map(PathBuf::from),
        )
    }

    #[test]
    fn scan_state_never_falls_back_to_a_temporary_directory() {
        // NOTE-005: ใช้ path จริงของเครื่องที่รันเทสต์ เพราะ is_absolute ต่างกันตามระบบ
        let absolute = std::env::current_dir().expect("current directory must exist");
        let absolute = absolute.to_str().expect("current directory must be UTF-8");
        let local = [("LOCALAPPDATA", absolute)];

        assert_eq!(state_root(true, &local, Some("home")), Some(PathBuf::from(absolute)));
        assert_eq!(
            state_root(false, &local, Some("home")),
            Some(PathBuf::from("home").join(".local").join("state"))
        );
        assert_eq!(
            state_root(true, &[("XDG_STATE_HOME", absolute)], None),
            Some(PathBuf::from(absolute))
        );
        assert_eq!(state_root(true, &[("XDG_STATE_HOME", "relative")], None), None);
    }

    #[test]
    fn scan_snapshot_name_is_stable() {
        let path = default_scan_snapshot_path("/work").expect("state directory must resolve");
        assert_eq!(
            path.file_name().and_then(OsStr::to_str),
            Some("0c9a453fad615c83c57d57c2b2be05fa938f0791d7624db43827a033227bf78b.json")
        );
    }
}
