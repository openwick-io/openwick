//! The tool list. `tools.json` is shared with the web view (`apps/app/src/agent`), so both sides know the same tools.

use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Where {
    /// Runs in the app's web view.
    App,
    /// Runs in the MCP server process.
    Server,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDef {
    pub name: String,
    pub title: String,
    pub description: String,
    #[serde(rename = "where")]
    pub runs_in: Where,
    pub read_only: bool,
    pub destructive: bool,
    pub input_schema: Map<String, Value>,
}

pub fn all() -> &'static [ToolDef] {
    static TOOLS: OnceLock<Vec<ToolDef>> = OnceLock::new();
    TOOLS.get_or_init(|| {
        serde_json::from_str(include_str!("../tools.json"))
            .expect("tools.json is checked by a test")
    })
}

pub fn find(name: &str) -> Option<&'static ToolDef> {
    all().iter().find(|t| t.name == name)
}

/// Price history for the backtest tools. Not offered to agents, only used between this process and the app.
pub const HISTORY: &str = "_history";

/// Whether a call may run while the app only allows reading. Unknown names count as changes.
pub fn is_read_only(name: &str) -> bool {
    name == HISTORY || find(name).is_some_and(|t| t.read_only)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_valid() {
        let mut names: Vec<_> = all().iter().map(|t| t.name.as_str()).collect();
        assert!(names.len() >= 30);
        names.sort();
        names.dedup();
        assert_eq!(names.len(), all().len(), "names are unique");
        for t in all() {
            assert_eq!(t.input_schema["type"], "object", "{}", t.name);
            assert!(!t.description.is_empty() && !t.title.is_empty());
            assert!(!(t.read_only && t.destructive), "{}", t.name);
            // Strict clients refuse a schema whose required fields are not described.
            for r in t
                .input_schema
                .get("required")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                assert!(t.input_schema["properties"][r.as_str().unwrap()].is_object());
            }
        }
    }

    #[test]
    fn unknown_tools_are_not_read_only() {
        assert!(is_read_only("get_workspace") && is_read_only(HISTORY));
        assert!(!is_read_only("add_drawings") && !is_read_only("nope"));
    }
}
