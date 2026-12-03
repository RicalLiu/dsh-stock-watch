# 📈 dsh-stock-watch

[简体中文](README.zh-CN.md) · **English**

An intraday stock card for the **DeepSeek Harness (DSH) Web GUI**: a small trend strip pinned to the bottom of the left sidebar, drawn like a task-manager graph, and driven entirely by what you type in the chat.

Built and verified against **DSH `0.2.2-rc.5`** (Desktop profile, Web GUI).

![The card on a light and a dark sidebar](docs/preview.svg)

## ✨ Features

- **Conversation-driven** — say 「盯盘 …」 in *any* session and the card appears; say 「休市」 and it goes away. The Host half reads your own messages (`session/event` → `user/message`), so nothing waits on the model to relay anything.
- **Codes or names** — `盯盘 600519`, `盯盘 贵州茅台 宁德时代`, `盯盘 茂莱转债`. A-share stocks and convertible bonds both resolve against Eastmoney's public search; indexes, funds, HK and US listings are filtered out.
- **Asks when it is unsure** — a near miss such as `盯盘 茅台酱` is widened to a prefix search and the card turns into a four-row candidate list; one click starts watching. A name that matches nothing shows a short "没找到" line instead of failing silently.
- **Reads like a CPU meter** — one thin line that grows through the session, a soft area fill against the previous close, a faint dashed baseline and a dot at the latest price. No axes, no candles.
- **Direction never rides on red/green** — up versus down is carried by the sign of the percentage and by which side of the baseline the area fills; the price sits top-left and the change top-right in exactly the same type style.
- **A skin that follows the day** — up to +3 % the card wears 青瓷 (celadon, a quiet green); above +3 % it switches to 霾蓝 (haze blue). The line, the fill, the dot, the grip and a faint card tint all follow, and each skin keeps a light and a dark depth so the accent stays legible on either sidebar.
- **Double-click to fold away** — the card collapses into a 12px grip, and double-clicking that grip brings it back. A single click cycles symbols when more than one is watched.
- **Folds itself outside the session** — outside 09:30–11:30 and 13:00–15:00 on weekdays the card folds into the same grip and unfolds again at the next open. It only reacts to the boundary, so a card you unfolded after the close stays open until the next session starts. Set `autoHide: false` to keep it on screen around the clock.
- **Same-origin only** — the page asks one local route; the Host half is the only part that talks to the provider, so there is no CORS, no key, and no request budget of the page's own.
- **Refresh that knows the clock** — 15 s while the session is open, 60 s at lunch, 120 s before the open, 5 min after the close; polling pauses while the page is hidden.

## 📥 Install

Requires DSH `0.2.2` or newer and [pnpm](https://pnpm.io/installation).

**Through the GUI** — clone or download this repository, then **Settings → Plugins → Add plugin**, pick the `dsh-stock-watch` directory, and enable it.

**Through the CLI**:

```sh
git clone https://github.com/RicalLiu/dsh-stock-watch.git
dsh plugin --profile web add ./dsh-stock-watch
```

`dsh plugin` forwards to pnpm, so the package lands in the profile's dependencies; the bundle also has to be listed in that profile's `dsh.profile.bundles` (`~/.dsh/profiles/<profile>/package.json`) so its patch layer composes:

```json
{
  "dsh": { "profile": { "bundles": ["…", "dsh-stock-watch"] } }
}
```

Restart the app, or toggle the plugin once in the Plugins page, which re-composes the profile without a restart. Then refresh the page.

## 🕹 Usage

Say this in any conversation:

| You type | What happens |
| --- | --- |
| `盯盘` | The card appears and watches the default list from `config.codes` |
| `盯盘 600519` | Watches 贵州茅台 only |
| `盯盘 贵州茅台 宁德时代` | Watches both; click the card to switch |
| `盯盘 茂莱转债` | Works for convertible bonds too |
| `盯盘 茅台酱` | Wrong or ambiguous name → candidate list to pick from |
| `休市` | The card goes away; the list is kept, so a bare `盯盘` brings it back |

Mouse and keyboard:

| Gesture | Effect |
| --- | --- |
| Single click | Cycle to the next symbol (delayed 240 ms to tell it apart from a double click) |
| Double click | Fold the card into a thin grip |
| Double click the grip | Unfold |

Trigger words: `盯盘` / `盯一下` / `盯着` / `开始盯` / `帮我盯` / `关注一下`. Closing word: `休市` (any message containing it).

## ⚙️ Configuration

Only the fallback list and the outside-hours behaviour:

```yaml
- insert:
    - id: stock-watch
      name: dsh-stock-watch
      config:
        autoHide: true          # fold away outside 09:30–11:30 / 13:00–15:00
        codes:
          - "1.600519"   # market.code: 1 = Shanghai, 0 = Shenzhen
```

`codes` also accepts `sh600519`, `600519`, `600519.SH`, `sz000001`, or a Chinese name. Keep it to stocks and bonds: indexes are filtered out on purpose.

## 🧩 How it works

| Half | File | Role |
| --- | --- | --- |
| Host | `index.js` | Watches `session/event` for your own messages, resolves names through Eastmoney search, fetches one-minute series, and serves `GET /api/stock-watch` plus `POST /api/stock-watch/select`. |
| Browser | `client.js` | Registers into the `sidebar.footer.action` slot and renders the chart, the candidate list, the "not found" line, or nothing, following the Host's `mode`. |

The card state — off, on, choose, miss — lives in the Host process. That is what makes 「盯盘」 and 「休市」 work from any session without touching the model's turn.

Quotes come from `push2his.eastmoney.com` (public, no credential) and names from `searchapi.eastmoney.com` (public, no credential). The Host caches quotes for 4 s and search answers for 10 min.

## ⚠️ Limitations

- **State is in memory** — restarting DSH leaves the card off until you say `盯盘` again.
- **Data is informational** — quotes come from a public endpoint, are not exchange-licensed, and must not drive trading decisions.
- **Scope** — A-share stocks and convertible bonds only; indexes, funds, HK and US listings are filtered out by design.
- **Closing is literal** — any message containing `休市` closes the card.
- **Network** — the Host needs to reach `eastmoney.com`; behind a proxy that blocks it, the card shows `—` and the failure reason in its tooltip.

## 📄 License

[MIT](LICENSE)
