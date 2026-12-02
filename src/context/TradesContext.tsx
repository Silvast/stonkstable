import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ParsedOrder } from '../utils/nordnetParser';
import { Trade, TradeGoal, TradeLeg, splitForClose, toTrade } from '../utils/trades';
import {
  TRADES_KEY,
  TRADE_GOAL_KEY,
  clearTrades,
  loadTradeGoal,
  loadTrades,
  saveTradeGoal,
  saveTrades,
} from '../utils/tradesStorage';
import { useAuth } from './AuthContext';
import {
  CloudTrade,
  createCloudTrade,
  deleteCloudTrades,
  listCloudTrades,
  updateCloudTrade,
} from '../utils/tradesCloud';
import { loadCloudTradeGoal, saveCloudTradeGoal } from '../utils/settingsCloud';

interface TradesValue {
  trades: Trade[];
  /** open positions, newest opening first */
  open: Trade[];
  /** closed trades, newest close first */
  closed: Trade[];
  goal: TradeGoal | null;
  addTrade: (trade: Omit<Trade, 'id' | 'createdAt'>) => Trade;
  closeTrade: (id: string, leg: TradeLeg, quantity?: number) => void;
  reopenTrade: (id: string) => void;
  updateTrade: (id: string, patch: Partial<Trade>) => void;
  removeTrade: (id: string) => void;
  restoreTrade: (trade: Trade) => void;
  setGoal: (goal: TradeGoal | null) => void;
  /** an open position this sell order could close, oldest first */
  findOpenMatch: (order: ParsedOrder) => Trade | null;
  /** true once the list shown is the one stored in the signed-in account */
  synced: boolean;
  syncing: boolean;
  syncError: string | null;
  clearSyncError: () => void;
}

const LOAD_ERROR = "Couldn't load trades from your account";
const SAVE_ERROR = "Couldn't save to your account, try again";
const REFRESH_INTERVAL_MS = 30_000;

const sameTrade = (a: Trade, b: Trade) => JSON.stringify(a) === JSON.stringify(b);

const byOpenedDescending = (a: Trade, b: Trade) => b.open.date.localeCompare(a.open.date);
const byClosedDescending = (a: Trade, b: Trade) => (b.close?.date ?? '').localeCompare(a.close?.date ?? '');

const sameInstrument = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameAccount = (a?: string, b?: string) => !a || !b || a.trim() === b.trim();

const TradesContext = createContext<TradesValue | null>(null);

export const TradesProvider = ({ children }: { children: React.ReactNode }) => {
  const { status } = useAuth();
  const signedIn = status === 'signedIn';

  const [state, setState] = useState(() => ({ list: loadTrades(), local: true }));
  const trades = state.list;
  const [goalState, setGoalRaw] = useState(() => ({ goal: loadTradeGoal(), local: true }));
  const goal = goalState.goal;
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const current = useRef(trades);
  const lastPersisted = useRef(trades);
  const lastPersistedGoal = useRef<TradeGoal | null>(goal);
  const signedInRef = useRef(signedIn);
  /** bumps on every sign-in/out so stale cloud replies are dropped */
  const session = useRef(0);
  const syncedSession = useRef<number | null>(null);
  /** what the account holds, by trade id: its row id and last saved version */
  const cloud = useRef(new Map<string, CloudTrade>());
  /** cloud writes run one after another so a create always lands before its update */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pendingWrites = useRef(0);
  const lastCloudLoad = useRef(0);

  const stateLocal = useRef(true);
  const goalLocal = useRef(true);
  const currentGoal = useRef<TradeGoal | null>(goal);

  const setGoalStore = useCallback((next: { goal: TradeGoal | null; local: boolean }) => {
    currentGoal.current = next.goal;
    goalLocal.current = next.local;
    setGoalRaw(next);
  }, []);

  const commit = useCallback((next: Trade[], local = stateLocal.current) => {
    current.current = next;
    stateLocal.current = local;
    setState({ list: next, local });
  }, []);

  const applyCloudList = useCallback((rows: CloudTrade[]) => {
    const byId = new Map<string, CloudTrade>();
    for (const row of rows) {
      if (!byId.has(row.trade.id)) byId.set(row.trade.id, row);
    }
    cloud.current = byId;
    commit([...byId.values()].map(row => row.trade), false);
  }, [commit]);

  const reloadFromAccount = useCallback((mySession: number) => {
    listCloudTrades()
      .then(rows => {
        if (session.current === mySession && pendingWrites.current === 0) applyCloudList(rows);
      })
      .catch(() => undefined);
  }, [applyCloudList]);

  /** Write the difference between what the account holds and `next`. */
  const pushToAccount = useCallback((next: Trade[]) => {
    const mySession = session.current;
    pendingWrites.current += 1;

    queue.current = queue.current.then(async () => {
      if (session.current !== mySession) return;
      try {
        const known = cloud.current;
        const nextIds = new Set(next.map(trade => trade.id));

        for (const trade of next) {
          const saved = known.get(trade.id);
          if (!saved) {
            known.set(trade.id, await createCloudTrade(trade));
          } else if (!sameTrade(saved.trade, trade)) {
            await updateCloudTrade(saved.rowId, trade);
            known.set(trade.id, { rowId: saved.rowId, trade });
          }
        }

        const gone = [...known.values()].filter(row => !nextIds.has(row.trade.id));
        if (gone.length > 0) {
          await deleteCloudTrades(gone.map(row => row.rowId));
          gone.forEach(row => known.delete(row.trade.id));
        }
      } catch {
        if (session.current !== mySession) return;
        setSyncError(SAVE_ERROR);
        pendingWrites.current -= 1;
        reloadFromAccount(mySession);
        return;
      }
      pendingWrites.current -= 1;
    });
  }, [reloadFromAccount]);

  useEffect(() => {
    if (state.list === lastPersisted.current) return;
    lastPersisted.current = state.list;
    if (state.local) {
      saveTrades(state.list);
    }
  }, [state]);

  useEffect(() => {
    if (goal === lastPersistedGoal.current) return;
    lastPersistedGoal.current = goal;
    if (goalState.local) {
      saveTradeGoal(goal);
    }
  }, [goal, goalState.local]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!stateLocal.current) return;
      if (event.key === TRADES_KEY) {
        const loaded = loadTrades();
        lastPersisted.current = loaded;
        commit(loaded, true);
        return;
      }
      if (event.key === TRADE_GOAL_KEY) {
        const loaded = loadTradeGoal();
        lastPersistedGoal.current = loaded;
        setGoalStore({ goal: loaded, local: true });
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [commit]);

  useEffect(() => {
    signedInRef.current = signedIn;

    if (!signedIn) {
      if (syncedSession.current === null) return;
      session.current += 1;
      syncedSession.current = null;
      cloud.current = new Map();
      queue.current = Promise.resolve();
      pendingWrites.current = 0;
      const local = loadTrades();
      lastPersisted.current = local;
      commit(local, true);
      const localGoal = loadTradeGoal();
      lastPersistedGoal.current = localGoal;
      setGoalStore({ goal: localGoal, local: true });
      setSyncing(false);
      return;
    }

    if (syncedSession.current === session.current) return;
    const mySession = session.current;
    syncedSession.current = mySession;

    const syncWithAccount = async () => {
      setSyncing(true);
      lastCloudLoad.current = Date.now();
      try {
        const [rows, cloudGoal] = await Promise.all([listCloudTrades(), loadCloudTradeGoal()]);
        const inCloud = new Set(rows.map(row => row.trade.id));
        const toUpload = loadTrades().filter(trade => !inCloud.has(trade.id));
        const results = await Promise.allSettled(toUpload.map(trade => createCloudTrade(trade)));

        const localGoal = loadTradeGoal();
        let goalToShow = cloudGoal;
        let goalUploaded = true;
        if (!cloudGoal && localGoal) {
          goalUploaded = await saveCloudTradeGoal(localGoal).then(() => true, () => false);
          if (goalUploaded) goalToShow = localGoal;
        }
        if (session.current !== mySession) return;

        const uploaded = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []));
        applyCloudList([...rows, ...uploaded]);
        if (goalUploaded) {
          lastPersistedGoal.current = goalToShow;
          setGoalStore({ goal: goalToShow, local: false });
          saveTradeGoal(null);
        }

        if (uploaded.length === toUpload.length) {
          clearTrades();
        } else {
          setSyncError(SAVE_ERROR);
        }
      } catch {
        // Keep the browser's own list (and keep saving it locally) when the account can't be read.
        if (session.current === mySession) setSyncError(LOAD_ERROR);
      } finally {
        if (session.current === mySession) setSyncing(false);
      }
    };

    syncWithAccount();
  }, [signedIn, commit, applyCloudList]);

  useEffect(() => {
    if (!signedIn) return;

    const refresh = () => {
      if (document.visibilityState === 'hidden' || stateLocal.current) return;
      if (Date.now() - lastCloudLoad.current < REFRESH_INTERVAL_MS) return;
      lastCloudLoad.current = Date.now();
      reloadFromAccount(session.current);
    };

    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [signedIn, reloadFromAccount]);

  /** A change made by the user: shown at once, then saved to the account when signed in. */
  const change = useCallback((next: Trade[]) => {
    commit(next);
    if (!stateLocal.current) pushToAccount(next);
  }, [commit, pushToAccount]);

  const addTrade = useCallback((input: Omit<Trade, 'id' | 'createdAt'>) => {
    const trade = toTrade(input);
    change([...current.current, trade]);
    return trade;
  }, [change]);

  const closeTrade = useCallback((id: string, leg: TradeLeg, quantity?: number) => {
    const trade = current.current.find(existing => existing.id === id);
    if (!trade) return;

    const [closed, remaining] = splitForClose(trade, quantity ?? trade.quantity, leg);
    change([...current.current.filter(existing => existing.id !== id), ...(remaining ? [remaining] : []), closed]);
  }, [change]);

  const reopenTrade = useCallback((id: string) => {
    const trade = current.current.find(existing => existing.id === id);
    if (!trade?.close) return;
    change(current.current.map(existing => (existing.id === id ? { ...existing, close: undefined } : existing)));
  }, [change]);

  const updateTrade = useCallback((id: string, patch: Partial<Trade>) => {
    change(current.current.map(existing => (existing.id === id ? { ...existing, ...patch, id: existing.id } : existing)));
  }, [change]);

  const removeTrade = useCallback((id: string) => {
    change(current.current.filter(existing => existing.id !== id));
  }, [change]);

  const restoreTrade = useCallback((trade: Trade) => {
    if (current.current.some(existing => existing.id === trade.id)) return;
    change([...current.current, trade]);
  }, [change]);

  const setGoal = useCallback((next: TradeGoal | null) => {
    if (goalLocal.current) {
      setGoalStore({ goal: next, local: true });
      return;
    }
    const mySession = session.current;
    const previous = currentGoal.current;
    lastPersistedGoal.current = next;
    setGoalStore({ goal: next, local: false });
    saveCloudTradeGoal(next).catch(() => {
      if (session.current !== mySession) return;
      lastPersistedGoal.current = previous;
      setGoalStore({ goal: previous, local: false });
      setSyncError(SAVE_ERROR);
    });
  }, []);

  const clearSyncError = useCallback(() => setSyncError(null), []);

  const open = useMemo(
    () => trades.filter(trade => !trade.close).sort(byOpenedDescending),
    [trades]
  );

  const closed = useMemo(
    () => trades.filter(trade => trade.close).sort(byClosedDescending),
    [trades]
  );

  const findOpenMatch = useCallback((order: ParsedOrder) => {
    const matches = open.filter(trade =>
      sameInstrument(trade.instrument, order.instrument) &&
      sameAccount(trade.account, order.account) &&
      trade.quantity >= order.quantity
    );
    return matches[matches.length - 1] ?? null;
  }, [open]);

  const value = useMemo<TradesValue>(() => ({
    trades,
    open,
    closed,
    goal,
    addTrade,
    closeTrade,
    reopenTrade,
    updateTrade,
    removeTrade,
    restoreTrade,
    setGoal,
    findOpenMatch,
    synced: signedIn && !state.local,
    syncing,
    syncError,
    clearSyncError,
  }), [trades, open, closed, goal, addTrade, closeTrade, reopenTrade, updateTrade, removeTrade, restoreTrade, setGoal, findOpenMatch, signedIn, state.local, syncing, syncError, clearSyncError]);

  return (
    <TradesContext.Provider value={value}>
      {children}
    </TradesContext.Provider>
  );
};

export const useTrades = (): TradesValue => {
  const context = useContext(TradesContext);
  if (!context) {
    throw new Error('useTrades must be used within a TradesProvider');
  }
  return context;
};