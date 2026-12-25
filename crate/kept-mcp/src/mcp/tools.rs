//! Tool handlers exposed by the unified bl1nk-kept MCP server.
//!
//! Each submodule groups the tools for one domain and registers
//! into a single server (see [`crate::mcp::server`]).

pub mod doc_to_diagram;
pub mod filesystem;
pub mod mermaid;
pub mod terminal;
pub mod watcher;
