# 0010: Rules for using the official trade site

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #34

## Context

Extends [0005](0005-game-interaction-limits.md). The upgrade finder (#35) needs live listings from the official PoE2 trade site. Findings are in the [issue #34 research comment](https://github.com/ryanf9802/poe2-companion/issues/34).

- GGG documents no trade search API. Its [developer docs](https://www.pathofexile.com/developer/docs) support only documented resources and prohibit reverse-engineering other endpoints (Terms of Use 7i). Exiled Exchange 2, Awakened PoE Trade and Path of Building all call `/api/trade2/*` anyway. GGG has not allowed or forbidden that by name, so it is a risk we accept knowingly, not a permission.
- GGG does document rate-limit headers, a `Retry-After` on 429, and revocation or restriction for frequent limit hits or many 4xx responses.
- Reading a player's PoE2 stash is not possible: documented stash endpoints are PoE1 only, and GGG is not accepting new OAuth applications.
- GGG documents a public Currency Exchange API (`web.poecdn.com/api/currency-exchange/poe2`) with hourly aggregates.
- Weighted-sum searches (`type: "weight"` stat groups) work on the PoE2 trade site, as Path of Building uses them.

## Decision

1. **Only on a player's action.** A trade request is made only after an explicit hotkey press or button click. No background polling, no timers, no refresh loops, no triggering from log or screen changes. One press may run one search and one fetch sequence needed to show its results, and never more than the limiter allows.
2. **Obey the rate-limit headers.** Parse `X-Rate-Limit-Policy`, `-Rules`, `-{rule}` and `-{rule}-State` on every response, keep a limiter per policy, and keep one request below each limit as a margin. Never hard-code limit numbers. Learn limits from the first request, one request in flight until known.
3. **Back off, don't queue.** On 429 wait at least `Retry-After`. If the wait is longer than a few seconds, stop and show "Rate limited, try again in N seconds" rather than silently queueing. Stop retrying after a small fixed number of 429s or any 403, and stop sending trade requests for the rest of that press.
4. **Few requests.** Fetch at most 10 listings per call and only the top results by our ranking. Cache search results and listings for the lifetime of the open panel. Never re-run an identical search within the rate window.
5. **Identify ourselves.** Send `User-Agent: poe2-companion/<version> (contact: <project contact>)`. Never send a browser User-Agent. Never ask for, store or send the player's POESESSID or session cookies.
6. **Never trade for the player.** The app copies a listing's whisper to the clipboard with one key action. The player pastes and sends it in game. The app never sends whispers, never buys, and never opens or interacts with the trade window (extends 0005).
7. **Budget is entered by the player.** No account access in v1. If GGG later documents PoE2 stash or currency scopes and re-opens registration, a new decision record covers it. Any OAuth use must be a public client with PKCE and no embedded secrets.
8. **Currency rates.** Default source is GGG's documented Currency Exchange API (hourly, cached for an hour, normalised to one base currency). A live `/api/trade2/exchange` request is allowed only from an explicit "check price now" action and counts toward the trade limits. poe.ninja or poe2scout are optional fallbacks: only through a thin adapter, cached at least an hour, with a contact User-Agent, and never required for the feature to work. Every rate shown carries its source and age, and the answer says so when rates are stale or missing (principle 4).
9. **Transparency.** The first trade search shows a one-time note saying what is sent to the trade site (the search, not account details) and that the app is unaffiliated with GGG. Show "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." in the app.
10. **Kill switch.** Trade access is behind one setting and a remotely readable "trade disabled" flag in the data release (decision 0003), so we can switch it off quickly if GGG objects or changes rules.

## Consequences

- The upgrade finder is slower and sparser than a full market scan, by design. It shows a few ranked results with price, not exhaustive listings.
- We depend on an undocumented endpoint. If GGG objects, closes it, or documents something different, we switch trade off and fall back to opening a pre-built trade link for the player to run themselves.
- Budget needs one extra input from the player.
- Open questions for the maintainer: (a) accept the undocumented-endpoint risk, or ship v1 as "open the trade search in the browser for the player" only; (b) whether to ask GGG for written confirmation (support or developer contact) before release; (c) project contact address for the User-Agent.
