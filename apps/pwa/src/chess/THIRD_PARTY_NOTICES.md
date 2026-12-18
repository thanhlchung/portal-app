# Third-party notices

This project is released under **GPL-3.0-only** (see [LICENSE](LICENSE)) because it
bundles Stockfish. The following components are used:

| Component | Version | Licence | Notes |
| --- | --- | --- | --- |
| Stockfish (multi-variant build from `stockfish.js`) | 10.0.2 | GPL-3.0 | Bundled in `apps/pwa/public/engine/`; full licence text in `apps/pwa/public/engine/COPYING.txt`. Source: <https://github.com/niklasf/stockfish.js> |
| chess.js | 1.4.0 | BSD-2-Clause | Move generation, FEN/PGN, check and mate detection |
| react-chessboard | 5.12.4 | MIT | Board interaction and the default SVG piece set |
| React / React DOM | 19.3.1 | MIT | UI runtime |
| Vite, Vitest, TypeScript, pnpm | build tooling | MIT / Apache-2.0 / MIT | Development only |
| Lichess puzzle database | current | CC0-1.0 | Puzzle positions, lines, ratings, popularity and themes. See <https://database.lichess.org/#puzzles> |

The Stockfish files are unmodified copies of the npm package
`stockfish.js@10.0.2`; `apps/pwa/public/engine/SOURCE.txt` records the exact
provenance. Third-party source packages retain their own licence files in
`node_modules`.

The app's own source code is available under GPL-3.0-only. The GPL requires
that the complete corresponding source be made available to anyone who receives
a built copy of the app. Publish this repository (or a link to it) alongside
the deployed PWA.
