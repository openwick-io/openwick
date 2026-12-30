use crate::{Env, Margin, MarketKey};
use fs4::FileExt;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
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
    /// Next to it: cross or isolated per market, for exchanges that want it with every order.
    margins: PathBuf,
    /// For tests: how many more lines fit on the disk.
    #[cfg(test)]
    pub(crate) room: Option<usize>,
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
        // A second Openwick would not see the orders of this one, and could send one again.
        if !matches!(FileExt::try_lock(&file), Ok(())) {
            return Err("This account is in use by another Openwick. Close that one first.".into());
        }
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
        Ok(Self {
            file,
            last,
            margins: path.with_extension("margin.json"),
            #[cfg(test)]
            room: None,
        })
    }

    /// Returns only when it is on disk.
    pub fn write(&mut self, e: Entry) -> Result<(), String> {
        let mut line = serde_json::to_vec(&e).map_err(|e| e.to_string())?;
        line.push(b'\n');
        let err = |e: std::io::Error| format!("The order was not saved: {e}");
        let whole = self.file.metadata().map_err(err)?.len();
        #[cfg(test)]
        if let Some(n) = &mut self.room {
            if *n == 0 {
                return Err("The order was not saved: disk full".into());
            }
            *n -= 1;
        }
        let written = self.file.write_all(&line);
        if let Err(e) = written.and_then(|()| self.file.sync_data()) {
            // Half a line in the middle would make the journal unreadable later.
            let _ = self.file.set_len(whole);
            return Err(err(e));
        }
        self.last.insert(e.id.clone(), e);
        Ok(())
    }

    /// What the user chose. Nothing when it cannot be read: then the user is asked again.
    pub(crate) fn margins(&self) -> BTreeMap<String, Margin> {
        std::fs::read(&self.margins)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub(crate) fn save_margins(&self, all: &BTreeMap<String, Margin>) {
        let tmp = self.margins.with_extension("tmp");
        // Not saved only means that the user is asked again after a restart. An old choice must not come back.
        let saved = serde_json::to_vec(all)
            .map_err(std::io::Error::from)
            .and_then(|b| std::fs::write(&tmp, b))
            .and_then(|()| std::fs::rename(&tmp, &self.margins));
        if saved.is_err() {
            let _ = std::fs::remove_file(&self.margins);
        }
    }

    /// For the next one that opens it.
    pub(crate) fn release(&self) {
        let _ = FileExt::unlock(&self.file);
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
