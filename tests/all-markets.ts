// The shipped build trades BTCUSD only. Tests of the dormant gold / EUR code import this first to switch all three markets on.
// node --test runs each file in its own process, so this never leaks into the BTC-only tests.
import { SYMBOL_IDS, STREAMED } from '../src/symbols.ts';
for (const list of [SYMBOL_IDS, STREAMED]) list.splice(0, list.length, 'XAUUSD', 'BTCUSD', 'EURUSD');
