# pump-paper-free

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/barubinan123-boop/pump-paper-free/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/barubinan123-boop/pump-paper-free/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

A deterministic pump.fun paper-trading bot for the six-hour replay. Main entries are small and diversified: young curves (at most 450 slots old) that already hold at least 10 SOL of real reserves, have at least 25 distinct buyer wallets, a buy/sell volume ratio of at least 1.5, no creator selling, and a price runup of at most 2.2x from creation, sized at most 0.25 SOL and under the 1%-of-real-reserve cap. Exits are take-profit at 1.25x mark-to-cost, stop-loss at 0.82x, a trailing stop armed at 1.2x, plus stale-curve and max-hold rotation. When the distinct-mint pace falls behind the 20-coin guardrail pace, the bot adds one tiny 0.012 SOL round trip on a fresh curve. One round trip per mint, at most five open positions, no clock or randomness in any decision. The vendored `vendor/makefun-bot.ts` is the kit SDK shim, copied as its header instructs.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/replay/v2 protocol on stdin/stdout: it reads hello/batch lines and replies with one orders line per batch.

---

<sub>Entered on [make.fun](https://make.fun/?ref=s0awek38&utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
