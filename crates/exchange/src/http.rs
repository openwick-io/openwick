use crate::{Method, Request};
use std::{future::Future, pin::Pin, time::Duration};

#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub body: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SendError {
    /// No connection was made, so nothing arrived.
    NotSent(String),
    /// It may have arrived.
    Lost(String),
}

pub type Sending<'a> = Pin<Box<dyn Future<Output = Result<Reply, SendError>> + Send + 'a>>;

pub trait Transport: Send + Sync {
    fn send(&self, r: Request) -> Sending<'_>;
}

pub struct Https {
    read: reqwest::Client,
    write: reqwest::Client,
}

impl Https {
    /// No retries and no redirects. For writing no reused connections either: each of them could send an order twice
    /// or elsewhere.
    pub fn new() -> Result<Self, String> {
        let client = |idle| {
            reqwest::Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .pool_max_idle_per_host(idle)
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(15))
                .build()
                .map_err(|e| e.to_string())
        };
        Ok(Self {
            read: client(8)?,
            write: client(0)?,
        })
    }
}

impl Transport for Https {
    fn send(&self, r: Request) -> Sending<'_> {
        Box::pin(async move {
            let method = match r.method {
                Method::Get => reqwest::Method::GET,
                Method::Post => reqwest::Method::POST,
                Method::Put => reqwest::Method::PUT,
                Method::Delete => reqwest::Method::DELETE,
            };
            let client = if r.method == Method::Get {
                &self.read
            } else {
                &self.write
            };
            let mut b = client.request(method, &r.url);
            for (k, v) in &r.headers {
                b = b.header(*k, v);
            }
            if !r.body.is_empty() {
                b = b.body(r.body);
            }
            // `without_url`: the address can hold a signature.
            let resp = b.send().await.map_err(|e| {
                let connect = e.is_connect() || e.is_builder();
                let text = e.without_url().to_string();
                if connect {
                    SendError::NotSent(text)
                } else {
                    SendError::Lost(text)
                }
            })?;
            let status = resp.status().as_u16();
            let body = resp
                .text()
                .await
                .map_err(|e| SendError::Lost(e.without_url().to_string()))?;
            Ok(Reply { status, body })
        })
    }
}
