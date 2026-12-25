//! ทดสอบ binary `bl1nk-kept-mcp` จริงผ่าน stdin/stdout แบบที่ MCP client เรียกใช้

use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

use serde_json::{Value, json};

#[test]
fn check_flag_reports_the_version_and_exits() {
    let output = Command::new(env!("CARGO_BIN_EXE_bl1nk-kept-mcp"))
        .arg("--check")
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout).unwrap().trim(),
        format!("bl1nk-kept-mcp {}: OK", env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn server_answers_initialize_and_lists_its_tools() {
    let mut server = Command::new(env!("CARGO_BIN_EXE_bl1nk-kept-mcp"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = server.stdin.take().unwrap();
    let mut output = BufReader::new(server.stdout.take().unwrap()).lines();
    let mut send = |message: Value| writeln!(input, "{message}").unwrap();
    let mut receive = |id: i64| -> Value {
        output
            .by_ref()
            .map(|line| serde_json::from_str::<Value>(&line.unwrap()).expect("one JSON per line"))
            .find(|message| message["id"] == id)
            .expect("server closed stdout before it answered")
    };

    send(json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "1.0"}
        }
    }));
    assert!(receive(1)["result"]["serverInfo"]["name"].is_string());

    send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
    send(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}));
    let answer = receive(2);
    let tools = answer["result"]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|tool| tool["name"] == "filesystem_grep"));

    server.kill().unwrap();
    server.wait().unwrap();
}
