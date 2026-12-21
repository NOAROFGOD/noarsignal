import type { SignalState } from '../types.ts';

const ALLOWED: Record<SignalState, SignalState[]> = {
  WAITING: ['CONFIRMED', 'INVALIDATED', 'EXPIRED'],
  CONFIRMED: ['ACTIVE', 'INVALIDATED', 'EXPIRED'],
  ACTIVE: ['TP1_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED'],
  TP1_HIT: ['TP2_HIT', 'SL_HIT', 'EXPIRED'],   // SL_HIT after TP1 = stopped at (trailed) stop
  TP2_HIT: ['TP3_HIT', 'SL_HIT', 'EXPIRED'],
  TP3_HIT: [],
  SL_HIT: [],
  INVALIDATED: [],
  EXPIRED: [],
};

export function canTransition(from: SignalState, to: SignalState): boolean {
  return ALLOWED[from].includes(to);
}

export function isTerminal(s: SignalState): boolean {
  return ALLOWED[s].length === 0;
}

export function assertTransition(from: SignalState, to: SignalState): void {
  if (!canTransition(from, to)) throw new Error(`Illegal signal transition ${from} -> ${to}`);
}
