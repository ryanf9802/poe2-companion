# PoE2 Companion

Get fast, sourced answers to Path of Exile 2 questions without leaving the game. Hover an item, press one hotkey, and read the answer in an overlay.

> Early development: nothing works yet. Work is tracked in [issues](https://github.com/ryanf9802/poe2-companion/issues) and [milestones](https://github.com/ryanf9802/poe2-companion/milestones), and accepted design is in [docs/decisions](docs/decisions/).

## Planned features

- **Item advisor:** which affix to tier up, whether to desecrate, which option to pick, with exact tier ranges for your item level.
- **Compare:** item A vs. item B for your build.
- **Mechanics answers:** sourced from poe2wiki.net and poe2db first, then Reddit and the official forums.
- **Knows your character:** class, ascendancy, skill and defences, so you never repeat yourself.

Windows only for now.

## Try it (development build)

Needs Node.js 22 or newer.

```
npm ci
npm start
```

1. Run Path of Exile 2 in **windowed fullscreen**.
2. Hover an item and press **Ctrl+Alt+D**. A panel opens with every modifier's tier, the best tier the item level allows, the next tier up, and the upgrades that add the most DPS or defence.
3. Press **Esc** or click back into the game to close it.

- The first start downloads the game data (a few seconds). After that it checks for newer data in the background.
- Every item you check is saved to `captures/`, which helps test the parser against real items.
- AI answers are optional: paste an Anthropic API key into the box at the bottom. It's checked, then stored encrypted on your PC.
- `npm run demo` shows a sample item without the game.
- Change the hotkey with the `POE2_HOTKEY` environment variable (Electron accelerator format, e.g. `Control+Shift+Q`).

## Contributing

Read [AGENTS.md](AGENTS.md) first. It covers the workflow for humans and AI agents alike.

## License and credits

Not affiliated with or endorsed by Grinding Gear Games. Game data comes from community sources, including [poe2wiki.net](https://www.poe2wiki.net) (CC BY-NC-SA) and Path of Building.
