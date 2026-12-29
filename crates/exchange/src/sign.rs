//! The few cryptographic pieces that exchange signatures are made of.

use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{digest, hmac, rand::SecureRandom};
use zeroize::Zeroizing;

pub fn hmac256(key: &[u8], msg: &[u8]) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), msg)
        .as_ref()
        .to_vec()
}
pub fn hmac512(key: &[u8], msg: &[u8]) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA512, key), msg)
        .as_ref()
        .to_vec()
}
pub fn sha256(msg: &[u8]) -> Vec<u8> {
    digest::digest(&digest::SHA256, msg).as_ref().to_vec()
}
pub fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn base64(b: &[u8]) -> String {
    STANDARD.encode(b)
}
pub fn from_base64(s: &str) -> Result<Zeroizing<Vec<u8>>, String> {
    STANDARD
        .decode(s)
        .map(Zeroizing::new)
        .map_err(|_| "The secret is not complete. Copy it again.".to_string())
}

/// 32 random hex digits: allowed as a client order id by every exchange so far.
pub fn random_id() -> Result<String, String> {
    let mut b = [0u8; 16];
    ring::rand::SystemRandom::new()
        .fill(&mut b)
        .map_err(|_| "No random numbers available.".to_string())?;
    Ok(hex(&b))
}

/// `2026-12-29T16:20:05.123Z`
pub fn iso(ms: i64) -> String {
    let (days, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Civil date from days, Howard Hinnant's algorithm.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (
        doy - (153 * mp + 2) / 5 + 1,
        if mp < 10 { mp + 3 } else { mp - 9 },
    );
    let y = yoe + era * 400 + i64::from(m <= 2);
    let (h, min, s, milli) = (
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000,
    );
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{s:02}.{milli:03}Z")
}
