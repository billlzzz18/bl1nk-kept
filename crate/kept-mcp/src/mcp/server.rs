//! The unified bl1nk-kept MCP server.
//!
//! A single server exposes the filesystem, terminal, and diagram tools.
//! The binary entry point lives in `src/main.rs`.

use crate::mcp::core::{Server, ServerCapabilities, init_logging};
use crate::mcp::tools;

/// Build the unified MCP server with all bl1nk-kept tools registered.
pub fn build() -> Result<Server, Box<dyn std::error::Error>> {
    let fff_manager = std::sync::Arc::new(tools::filesystem::FffManager::new());

    let builder = Server::builder()
        .name("bl1nk-kept-mcp")
        .version(env!("CARGO_PKG_VERSION"))
        .capabilities(ServerCapabilities::tools_only())
        // Filesystem & FFF Discovery Tools
        .tool(
            "filesystem_find",
            tools::filesystem::FilesystemFindTool { manager: fff_manager.clone() },
        )
        .tool(
            "filesystem_grep",
            tools::filesystem::FilesystemGrepTool { manager: fff_manager.clone() },
        )
        .tool(
            "filesystem_multi_grep",
            tools::filesystem::FilesystemMultiGrepTool { manager: fff_manager.clone() },
        )
        .tool(
            "filesystem_rescan",
            tools::filesystem::FilesystemRescanTool { manager: fff_manager.clone() },
        )
        .tool(
            "filesystem_status",
            tools::filesystem::FilesystemStatusTool { manager: fff_manager.clone() },
        )
        // Headless Virtual Terminal (rendered screen capture)
        .tool("terminal_run", tools::terminal::TerminalRunTool)
        .tool("terminal_render", tools::terminal::TerminalRenderTool)
        // Mermaid & Semantic Diagram / Agent Graph
        .tool("document_to_diagram", tools::doc_to_diagram::DocumentToDiagramTool)
        .tool("render_mermaid_svg", tools::mermaid::RenderMermaidSvgTool)
        .tool("list_diagram_types", tools::mermaid::ListDiagramTypesTool);

    Ok(builder.build()?)
}

/// Build and run the server over stdio until the client disconnects.
pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    init_logging();
    build()?.run_stdio().await?;
    Ok(())
}
