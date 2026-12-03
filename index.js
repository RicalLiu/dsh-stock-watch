/**
 * DSH stock watch — Host half.
 *
 * Two jobs:
 *
 * 1. It listens to the user's own words in every session. A message that says
 *    「盯盘 …」 turns the card on for the symbols named there, and 「休市」
 *    turns it off. The symbols may be written as 6-digit codes or as names;
 *    a wrong or ambiguous name is resolved against Eastmoney's public search
 *    and offered as a short list the card renders for the user to pick.
 * 2. It serves the card same-origin, so the page never meets CORS or needs a
 *    key:
 *        GET  /api/stock-watch          current mode, quotes, or candidates
 *        POST /api/stock-watch/select   pick one offered candidate
 *
 * Plugin row config (all optional):
 *   codes — the fallback list used when 「盯盘」 names no symbol at all;
 *           symbols such as "1.600519", "sh600519", "600519" or "000001.SZ".
 */

/** Card route. */
const ROUTE_PATH = '/api/stock-watch'
/** Candidate-pick route. */
const SELECT_PATH = '/api/stock-watch/select'
/** Eastmoney intraday trend endpoint (public, no credential). */
const QUOTE_ENDPOINT = 'https://push2his.eastmoney.com/api/qt/stock/trends2/get'
/** Eastmoney symbol search endpoint (public, no credential). */
const SUGGEST_ENDPOINT = 'https://searchapi.eastmoney.com/api/suggest/get'
const SUGGEST_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8'
const SUGGEST_COUNT = 8
const QUOTE_FIELDS_1 = 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13'
const QUOTE_FIELDS_2 = 'f51,f52,f53,f54,f55,f56,f57,f58'
/** A-share session slots: the 09:30 open snapshot plus 240 one-minute bars. */
const SLOT_COUNT = 241
/** Reuse an upstream answer for this long, so several pages cost one request. */
const CACHE_MS = 4000
const TIMEOUT_MS = 8000
/** Search answers are reused for this long; they change far slower than quotes. */
const SUGGEST_CACHE_MS = 600000
/** Fallback watch list when a bare 「盯盘」 arrives and the row config names none. */
const DEFAULT_CODES = ['1.600519']
/** Most candidates the card offers at once. */
const MAX_CANDIDATES = 4
/** Poll cadence the card uses while it is off or asking for a choice. */
const IDLE_INTERVAL_MS = 3000
/** Page polling cadence per session phase, in milliseconds. */
const INTERVALS = { pre: 120000, auction: 15000, open: 15000, lunch: 60000, closed: 300000 }
/** Largest candidate-pick body accepted on the select route. */
const SELECT_BODY_LIMIT = 4096

/** Opening words; any of them starts the card. */
const OPEN_TRIGGER = /盯盘|盯一下|盯着|开始盯|帮我盯|关注一下/g
/** Closing word. */
const CLOSE_TRIGGER = /休市/
/** Words around a request that never name a symbol. */
const FILLER = /帮我|帮忙|麻烦|请|一下|一个|吧|啊|呢|吗|谢谢|你好|看看|股票|个股|代码|名称|自选|走势|行情|股价|价格|表现|怎么样|如何|多少|今天|现在|可以|能否|想要|我想|一直|这个|那个/g

/** Services required before any of this can run. */
export const inject = ['webServer']

/**
 * Normalise one configured symbol into an Eastmoney `market.code` pair.
 * Accepts `1.600519`, `sh600519`, `600519.SH`, `600519`, `sz000001`.
 * @param raw - configured symbol text.
 * @returns the `market.code` id, or undefined when the text names no A-share code.
 */
function secidOf(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim().toLowerCase()
  if (text === '') return undefined
  if (/^[01]\.\d{6}$/.test(text)) return text
  const prefixed = /^(sh|sz|bj)(\d{6})$/.exec(text)
  if (prefixed !== null) return (prefixed[1] === 'sh' ? '1' : '0') + '.' + prefixed[2]
  const suffixed = /^(\d{6})\.(sh|sz|bj|ss)$/.exec(text)
  if (suffixed !== null) {
    return (suffixed[2] === 'sh' || suffixed[2] === 'ss' ? '1' : '0') + '.' + suffixed[1]
  }
  const bare = /^(\d{6})$/.exec(text)
  if (bare === null) return undefined
  // Shanghai equities, funds and B shares start with 5, 6 or 9; everything else
  // (Shenzhen shares, ChiNext and Beijing listings) rides market 0.
  return (/^[569]/.test(bare[1]) ? '1' : '0') + '.' + bare[1]
}

/**
 * Map a `HH:mm` bar time onto its session slot (0 = 09:30, 240 = 15:00).
 * @param time - bar time as `HH:mm`.
 * @returns the slot index, or undefined when the text is not a time.
 */
function slotOf(time) {
  const match = /^(\d{2}):(\d{2})$/.exec(time)
  if (match === null) return undefined
  const minutes = Number(match[1]) * 60 + Number(match[2])
  if (minutes <= 570) return 0
  if (minutes <= 690) return minutes - 570
  if (minutes < 780) return 120
  if (minutes <= 900) return 120 + (minutes - 780)
  return 240
}

/** Shanghai weekday and minutes since midnight for the current instant. */
function shanghaiClock() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date())
  const part = (type) => parts.find((entry) => entry.type === type)?.value ?? ''
  return {
    weekday: part('weekday'),
    minutes: (Number(part('hour')) % 24) * 60 + Number(part('minute')),
  }
}

/**
 * Session phase of the current clock.
 * @param clock - Shanghai weekday and minutes since midnight.
 * @returns the phase the page uses for its cadence.
 */
function sessionOf(clock) {
  if (clock.weekday === 'Sat' || clock.weekday === 'Sun') return 'closed'
  const minutes = clock.minutes
  if (minutes < 570) return 'pre'
  if (minutes < 585) return 'auction'
  if (minutes <= 690) return 'open'
  if (minutes < 780) return 'lunch'
  if (minutes <= 900) return 'open'
  return 'closed'
}

/** Weekday name to index, Sunday first (matches `Date#getDay`). */
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/**
 * Minutes until the session phase changes, so the page can stop guessing and
 * refresh exactly when the card should appear or fold away.
 * @param clock - Shanghai weekday and minutes since midnight.
 * @returns a positive whole number of minutes.
 */
function minutesUntilBoundary(clock) {
  const day = WEEKDAY_INDEX[clock.weekday] ?? 1
  const minutes = clock.minutes
  if (day === 0 || day === 6) {
    // Weekend: wait for Monday's auction.
    return (day === 6 ? 2 : 1) * 1440 + 555 - minutes
  }
  if (minutes < 555) return 555 - minutes
  if (minutes < 585) return 585 - minutes
  if (minutes <= 690) return 690 - minutes
  if (minutes < 780) return 780 - minutes
  if (minutes <= 900) return 900 - minutes
  // After the close: tomorrow's auction, or Monday's after a Friday.
  return (day === 5 ? 3 : 1) * 1440 + 555 - minutes
}

/**
 * What the user asked for, if anything.
 * @param text - one human message.
 * @returns 'close', 'open', or null when the message is unrelated.
 */function intentOf(text) {
  if (CLOSE_TRIGGER.test(text)) return 'close'
  OPEN_TRIGGER.lastIndex = 0
  return OPEN_TRIGGER.test(text) ? 'open' : null
}

/**
 * The symbols a message names, as searchable requests.
 * @param text - one human message.
 * @returns six-digit codes first, then remaining candidate names.
 */
function requestsOf(text) {
  const stripped = text.replace(OPEN_TRIGGER, ' ').replace(FILLER, ' ')
  const requests = []
  const seen = new Set()
  const codes = stripped.match(/\d{6}/g) ?? []
  for (const code of codes) {
    if (seen.has(code)) continue
    seen.add(code)
    requests.push({ kind: 'code', value: code })
  }
  for (const token of stripped.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/)) {
    const value = token.trim()
    if (value.length < 2 || value.length > 8) continue
    if (/^\d+$/.test(value)) continue
    if (!/^[\u4e00-\u9fa5A-Za-z]/.test(value)) continue
    if (seen.has(value)) continue
    seen.add(value)
    requests.push({ kind: 'name', value })
  }
  return requests
}

/**
 * Turn one configured symbol into a search request.
 * @param raw - a code such as `1.600519` / `sh118061`, or a name.
 * @returns the request, or undefined for an empty value.
 */
function symbolRequestOf(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim()
  if (text === '') return undefined
  const digits = /(\d{6})/.exec(text)
  if (digits !== null) return { kind: 'code', value: digits[1] }
  return { kind: 'name', value: text }
}

/** Text of one user message's content blocks. */function textOf(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Fold one provider answer into the compact item the page draws.
 * @param secid - requested `market.code`.
 * @param payload - decoded provider JSON.
 * @returns the item whose `series` is `[slot, close]` pairs.
 * @throws {Error} when the answer carries no usable intraday rows.
 */
function toItem(secid, payload) {
  const data = payload?.data
  if (data === undefined || data === null || !Array.isArray(data.trends) || data.trends.length === 0) {
    throw new Error('no intraday rows')
  }
  const series = []
  let high
  let low
  for (const row of data.trends) {
    const parts = String(row).split(',')
    if (parts.length < 5) continue
    const slot = slotOf(parts[0].slice(11, 16))
    const close = Number(parts[2])
    if (slot === undefined || !Number.isFinite(close)) continue
    series.push([slot, close])
    const rowHigh = Number(parts[3])
    const rowLow = Number(parts[4])
    if (Number.isFinite(rowHigh) && (high === undefined || rowHigh > high)) high = rowHigh
    if (Number.isFinite(rowLow) && (low === undefined || rowLow < low)) low = rowLow
  }
  if (series.length === 0) throw new Error('no usable intraday rows')
  const preClose = Number(data.preClose) || Number(data.prePrice) || series[0][1]
  const price = series[series.length - 1][1]
  const change = price - preClose
  const decimal = Number(data.decimal)
  return {
    code: secid,
    name: typeof data.name === 'string' && data.name !== '' ? data.name : secid,
    decimal: Number.isFinite(decimal) && decimal >= 0 && decimal <= 6 ? decimal : 2,
    day: String(data.trends[0]).slice(0, 10),
    preClose,
    price,
    change,
    changePct: preClose === 0 ? 0 : (change / preClose) * 100,
    high: high ?? price,
    low: low ?? price,
    slots: SLOT_COUNT,
    series,
  }
}

/**
 * Write one JSON answer.
 * @param res - response owned by this route.
 * @param status - HTTP status.
 * @param body - JSON-serialisable value.
 */
function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

/** Whether a request came from this same page origin (the select route bypasses cookies). */
function isSameOrigin(req) {
  const origin = req.headers.origin
  const host = req.headers.host
  if (typeof origin !== 'string' || origin === '' || typeof host !== 'string' || host === '') return false
  try {
    return new URL(origin).host === host
  } catch (error) {
    return false
  }
}

/**
 * Read one small JSON body.
 * @param req - incoming request.
 * @param limit - largest accepted size in bytes.
 * @returns the decoded body, or undefined when it is absent, oversized or not JSON.
 */
function readJsonBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        finish(undefined)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        finish(undefined)
      }
    })
    req.on('error', () => { finish(undefined) })
  })
}

/** Drop repeated symbols, keeping the first occurrence. */
function dedupe(list) {
  const seen = new Set()
  const out = []
  for (const symbol of list) {
    if (seen.has(symbol.secid)) continue
    seen.add(symbol.secid)
    out.push(symbol)
  }
  return out
}

/**
 * Mount the message watcher and the card routes.
 * @param ctx - Host plugin context injecting `webServer`.
 * @param config - the plugin row's config (`codes`).
 */
export function apply(ctx, config) {
  const configured = Array.isArray(config?.codes) ? config.codes : []
  const autoHide = config?.autoHide !== false
  const fallbackCodes = configured.length > 0
    ? configured.map((code) => String(code))
    : DEFAULT_CODES
  /** Quotes and in-flight de-duplication, keyed by `market.code`. */
  const quotes = new Map()
  const pendingQuotes = new Map()
  /** Symbol-search answers, keyed by the query text. */
  const searches = new Map()
  const pendingSearches = new Map()

  /** Card state: off, on with a symbol list, or on but asking which symbol. */
  const state = { mode: 'off', symbols: [], base: [], candidates: [], query: '', revision: 0 }

  async function quote(secid) {
    const hit = quotes.get(secid)
    if (hit !== undefined && Date.now() - hit.at < CACHE_MS) return hit.value
    const running = pendingQuotes.get(secid)
    if (running !== undefined) return running
    const url = QUOTE_ENDPOINT
      + '?secid=' + encodeURIComponent(secid)
      + '&fields1=' + QUOTE_FIELDS_1
      + '&fields2=' + QUOTE_FIELDS_2
      + '&ndays=1&iscr=0'
    const task = fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'referer': 'https://quote.eastmoney.com/',
        'accept': 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('quote endpoint answered HTTP ' + response.status)
        return toItem(secid, await response.json())
      })
      .then(
        (value) => {
          quotes.set(secid, { at: Date.now(), value })
          pendingQuotes.delete(secid)
          return value
        },
        (error) => {
          pendingQuotes.delete(secid)
          throw error
        },
      )
    pendingQuotes.set(secid, task)
    return task
  }

  /** Search A-share symbols by code or name. */
  async function search(query) {
    const hit = searches.get(query)
    if (hit !== undefined && Date.now() - hit.at < SUGGEST_CACHE_MS) return hit.value
    const running = pendingSearches.get(query)
    if (running !== undefined) return running
    const url = SUGGEST_ENDPOINT + '?input=' + encodeURIComponent(query)
      + '&type=14&token=' + SUGGEST_TOKEN + '&count=' + String(SUGGEST_COUNT)
    const task = fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'referer': 'https://quote.eastmoney.com/',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('search endpoint answered HTTP ' + response.status)
        const body = await response.json()
        const rows = body?.QuotationCodeTable?.Data
        const out = []
        if (!Array.isArray(rows)) return out
        for (const row of rows) {
          const secid = typeof row?.QuoteID === 'string' ? row.QuoteID : ''
          if (!/^[01]\.\d{6}$/.test(secid)) continue
          // Stocks and bonds only: the search also offers indexes, funds,
          // futures and other markets.
          const typeName = String(row.SecurityTypeName ?? '')
          if (!typeName.includes('A') && !typeName.includes('债')) continue
          const code = String(row.Code ?? '')
          const name = String(row.Name ?? '')
          if (code === '' || name === '') continue
          out.push({ secid, code, name })
        }
        return out
      })
      .then(
        (value) => {
          searches.set(query, { at: Date.now(), value })
          pendingSearches.delete(query)
          return value
        },
        (error) => {
          pendingSearches.delete(query)
          throw error
        },
      )
    pendingSearches.set(query, task)
    return task
  }

  /**
   * Search by the exact text, then by progressively shorter prefixes, so a
   * near-miss name still produces something to choose from.
   * @param query - the text the user wrote.
   * @returns the rows and whether they came from a shortened prefix.
   */
  async function searchWidened(query) {
    const direct = await searchQuietly(query)
    if (direct.length > 0) return { rows: direct, fuzzy: false }
    const chars = Array.from(query)
    if (!/^[\u4e00-\u9fa5]+$/.test(query) || chars.length < 3) return { rows: [], fuzzy: false }
    for (let take = chars.length - 1; take >= 2; take -= 1) {
      const rows = await searchQuietly(chars.slice(0, take).join(''))
      if (rows.length > 0) return { rows, fuzzy: true }
    }
    return { rows: [], fuzzy: false }
  }

  /** Search, treating a transport failure as no results. */
  async function searchQuietly(query) {
    try {
      return await search(query)
    } catch (error) {
      ctx.logger.warn('stock-watch: symbol search failed for ' + query)
      return []
    }
  }

  /**
   * Resolve one request into a symbol, a candidate list, or nothing.
   * @param request - `{ kind: 'code' | 'name', value }`.
   * @returns `{ item }`, `{ candidates }`, or `{ none: true }`.
   */
  async function resolve(request) {
    const found = await searchWidened(request.value)
    if (found.rows.length === 0 && request.kind === 'code') {
      const guessed = secidOf(request.value)
      if (guessed !== undefined) {
        try {
          const item = await quote(guessed)
          return { item: { secid: guessed, code: request.value, name: item.name } }
        } catch (error) {
          ctx.logger.warn('stock-watch: quote lookup failed while resolving a code')
        }
      }
      return { none: true }
    }
    if (found.rows.length === 0) return { none: true }
    const exact = found.rows.find((entry) => entry.name === request.value || entry.code === request.value)
    if (exact !== undefined) return { item: exact }
    // A confident single hit is taken directly; anything reached by shortening
    // the text stays a choice, because a near miss is exactly what the user
    // asked to confirm.
    if (found.rows.length === 1 && !found.fuzzy) return { item: found.rows[0] }
    return { candidates: found.rows.slice(0, MAX_CANDIDATES) }
  }

  /** The fallback list, resolved from the row config. */
  async function fallbackSymbols() {
    const out = []
    for (const raw of fallbackCodes) {
      const request = symbolRequestOf(raw)
      if (request === undefined) continue
      const answer = await resolve(request)
      if (answer.item !== undefined) out.push(answer.item)
      else if (answer.candidates !== undefined && answer.candidates.length > 0) out.push(answer.candidates[0])
      else ctx.logger.warn('stock-watch: fallback symbol ' + raw + ' is unavailable')
    }
    return dedupe(out)
  }

  /** Apply one human message to the card state. */
  async function applyText(text) {
    const intent = intentOf(text)
    if (intent === 'close') {
      state.mode = 'off'
      state.candidates = []
      state.base = []
      state.query = ''
      state.revision += 1
      return
    }
    if (intent !== 'open') return
    const requests = requestsOf(text)
    if (requests.length === 0) {
      if (state.symbols.length === 0) {
        const symbols = await fallbackSymbols()
        if (symbols.length === 0) return
        state.symbols = symbols
      }
      state.mode = 'on'
      state.candidates = []
      state.revision += 1
      return
    }
    const resolved = []
    let ambiguous
    for (const request of requests) {
      const answer = await resolve(request)
      if (answer.item !== undefined) resolved.push(answer.item)
      else if (answer.candidates !== undefined && ambiguous === undefined) {
        ambiguous = { request, candidates: answer.candidates }
      }
    }
    if (ambiguous !== undefined) {
      state.base = dedupe(resolved)
      state.candidates = ambiguous.candidates
      state.query = ambiguous.request.value
      state.mode = 'choose'
      state.revision += 1
      return
    }
    if (resolved.length === 0) {
      state.query = requests.map((request) => request.value).join(' ')
      state.candidates = []
      state.base = []
      state.mode = 'miss'
      state.revision += 1
      return
    }
    state.symbols = dedupe(resolved)
    state.candidates = []
    state.base = []
    state.query = ''
    state.mode = 'on'
    state.revision += 1
  }

  // Messages are handled one at a time, so two quick commands cannot interleave.
  let queue = Promise.resolve()
  function schedule(text) {
    queue = queue
      .then(() => applyText(text))
      .catch((error) => {
        ctx.logger.warn('stock-watch: failed to apply a watch command')
        ctx.logger.warn(error)
      })
    return queue
  }

  ctx.on('session/event', (session, event) => {
    try {
      if (event === null || event === undefined || event.type !== 'user/message') return
      const data = event.data
      if (data === null || data === undefined) return
      // Human prompts carry the `user` source kind; anything a producer injected
      // (file-change notices, skill bodies, reminders) is not the user talking.
      if (data.source !== null && data.source !== undefined && typeof data.source.kind === 'string' && data.source.kind !== 'user') return
      const text = textOf(data.content)
      if (text === '') return
      if (intentOf(text) === null) return
      void schedule(text)
    } catch (error) {
      ctx.logger.warn('stock-watch: message scan failed')
      ctx.logger.warn(error)
    }
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' })
        res.end()
        return
      }
      try {
        const clock = shanghaiClock()
        const phase = sessionOf(clock)
        const head = {
          phase,
          // Outside the continuous session the page folds the card away; the
          // exact boundary turns into the next poll so nothing has to poll
          // blindly through the night.
          trading: autoHide ? phase === 'open' : true,
          intervalMs: INTERVALS[phase] ?? INTERVALS.open,
          recheckAt: Date.now() + Math.max(1, minutesUntilBoundary(clock)) * 60000,
          updatedAt: Date.now(),
          // Bumped by every accepted command, so the page can tell an explicit
          // request (show me the card) from the clock folding it away.
          revision: state.revision,
        }
        if (state.mode === 'off') {
          sendJson(res, 200, { ...head, ok: true, mode: 'off', items: [], failures: [] })
          return
        }
        if (state.mode === 'choose') {
          sendJson(res, 200, {
            ...head,
            intervalMs: IDLE_INTERVAL_MS,
            ok: true,
            mode: 'choose',
            query: state.query,
            candidates: state.candidates,
            items: [],
            failures: [],
          })
          return
        }
        if (state.mode === 'miss') {
          sendJson(res, 200, {
            ...head,
            intervalMs: IDLE_INTERVAL_MS,
            ok: true,
            mode: 'miss',
            query: state.query,
            items: [],
            failures: [],
          })
          return
        }
        const answers = await Promise.all(state.symbols.map(async (symbol) => {
          try {
            const item = await quote(symbol.secid)
            return { item: { ...item, code: symbol.code, name: symbol.name || item.name } }
          } catch (error) {
            const stale = quotes.get(symbol.secid)
            if (stale !== undefined) return { item: { ...stale.value, code: symbol.code, stale: true } }
            return { failure: { code: symbol.code, message: error instanceof Error ? error.message : String(error) } }
          }
        }))
        const items = []
        const failures = []
        for (const answer of answers) {
          if (answer.item !== undefined) items.push(answer.item)
          else if (answer.failure !== undefined) failures.push(answer.failure)
        }
        if (items.length === 0) {
          sendJson(res, 503, {
            ...head,
            ok: false,
            mode: 'on',
            items: [],
            failures,
            message: failures[0]?.message ?? 'quotes are unavailable',
          })
          return
        }
        sendJson(res, 200, { ...head, ok: true, mode: 'on', items, failures })
      } catch (error) {
        ctx.logger.warn('stock-watch: quote route failed')
        ctx.logger.warn(error)
        sendJson(res, 500, { ok: false, mode: 'off', message: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'stock-watch: card route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SELECT_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      // This exact route sits in front of the /api prefix and its cookie check,
      // so it carries its own same-origin fence and accepts only a candidate the
      // card is currently offering.
      if (!isSameOrigin(req)) {
        sendJson(res, 403, { ok: false, message: 'same-origin requests only' })
        return
      }
      const body = await readJsonBody(req, SELECT_BODY_LIMIT)
      const secid = typeof body?.secid === 'string' ? body.secid : ''
      const chosen = state.candidates.find((entry) => entry.secid === secid)
      if (chosen === undefined) {
        sendJson(res, 409, { ok: false, message: 'that candidate is no longer offered' })
        return
      }
      state.symbols = dedupe(state.base.concat(chosen))
      state.candidates = []
      state.base = []
      state.query = ''
      state.mode = 'on'
      state.revision += 1
      sendJson(res, 200, { ok: true, mode: 'on', symbol: chosen })
    },
  }), 'stock-watch: candidate route')
}
