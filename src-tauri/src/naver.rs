//! Korean quotes from Naver Finance's polling endpoint (near real-time, no key needed).
//! Unofficial and undocumented, like Yahoo: fine for a personal prototype, must be replaced
//! with a licensed source (or the user's own KIS key) before ticky is distributed.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const POLL_URL: &str = "https://polling.finance.naver.com/api/realtime/domestic/stock";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ticky";

#[derive(Deserialize)]
struct PollResponse {
    datas: Vec<Item>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    item_code: String,
    stock_name: String,
    close_price: String,
    compare_to_previous_close_price: String,
    market_status: String,
    local_traded_at: Option<String>,
    over_market_price_info: Option<OverMarket>,
}

/// Extended sessions (NXT pre-market / after-market) when they are trading.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverMarket {
    trading_session_type: Option<String>,
    over_price: Option<String>,
    over_market_status: Option<String>,
    local_traded_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KrQuote {
    symbol: String,
    name: String,
    price: f64,
    prev_close: f64,
    /// ISO time of the trade, as Naver reports it
    traded_at: Option<String>,
    /// "pre" | "regular" | "post" | "closed"
    session: &'static str,
}

#[derive(Serialize)]
pub struct KrBatch {
    quotes: Vec<KrQuote>,
    /// codes Naver returned nothing for
    missing: Vec<String>,
}

/// "183,000" / "-13,900" → number
fn num(s: &str) -> Option<f64> {
    s.replace(',', "").trim().parse().ok()
}

fn to_quote(it: Item) -> Option<KrQuote> {
    let close = num(&it.close_price)?;
    let change = num(&it.compare_to_previous_close_price).unwrap_or(0.0);
    let prev_close = close - change;
    let mut quote = KrQuote {
        symbol: it.item_code,
        name: it.stock_name,
        price: close,
        prev_close,
        traded_at: it.local_traded_at,
        session: if it.market_status == "OPEN" { "regular" } else { "closed" },
    };
    // outside regular hours, an open NXT pre/after session carries the live price
    if let Some(over) = it.over_market_price_info {
        let open = over.over_market_status.as_deref() == Some("OPEN");
        let session = match over.trading_session_type.as_deref() {
            Some("PRE_MARKET") => Some("pre"),
            Some("AFTER_MARKET") => Some("post"),
            _ => None,
        };
        if let (true, Some(session), Some(price)) = (open, session, over.over_price.as_deref().and_then(num)) {
            quote.price = price;
            quote.session = session;
            quote.traded_at = over.local_traded_at.or(quote.traded_at);
        }
    }
    Some(quote)
}

/// One request for all codes. Errors come back as `rate-limit` or `network: …`.
#[tauri::command]
pub async fn fetch_naver_quotes(codes: Vec<String>) -> Result<KrBatch, String> {
    if codes.is_empty() {
        return Ok(KrBatch { quotes: Vec::new(), missing: Vec::new() });
    }
    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("network: {e}"))?;
    let res = client
        .get(format!("{POLL_URL}/{}", codes.join(",")))
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    match res.status().as_u16() {
        429 => return Err("rate-limit".into()),
        s if s >= 400 => return Err(format!("network: HTTP {s}")),
        _ => {}
    }
    let body: PollResponse = res.json().await.map_err(|e| format!("network: {e}"))?;
    let quotes: Vec<KrQuote> = body.datas.into_iter().filter_map(to_quote).collect();
    if cfg!(debug_assertions) {
        for q in &quotes {
            eprintln!("[naver] {} {} {} price={} base={}", q.symbol, q.name, q.session, q.price, q.prev_close);
        }
    }
    let missing = codes.into_iter().filter(|c| !quotes.iter().any(|q| &q.symbol == c)).collect();
    Ok(KrBatch { quotes, missing })
}

// ---- US quotes ----------------------------------------------------------------------------
// The same polling server has US stocks under Reuters codes (TSLA.O, SOXL.K, SPY, BRKb), with
// pre-market, after-hours and the overnight session, and the time of each trade. All tickers
// go in one request. A ticker's Reuters code comes from the stock search, once per run.

const WORLD_URL: &str = "https://polling.finance.naver.com/api/realtime/worldstock/stock";
const SEARCH_URL: &str = "https://ac.stock.naver.com/ac";

/// ticker → Reuters code (None: Naver doesn't list it, so it stays with Yahoo)
#[derive(Default)]
pub struct UsCodes(Mutex<HashMap<String, Option<String>>>);

#[derive(Deserialize)]
struct WorldResponse {
    #[serde(default)]
    datas: Vec<WorldItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorldItem {
    reuters_code: String,
    close_price: String,
    compare_to_previous_close_price: String,
    market_status: String,
    local_traded_at: Option<String>,
    over_market_price_info: Option<WorldOver>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorldOver {
    trading_session_type: Option<String>,
    over_market_status: Option<String>,
    over_price: Option<String>,
    compare_to_previous_close_price: Option<String>,
    local_traded_at: Option<String>,
}

#[derive(Deserialize)]
struct SearchResponse {
    #[serde(default)]
    items: Vec<SearchItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchItem {
    code: String,
    reuters_code: Option<String>,
    nation_code: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsQuote {
    symbol: String,
    price: f64,
    prev_close: f64,
    traded_at: Option<String>,
    /// "overnight" | "pre" | "regular" | "post" | "closed"
    session: &'static str,
}

#[derive(Serialize)]
pub struct UsBatch {
    quotes: Vec<UsQuote>,
    /// tickers Naver has nothing for: the caller asks Yahoo
    missing: Vec<String>,
}

/// BRK.B, BRK-B and "BRK B" are all one ticker
fn plain(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_uppercase()
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("network: {e}"))
}

fn status_error(code: u16) -> Option<String> {
    match code {
        429 => Some("rate-limit".into()),
        s if s >= 400 => Some(format!("network: HTTP {s}")),
        _ => None,
    }
}

/// The ticker's Reuters code from the stock search: a US listing with the same ticker.
async fn reuters_code(c: &reqwest::Client, symbol: &str) -> Result<Option<String>, String> {
    let res = c
        .get(SEARCH_URL)
        .query(&[("q", symbol), ("target", "stock")])
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if let Some(e) = status_error(res.status().as_u16()) {
        return Err(e);
    }
    let body: SearchResponse = res.json().await.map_err(|e| format!("network: {e}"))?;
    let want = plain(symbol);
    Ok(body
        .items
        .into_iter()
        .find(|it| it.nation_code.as_deref() == Some("USA") && plain(&it.code) == want)
        .and_then(|it| it.reuters_code))
}

fn to_us_quote(symbol: String, it: WorldItem) -> Option<UsQuote> {
    let close = num(&it.close_price)?;
    // the regular session's own base: the close before it
    let day_base = close - num(&it.compare_to_previous_close_price).unwrap_or(0.0);
    let mut q = UsQuote {
        symbol,
        price: close,
        prev_close: day_base,
        traded_at: it.local_traded_at,
        session: if it.market_status == "OPEN" { "regular" } else { "closed" },
    };
    if q.session == "regular" {
        return Some(q);
    }
    let Some(over) = it.over_market_price_info else { return Some(q) };
    let Some(price) = over.over_price.as_deref().and_then(num) else { return Some(q) };
    let kind = over.trading_session_type.as_deref();
    if over.over_market_status.as_deref() == Some("OPEN") {
        q.session = match kind {
            Some("PRE_MARKET") => "pre",
            Some("AFTER_MARKET") => "post",
            Some("OVERNIGHT") => "overnight",
            _ => return Some(q),
        };
    } else if kind != Some("AFTER_MARKET") {
        // a closed pre-market or overnight price is older than the close: keep the close
        return Some(q);
    }
    q.price = price;
    q.traded_at = over.local_traded_at.or(q.traded_at);
    // overnight and pre-market belong to the day ahead: their change runs from the last close
    // (what Naver's own figure for them does); after-hours belongs to the day that closed
    if matches!(q.session, "pre" | "overnight") {
        q.prev_close = over
            .compare_to_previous_close_price
            .as_deref()
            .and_then(num)
            .map_or(close, |d| price - d);
    }
    Some(q)
}

/// US tickers in one request. Errors: `rate-limit` or `network: …`; tickers Naver doesn't list,
/// or didn't answer for, come back in `missing`.
#[tauri::command]
pub async fn fetch_naver_us_quotes(state: tauri::State<'_, UsCodes>, symbols: Vec<String>) -> Result<UsBatch, String> {
    let c = client()?;
    let mut batch = UsBatch { quotes: Vec::new(), missing: Vec::new() };
    let mut codes: Vec<(String, String)> = Vec::new(); // (ticker, Reuters code)
    for symbol in symbols {
        let known = state.0.lock().ok().and_then(|m| m.get(&symbol).cloned());
        let code = match known {
            Some(code) => code,
            None => {
                let code = reuters_code(&c, &symbol).await?;
                if let Ok(mut m) = state.0.lock() {
                    m.insert(symbol.clone(), code.clone());
                }
                code
            }
        };
        match code {
            Some(code) => codes.push((symbol, code)),
            None => batch.missing.push(symbol),
        }
    }
    if codes.is_empty() {
        return Ok(batch);
    }
    let list = codes.iter().map(|(_, code)| code.as_str()).collect::<Vec<_>>().join(",");
    let res = c.get(format!("{WORLD_URL}/{list}")).send().await.map_err(|e| format!("network: {e}"))?;
    if let Some(e) = status_error(res.status().as_u16()) {
        return Err(e);
    }
    let body: WorldResponse = res.json().await.map_err(|e| format!("network: {e}"))?;
    let mut items: HashMap<String, WorldItem> = body.datas.into_iter().map(|it| (it.reuters_code.clone(), it)).collect();
    for (symbol, code) in codes {
        match items.remove(&code).and_then(|it| to_us_quote(symbol.clone(), it)) {
            Some(q) => {
                if cfg!(debug_assertions) {
                    eprintln!("[naver-us] {} {} price={} base={}", q.symbol, q.session, q.price, q.prev_close);
                }
                batch.quotes.push(q);
            }
            None => batch.missing.push(symbol),
        }
    }
    Ok(batch)
}