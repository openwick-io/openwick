use crate::{Env, MarketKey};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum State {
    /// Written before the request leaves. Found after a crash, it means "unknown".
    Sending,
    Accepted {
        venue_id: String,
    },
    Rejected {
        reason: String,
    },
    Unknown {
        note: String,
    },
    /// The user looked at the exchange and said it is not there.
    Dismissed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub at: i64,
    pub env: Env,
    pub market: MarketKey,
    /// For the user, for example "Buy 0.1 BTC".
    pub what: String,
    /// The grid this order is part of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid: Option<String>,
    #[serde(flatten)]
    pub state: State,
}

/// Every order, on disk before it is sent. One JSON object per line; the last line of an id counts. No keys in it.
pub struct Journal {
    file: File,
    last: BTreeMap<String, Entry>,
}

impl Journal {
    pub fn open(path: &Path) -> Result<Self, String> {
        let err = |e: std::io::Error| format!("The order journal cannot be used: {e}");
        let mut file = OpenOptions::new()
            .create(true)
            .read(true)
            .append(true)
            .open(path)
            .map_err(err)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).map_err(err)?;
        // A line without its end was never confirmed as written, so its order was never sent.
        let whole = bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
        let mut last = BTreeMap::new();
        for line in bytes[..whole]
            .split(|b| *b == b'\n')
            .filter(|l| !l.is_empty())
        {
            let e: Entry = serde_json::from_slice(line)
                .map_err(|_| "The order journal is damaged.".to_string())?;
            last.insert(e.id.clone(), e);
        }
        if whole < bytes.len() {
            file.set_len(whole as u64).map_err(err)?;
            file.seek(SeekFrom::End(0)).map_err(err)?;
        }
        Ok(Self { file, last })
    }

    /// Returns only when it is on disk.
    pub fn write(&mut self, e: Entry) -> Result<(), String> {
        let mut line = serde_json::to_vec(&e).map_err(|e| e.to_string())?;
        line.push(b'\n');
        self.file
            .write_all(&line)
            .and_then(|()| self.file.sync_data())
            .map_err(|e| format!("The order was not saved: {e}"))?;
        self.last.insert(e.id.clone(), e);
        Ok(())
    }

    pub fn get(&self, id: &str) -> Option<&Entry> {
        self.last.get(id)
    }

    pub fn entries(&self) -> impl Iterator<Item = &Entry> {
        self.last.values()
    }

    /// Our own ids of the orders that belong to a grid.
    pub fn grids(&self) -> impl Iterator<Item = (&str, &str)> {
        self.last
            .values()
            .filter_map(|e| Some((e.id.as_str(), e.grid.as_deref()?)))
    }

    /// Orders whose outcome nobody knows.
    pub fn open_questions(&self) -> Vec<Entry> {
        self.last
            .values()
            .filter(|e| matches!(e.state, State::Sending | State::Unknown { .. }))
            .cloned()
            .collect()
    }
}
