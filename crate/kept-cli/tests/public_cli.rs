//! End-to-end tests of the public `kept` commands, run against the real binary.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{Value, json};
use tempfile::TempDir;

struct Run {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

impl Run {
    #[track_caller]
    fn ok(self) -> String {
        assert_eq!(self.code, Some(0), "stderr: {}", self.stderr);
        self.stdout
    }

    #[track_caller]
    fn json(self) -> Value {
        // NOTE-001: parse stdout ทั้งก้อน เพราะข้อความที่ต่อท้าย JSON ทำให้ผู้รับปลายทางอ่านไม่ได้
        let stdout = self.ok();
        serde_json::from_str(&stdout).unwrap_or_else(|error| panic!("{error}: {stdout}"))
    }

    #[track_caller]
    fn fails(self) -> String {
        assert_eq!(self.code, Some(1), "stdout: {}", self.stdout);
        self.stderr
    }
}

/// Temporary directory with its own config and state, so tests never touch the user's files.
struct Sandbox {
    directory: TempDir,
}

impl Sandbox {
    fn new() -> Self {
        let directory = tempfile::tempdir().expect("temporary directory must be created");
        if cfg!(windows) {
            fs::write(directory.path().join("mock_editor.cmd"), "@exit 0\n")
                .expect("mock editor must be written");
        }
        Self { directory }
    }

    fn with_config() -> Self {
        let sandbox = Self::new();
        sandbox.kept(&["setup"]).ok();
        sandbox
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.directory.path().join(relative)
    }

    fn text(&self, relative: &str) -> String {
        text(&self.path(relative))
    }

    fn write(&self, relative: &str, content: &str) -> PathBuf {
        let path = self.path(relative);
        fs::create_dir_all(path.parent().expect("file must have a parent"))
            .expect("parent directory must be created");
        fs::write(&path, content).expect("fixture must be written");
        path
    }

    fn config_file(&self) -> PathBuf {
        self.path("config-home").join("kept").join("config.yaml")
    }

    fn command(&self, arguments: &[&str]) -> Command {
        let config_home = self.path("config-home");
        // NOTE-002: ใช้ editor ที่จบทันที เพื่อพิสูจน์ `config edit` โดยไม่เปิด editor จริง
        let editor = if cfg!(windows) {
            self.path("mock_editor.cmd")
        } else {
            PathBuf::from("/bin/true")
        };
        let mut command = Command::new(env!("CARGO_BIN_EXE_kept"));
        command
            .args(arguments)
            .env("XDG_CONFIG_HOME", &config_home)
            .env("APPDATA", &config_home)
            .env("XDG_STATE_HOME", self.path("state"))
            .env("KEPT_EDITOR", editor)
            .env("NO_COLOR", "1")
            .stdin(Stdio::null());
        command
    }

    fn kept(&self, arguments: &[&str]) -> Run {
        run(&mut self.command(arguments))
    }

    /// Imports a registry with one group, `product_terms`, and returns its path.
    fn registry(&self) -> String {
        let csv = self.write("keywords.csv", "id,aliases\nreport,report|รายงาน\n");
        let registry = self.text("registry.json");
        self.kept(&[
            "registry",
            "import",
            "--csv",
            &text(&csv),
            "--group-id",
            "product_terms",
            "--group-name",
            "Product terms",
            "--output",
            &registry,
        ])
        .ok();
        registry
    }
}

fn run(command: &mut Command) -> Run {
    let output = command.output().expect("kept must start");
    Run {
        code: output.status.code(),
        stdout: String::from_utf8(output.stdout).expect("stdout must be UTF-8"),
        stderr: String::from_utf8(output.stderr).expect("stderr must be UTF-8"),
    }
}

fn text(path: &Path) -> String {
    path.to_str().expect("path must be UTF-8").to_string()
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn paths(records: &Value) -> Vec<String> {
    records
        .as_array()
        .expect("records must be an array")
        .iter()
        .map(|record| {
            record["path"]
                .as_str()
                .expect("record must have a path")
                .replace('\\', "/")
        })
        .collect()
}

#[track_caller]
fn assert_contains(output: &str, expected: &[&str]) {
    for value in expected {
        assert!(output.contains(value), "missing {value:?} in: {output}");
    }
}

#[track_caller]
fn assert_lacks(output: &str, unexpected: &str) {
    assert!(!output.contains(unexpected), "unexpected {unexpected:?} in: {output}");
}

#[test]
fn help_surface_has_only_user_facing_public_commands() {
    let sandbox = Sandbox::new();
    let help = sandbox.kept(&["--help"]).ok();
    assert_contains(
        &help,
        &[
            "scan",
            "find",
            "search",
            "group",
            "setup",
            "config",
            "doctor",
            "review",
            "duplicates",
            "terminal",
        ],
    );
    assert_lacks(&help, "NOTE-001");
    assert_lacks(&help, "\n  policy");

    for command in [
        "scan",
        "find",
        "search",
        "setup",
        "config",
        "config fields",
        "config defaults",
        "config defaults set",
        "config profile",
        "config profile set",
        "config scope",
        "config scope setting",
        "config edit",
        "group",
        "group types",
        "group field",
        "group field add",
        "doctor",
        "review",
        "duplicates",
        "terminal",
        "terminal run",
        "terminal render",
    ] {
        let arguments: Vec<_> = command.split(' ').chain(["--help"]).collect();
        assert_contains(&sandbox.kept(&arguments).ok(), &["Usage: kept"]);
    }
}

#[test]
fn setup_config_doctor_and_fix_use_one_user_owned_config() {
    let sandbox = Sandbox::with_config();
    let config = sandbox.config_file();
    let original = read(&config);
    sandbox.kept(&["setup"]).ok();
    assert_eq!(read(&config), original);

    assert_contains(
        &sandbox.kept(&["config"]).ok(),
        &[&text(&config), "Profiles:", "Scopes:", "kept config profile list"],
    );
    assert_contains(
        &sandbox.kept(&["config", "fields"]).ok(),
        &["Default value", "case", "preserve", "shortcuts.<token>"],
    );
    sandbox.kept(&["config", "edit"]).ok();
    assert_contains(
        &sandbox.kept(&["doctor"]).ok(),
        &["OK CONFIG_VALID", "OK CONFIG_EDITOR_AVAILABLE"],
    );

    let invalid = "version: [broken\n";
    fs::write(&config, invalid).expect("config must be overwritten");
    let doctor = sandbox.kept(&["doctor"]);
    assert_contains(&doctor.stdout, &["CONFIG_INVALID"]);
    doctor.fails();

    assert_contains(&sandbox.kept(&["doctor", "--fix"]).ok(), &["Repaired config"]);
    assert_eq!(read(&config.with_file_name("config.yaml.invalid.bak")), invalid);
}

#[test]
fn config_profile_lifecycle_writes_only_user_owned_config() {
    let sandbox = Sandbox::with_config();
    let config = sandbox.config_file();
    assert_contains(&sandbox.kept(&["config", "profile", "list"]).ok(), &["generic"]);

    sandbox.kept(&["config", "profile", "add", "invoices"]).ok();
    assert_contains(&read(&config), &["invoices"]);
    sandbox
        .kept(&["config", "profile", "set", "invoices", "case", "lower"])
        .ok();
    assert_contains(
        &sandbox
            .kept(&["config", "profile", "show", "invoices"])
            .ok(),
        &["case: lower"],
    );

    sandbox
        .kept(&["config", "profile", "unset", "invoices", "case"])
        .ok();
    assert_lacks(&read(&config), "case: lower");
    sandbox
        .kept(&["config", "profile", "remove", "invoices"])
        .ok();
    assert_lacks(&read(&config), "invoices");
}

#[test]
fn config_profile_set_supports_catalog_fields_without_yaml_editing() {
    let sandbox = Sandbox::with_config();
    sandbox
        .kept(&["config", "profile", "add", "catalog-test"])
        .ok();
    for (field, value) in [
        ("separator", "kebab"),
        ("extensions", "pdf,docx"),
        ("numbers.maxDigitsPerToken", "6"),
        ("shortcuts.rpt", "report"),
        ("aliases.qtr", "quarter"),
        ("variables.project", "kept"),
        ("prefix.required", "{{project}}"),
        ("similarity.name.threshold", "0.85"),
        ("similarity.name.caseSensitive", "true"),
    ] {
        sandbox
            .kept(&["config", "profile", "set", "catalog-test", field, value])
            .ok();
    }
    let show = ["config", "profile", "show", "catalog-test"];
    assert_contains(
        &sandbox.kept(&show).ok(),
        &[
            "separator: kebab",
            "pdf",
            "maxDigitsPerToken: 6",
            "rpt: report",
            "qtr: quarter",
            "project: kept",
            "threshold: 0.85",
            "caseSensitive: true",
        ],
    );

    sandbox
        .kept(&["config", "profile", "unset", "catalog-test", "shortcuts.rpt"])
        .ok();
    assert_lacks(&sandbox.kept(&show).ok(), "rpt: report");
}

#[test]
fn config_defaults_show_set_and_unset_without_yaml_editing() {
    let sandbox = Sandbox::with_config();
    let show = ["config", "defaults", "show"];
    assert_contains(&sandbox.kept(&show).ok(), &["case: preserve"]);
    sandbox
        .kept(&["config", "defaults", "set", "separator", "kebab"])
        .ok();
    assert_contains(&sandbox.kept(&show).ok(), &["separator: kebab"]);
    sandbox
        .kept(&["config", "defaults", "unset", "separator"])
        .ok();
    assert_lacks(&sandbox.kept(&show).ok(), "separator: kebab");
}

#[test]
fn config_scope_lifecycle_uses_absolute_user_selected_paths() {
    let sandbox = Sandbox::with_config();
    let root = sandbox.text("workspace");
    fs::create_dir(&root).expect("workspace must be created");
    let scope = |arguments: &[&str]| {
        let arguments: Vec<_> = ["config", "scope"]
            .iter()
            .chain(arguments)
            .copied()
            .collect();
        sandbox.kept(&arguments).ok()
    };
    sandbox.kept(&["config", "profile", "add", "invoices"]).ok();
    scope(&["add", "invoices", &root, "--priority", "50"]);
    assert_contains(&scope(&["list"]), &[&root, "50"]);

    scope(&["set", &root, "--priority", "200"]);
    assert_contains(&scope(&["show", &root]), &["priority: 200"]);

    let exception = text(&Path::new(&root).join("generated"));
    scope(&["exception", "add", &root, &exception]);
    assert_contains(&scope(&["show", &root]), &[&exception]);
    scope(&["exception", "remove", &root, &exception]);
    assert_lacks(&scope(&["show", &root]), &exception);

    scope(&["remove", &root]);
    assert_lacks(&scope(&["list"]), &root);
}

#[test]
fn config_scope_setting_overrides_one_folder_without_new_profile() {
    let sandbox = Sandbox::with_config();
    let root = sandbox.text("workspace");
    fs::create_dir(&root).expect("workspace must be created");
    sandbox
        .kept(&["config", "scope", "add", "reports", &root])
        .ok();
    let show = ["config", "scope", "show", &root];
    let setting = ["config", "scope", "setting"];
    sandbox
        .kept(&[&setting[..], &["set", &root, "separator", "snake"]].concat())
        .ok();
    assert_contains(&sandbox.kept(&show).ok(), &["separator: snake"]);
    sandbox
        .kept(&[&setting[..], &["unset", &root, "separator"]].concat())
        .ok();
    assert_lacks(&sandbox.kept(&show).ok(), "separator: snake");
}

#[test]
fn scan_find_review_and_duplicates_share_a_persisted_index() {
    let sandbox = Sandbox::new();
    for (name, content) in [
        ("Q1_Report.pdf", "report"),
        ("duplicate-left.txt", "same"),
        ("duplicate-right.txt", "same"),
        ("archive/notes.txt", "notes"),
        (".hidden.txt", "hidden"),
    ] {
        sandbox.write(&format!("workspace/{name}"), content);
    }
    let root = sandbox.text("workspace");
    let snapshot = sandbox.text("workspace-index.json");
    // NOTE-003: scope เทียบกับ root ที่ kept บันทึก บน macOS โฟลเดอร์ temp เป็น symlink จึงต้องใช้ path จริง
    let scope_root = if cfg!(windows) {
        root.clone()
    } else {
        text(
            &sandbox
                .path("workspace")
                .canonicalize()
                .expect("workspace must exist"),
        )
    };
    sandbox.write(
        "config-home/kept/config.yaml",
        &format!(
            "version: 1
defaults:
  naming: {{}}
profiles:
  reports:
    naming:
      case: lower
      separator: kebab
      extensions: [pdf]
scopes:
  - path: {}
    profile: reports
    recursive: true
    priority: 100
",
            json!(scope_root)
        ),
    );

    assert_eq!(sandbox.kept(&["scan", &root, "--json"]).json()["fileCount"], 4);
    let scan = ["scan", &root, "--include-hidden", "--output", &snapshot, "--json"];
    assert_eq!(sandbox.kept(&scan).json()["fileCount"], 5);

    let find = ["find", &root, "--type", "pdf", "--index", &snapshot, "--json"];
    assert_eq!(paths(&sandbox.kept(&find).json()), ["Q1_Report.pdf"]);
    let find = ["find", &root, "--name", "Report", "--json"];
    assert_eq!(paths(&sandbox.kept(&find).json()), ["Q1_Report.pdf"]);
    let find = [
        "find",
        &root,
        "--path",
        "archive",
        "--min-size",
        "1b",
        "--max-size",
        "100b",
        "--after",
        "0",
        "--before",
        "4102444800",
        "--json",
    ];
    assert_eq!(paths(&sandbox.kept(&find).json()), ["archive/notes.txt"]);

    sandbox.kept(&["review", &root]).ok();
    let review = sandbox.kept(&["review", &root, "--index", &snapshot]).ok();
    assert_contains(&review, &["Naming policy: 1 finding(s)", "proposed: q1-report.pdf"]);
    assert_lacks(&review, "rename applied");

    assert_contains(&sandbox.kept(&["duplicates", &root]).ok(), &["same_content"]);
    let report = sandbox
        .kept(&["duplicates", &root, "--index", &snapshot, "--json"])
        .json();
    let groups = report["groups"]
        .as_array()
        .expect("groups must be an array");
    assert!(groups.iter().any(|group| {
        let mut items: Vec<_> = group["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        items.sort_unstable();
        items == ["duplicate-left.txt", "duplicate-right.txt"]
    }));

    let plan = sandbox.path("workspace").join("kept-duplicate-plan.json");
    for index in [&[][..], &["--index", &snapshot]] {
        let export = ["duplicates", &root, "--action", "export-plan", "--yes"];
        sandbox.kept(&[&export[..], index].concat()).ok();
        fs::remove_file(&plan).expect("export must write the plan");
    }
}

#[test]
fn json_actions_print_one_parseable_document() {
    for command in [&["duplicates"][..], &["fs", "duplicates", "scan"]] {
        let sandbox = Sandbox::new();
        let files = ["left.txt", "right.txt"]
            .map(|name| sandbox.write(&format!("workspace/{name}"), "same content"));
        let root = sandbox.text("workspace");
        sandbox.kept(&["scan", &root, "--json"]).ok();

        for (action, key) in [
            ("simulate", "simulation"),
            ("export-plan", "outputPath"),
            ("trash", "journalPath"),
            ("rollback", "restoredCount"),
        ] {
            let arguments = [command, &[&root, "--json", "--action", action, "--yes"]].concat();
            let payload = sandbox.kept(&arguments).json();
            assert!(payload["groups"].is_array(), "{action}: {payload}");
            assert!(!payload["actionResult"][key].is_null(), "{action}: {payload}");
        }
        assert!(files.iter().all(|file| file.is_file()));
    }
}

#[test]
fn closed_output_pipe_does_not_panic() {
    let sandbox = Sandbox::with_config();
    for command in [&["setup"][..], &["config", "fields"], &["completion", "bash"]] {
        let (reader, writer) = std::io::pipe().expect("pipe must be created");
        drop(reader);
        let result = run(sandbox.command(command).stdout(writer));
        assert_lacks(&result.stderr, "panicked");
        result.ok();
    }
}

#[test]
fn missing_path_errors_name_the_path() {
    let sandbox = Sandbox::new();
    let missing = sandbox.text("missing-input");
    let output = sandbox.text("output.json");
    for command in [
        &["scan", &missing][..],
        &["find", &missing],
        &["find", &missing, "--query", "ext:md"],
        &["review", &missing],
        &["duplicates", &missing],
        &["search", &missing, "report"],
        &["group", "list", &missing],
        &["registry", "analyze", "--path", &missing],
        &[
            "registry",
            "import",
            "--csv",
            &missing,
            "--group-id",
            "g",
            "--group-name",
            "G",
            "--output",
            &output,
        ],
        &["fs", "index", &missing, "--output", &output],
        &["fs", "treemap", &missing],
        &["fs", "filter", &missing],
        &["fs", "duplicates", "scan", &missing],
        &["terminal", "render", &missing],
    ] {
        assert_contains(&sandbox.kept(command).fails(), &["missing-input"]);
    }
}

#[test]
fn explicit_index_is_checked_before_use() {
    let sandbox = Sandbox::new();
    for folder in ["workspace", "other"] {
        for name in ["left.txt", "right.txt"] {
            sandbox.write(&format!("{folder}/{name}"), "same content");
        }
    }
    let (root, other) = (sandbox.text("workspace"), sandbox.text("other"));
    let index = sandbox.text("index.json");
    sandbox
        .kept(&["scan", &root, "--output", &index, "--json"])
        .ok();

    let typo = sandbox.text("typo.json");
    assert_contains(
        &sandbox.kept(&["find", &root, "--index", &typo]).fails(),
        &[&format!("--output '{typo}'")],
    );
    // NOTE-004: simulate ไม่แก้ไฟล์ จึงต้องรันใน pipeline ได้โดยไม่ใส่ --yes
    let simulate = ["duplicates", &root, "--index", &index, "--json", "--action", "simulate"];
    assert!(sandbox.kept(&simulate).json()["actionResult"]["simulation"].is_object());

    // NOTE-005: index รุ่น 1.1.0 ไม่มี rootFingerprint ต้องแปลงแล้วใช้ต่อได้ทั้ง find และ scan
    let mut snapshot: Value =
        serde_json::from_str(&read(Path::new(&index))).expect("index must be JSON");
    let mut legacy = snapshot.clone();
    legacy
        .as_object_mut()
        .expect("index must be an object")
        .remove("rootFingerprint");
    legacy["schemaVersion"] = json!("1.1.0");
    sandbox.write("index.json", &legacy.to_string());
    sandbox
        .kept(&["find", &root, "--index", &index, "--json"])
        .json();
    sandbox
        .kept(&["scan", &root, "--output", &index, "--json"])
        .json();

    // NOTE-006: index ที่ข้างในชี้ไปโฟลเดอร์อื่น ห้ามใช้แก้ไฟล์ของโฟลเดอร์นั้น
    snapshot["index"]["root"] = json!(other);
    sandbox.write("index.json", &snapshot.to_string());
    let trash = ["duplicates", &root, "--index", &index, "--action", "trash", "--yes"];
    assert_contains(&sandbox.kept(&trash).fails(), &[&other]);
    assert!(sandbox.path("other/left.txt").is_file() && sandbox.path("other/right.txt").is_file());
}

#[test]
fn scan_index_has_a_stable_name_and_explicit_output_needs_no_home() {
    let sandbox = Sandbox::new();
    sandbox.write("workspace/note.md", "note");
    let root = sandbox.text("workspace");
    let scan = sandbox.kept(&["scan", &root, "--json"]).json();
    let index = Path::new(
        scan["indexPath"]
            .as_str()
            .expect("scan must report the index"),
    );
    assert!(index.starts_with(sandbox.path("state")));
    assert_eq!(index.file_stem().map(|stem| stem.len()), Some(64));
    assert_eq!(paths(&sandbox.kept(&["find", &root, "--json"]).json()), ["note.md"]);

    let mut command = sandbox.command(&["scan", &root, "--output", &sandbox.text("out.json")]);
    for name in ["XDG_STATE_HOME", "HOME", "LOCALAPPDATA", "TMPDIR"] {
        command.env_remove(name);
    }
    run(&mut command).ok();
}

#[test]
fn registry_group_lifecycle_explains_types_and_preserves_order() {
    let sandbox = Sandbox::new();
    let registry = sandbox.registry();
    assert_contains(&sandbox.kept(&["group", "types"]).ok(), &["string", "array", "boolean"]);

    let list = ["group", "list", &registry];
    let describe = |action, name, description| {
        sandbox
            .kept(&[
                "group",
                action,
                &registry,
                "finance_terms",
                "--name",
                name,
                "--description",
                description,
            ])
            .ok();
    };
    describe("add", "Finance terms", "ศัพท์การเงิน");
    describe("set", "Finance vocabulary", "คำศัพท์บัญชี");
    assert_contains(
        &sandbox.kept(&list).ok(),
        &["product_terms", "finance_terms", "Finance vocabulary"],
    );

    sandbox
        .kept(&["group", "move", &registry, "finance_terms", "--before", "product_terms"])
        .ok();
    let listed = sandbox.kept(&list).ok();
    assert!(listed.find("finance_terms") < listed.find("product_terms"), "{listed}");

    sandbox
        .kept(&["group", "remove", &registry, "finance_terms"])
        .ok();
    assert_lacks(&sandbox.kept(&list).ok(), "finance_terms");
}

#[test]
fn registry_group_field_schema_lifecycle_uses_supported_types() {
    let sandbox = Sandbox::new();
    let registry = sandbox.registry();
    sandbox
        .kept(&["group", "add", &registry, "finance", "--name", "Finance"])
        .ok();
    sandbox
        .kept(&[
            "group",
            "field",
            "add",
            &registry,
            "finance",
            "currency",
            "enum",
            "--values",
            "THB,USD",
            "--required",
        ])
        .ok();
    let list = ["group", "field", "list", &registry, "finance"];
    assert_contains(&sandbox.kept(&list).ok(), &["currency", "enum", "THB,USD"]);
    sandbox
        .kept(&["group", "field", "remove", &registry, "finance", "currency"])
        .ok();
    assert_lacks(&sandbox.kept(&list).ok(), "currency");
}

#[test]
fn search_finds_thai_aliases_in_a_group() {
    let sandbox = Sandbox::new();
    let registry = sandbox.registry();
    let results = sandbox
        .kept(&["search", &registry, "รายงาน", "--group", "product_terms", "--json"])
        .json();
    assert!(
        results
            .as_array()
            .into_iter()
            .flatten()
            .any(|result| result["id"] == "report"),
        "{results}"
    );
}

#[test]
fn terminal_run_renders_child_output_and_mirrors_exit_code() {
    let sandbox = Sandbox::new();
    let (shell, print) = if cfg!(windows) {
        (["terminal", "run", "cmd.exe", "/C"], "echo terminal-runner")
    } else {
        (["terminal", "run", "sh", "-c"], "printf 'terminal-runner\\n'")
    };
    assert_contains(
        &sandbox.kept(&[&shell[..], &[print]].concat()).ok(),
        &["exit_code: 0", "terminal-runner"],
    );
    let failure = sandbox.kept(&[&shell[..], &["exit 3"]].concat());
    assert_eq!(failure.code, Some(3), "{}", failure.stderr);
    assert_contains(&failure.stdout, &["exit_code: 3"]);
}

#[test]
fn terminal_render_collapses_progress_rewrites() {
    let sandbox = Sandbox::new();
    let capture = sandbox.write("capture.bin", "downloading 10%\rdownloading 100%\n");
    let screen = sandbox.kept(&["terminal", "render", &text(&capture)]).ok();
    assert_contains(&screen, &["downloading 100%"]);
    assert_lacks(&screen, "downloading 10%");
}
