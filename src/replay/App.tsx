import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Activity, ArrowDownRight, ArrowUpRight, CandlestickChart, ChartLine, ChartNoAxesCombined, Check, ChevronDown, Clock3,
  Crosshair, Download, Gauge, GripHorizontal, GripVertical, History, Landmark, LayoutGrid, Minus, PanelRightClose, PanelRightOpen, Pause, Pencil, Play, RotateCcw, Settings2,
  ShieldCheck, SlidersHorizontal, StepBack, StepForward, Upload, X,
} from 'lucide-react';
import { GoldChart } from './components/GoldChart';
import {
  aggregateCandles, DEFAULT_SETTINGS, entryFill, exitFill, floatingPnl, formatMoney, formatPrice,
  inferTimeframe, REPLAY_SYMBOLS, TIMEFRAMES, timeframeSeconds, type Candle, type DataSet, type PendingKind, type ReplaySymbol,
  type ChartPaneSettings, type Settings, type Side, type Trade,
} from './domain';
import { defaultSimulation, exportSimulatedCsv, importSimulatedCsv, simulationParameters } from './lib/simulatedCandles';
import { importReplayM1Csv } from './lib/importedCandles';
import { bidEntryPrice, bidExitPrice, bidFloatingPnl, processBidCandle } from './lib/bidAsk';
import { loadCandles, loadSession, saveCandles, saveSession, type ReplayPartial } from './lib/persistence';
import { advanceMinuteTrades, missingMinutes, partialMinute, processPriceMovement, replayBucket } from './lib/replay';
import { DEFAULT_BOTTOM_EMA_SELL } from './lib/bottomEmaSell';
import { BottomEmaSettings } from './components/BottomEmaSettings';
import { IndicatorsPanel } from './components/IndicatorsPanel';
import { ChartSettings } from './components/ChartSettings';
import { DEFAULT_CHART_APPEARANCE } from './lib/chartAppearance';

const SPEEDS = [0.25, 0.5, 1, 3, 10];
const LAYOUT_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12];
const layoutColumns = (count: number, mode: string) => mode === 'columns' ? count : mode === 'rows' ? 1 : mode === 'left' || mode === 'right' ? 2 : mode === 'top' || mode === 'bottom' ? count - 1 : Math.ceil(Math.sqrt(count));
const layoutRows = (count: number, mode: string) => mode === 'left' || mode === 'right' ? count - 1 : mode === 'top' || mode === 'bottom' ? 2 : Math.ceil(count / layoutColumns(count, mode));
const layoutPosition = (count: number, mode: string, index: number): CSSProperties => {
  if (mode === 'left') return index === 0 ? { gridColumn: 1, gridRow: `1 / span ${count - 1}` } : { gridColumn: 2, gridRow: index };
  if (mode === 'right') return index === count - 1 ? { gridColumn: 2, gridRow: `1 / span ${count - 1}` } : { gridColumn: 1, gridRow: index + 1 };
  if (mode === 'top') return index === 0 ? { gridColumn: `1 / span ${count - 1}`, gridRow: 1 } : { gridColumn: index, gridRow: 2 };
  if (mode === 'bottom') return index === count - 1 ? { gridColumn: `1 / span ${count - 1}`, gridRow: 2 } : { gridColumn: index + 1, gridRow: 1 };
  return {};
};
const makePane = (settings: Settings): ChartPaneSettings => ({ timeframe: settings.timeframe, indicators: [], drawings: [], levels: [], showEma: false, showVwap: false, showBottomEmaSell: false, bottomEmaSell: { ...DEFAULT_BOTTOM_EMA_SELL } });
const paneSettings = (settings: Settings, index: number): ChartPaneSettings => index === 0 ? settings : settings.chartPanes[index - 1] ?? makePane(settings);
const createId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const toInputDate = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
const dayLabel = (time: number) => new Date(time * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';

function snapStop(side: Side, entry: number, value: number): number | undefined {
  return value > 0 && (side === 'buy' ? value < entry : value > entry) ? value : undefined;
}

function snapTarget(side: Side, entry: number, value: number): number | undefined {
  return value > 0 && (side === 'buy' ? value > entry : value < entry) ? value : undefined;
}

function settleTrade(trade: Trade, rawExit: number, time: number, spread: number, slippage: number): Trade {
  const exitPrice = exitFill(rawExit, trade.side, spread, slippage);
  const direction = trade.side === 'buy' ? 1 : -1;
  const pnl = trade.realizedPnl + (exitPrice - trade.entryPrice) * direction * trade.remainingLots * trade.contractSize;
  return { ...trade, status: 'closed', closedAt: time, exitPrice, pnl, remainingLots: 0 };
}

function processCandle(trades: Trade[], candle: Candle, spread: number, slippage: number): Trade[] {
  const updatedTrades = trades.map(trade => {
    if (trade.status === 'pending') {
      const pendingPrice = trade.orderPrice ?? trade.entryPrice;
      const triggered = trade.orderKind === 'limit'
        ? (trade.side === 'buy' ? candle.low <= pendingPrice : candle.high >= pendingPrice)
        : (trade.side === 'buy' ? candle.high >= pendingPrice : candle.low <= pendingPrice);
      if (!triggered) return trade;
      const gapFill = trade.orderKind === 'limit'
        ? trade.side === 'buy' ? Math.min(pendingPrice, candle.open) : Math.max(pendingPrice, candle.open)
        : trade.side === 'buy' ? Math.max(pendingPrice, candle.open) : Math.min(pendingPrice, candle.open);
      const entryPrice = entryFill(gapFill, trade.side, spread, slippage);
      return { ...trade, status: 'open' as const, openedAt: candle.time, entryPrice, initialRisk: trade.stopLoss === undefined ? undefined : Math.abs(entryPrice - trade.stopLoss) };
    }
    if (trade.status !== 'open' || candle.time <= trade.openedAt) return trade;
    const stopHit = trade.stopLoss !== undefined && (trade.side === 'buy' ? candle.low <= trade.stopLoss : candle.high >= trade.stopLoss);
    const targetHit = trade.takeProfit !== undefined && (trade.side === 'buy' ? candle.high >= trade.takeProfit : candle.low <= trade.takeProfit);
    if (stopHit) {
      const gapExit = trade.side === 'buy' ? Math.min(trade.stopLoss!, candle.open) : Math.max(trade.stopLoss!, candle.open);
      return settleTrade(trade, gapExit, candle.time, spread, slippage);
    }
    if (targetHit) {
      const gapExit = trade.side === 'buy' ? Math.max(trade.takeProfit!, candle.open) : Math.min(trade.takeProfit!, candle.open);
      return settleTrade(trade, gapExit, candle.time, spread, slippage);
    }
    if (trade.trailingDistance && trade.trailingDistance > 0) {
      const stopLoss = trade.side === 'buy' ? Math.max(trade.stopLoss ?? -Infinity, candle.close - trade.trailingDistance) : Math.min(trade.stopLoss ?? Infinity, candle.close + trade.trailingDistance);
      return stopLoss === trade.stopLoss ? trade : { ...trade, stopLoss };
    }
    return trade;
  });
  return updatedTrades.some((trade, index) => trade !== trades[index]) ? updatedTrades : trades;
}

function drawEquityCurve(trades: Trade[]) {
  const closed = trades.filter(trade => trade.status === 'closed').sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  if (!closed.length) return null;
  const points = [0, ...closed.map(trade => trade.pnl ?? 0)].reduce<number[]>((values, value) => [...values, (values.at(-1) ?? 0) + value], []);
  const minimum = Math.min(...points, 0);
  const maximum = Math.max(...points, 0);
  const span = Math.max(1, maximum - minimum);
  const yPoints = points.map(point => 94 - (point - minimum) / span * 82);
  return closed.map((trade, index) => {
    const startX = index / closed.length * 100;
    const endX = (index + 1) / closed.length * 100;
    const startY = yPoints[index];
    const endY = yPoints[index + 1];
    return {
      points: `${startX},${startY} ${endX},${endY}`,
      area: `${startX},100 ${startX},${startY} ${endX},${endY} ${endX},100`,
      color: (trade.pnl ?? 0) < 0 ? '#de5b56' : '#39ff14',
    };
  });
}

function IconButton({ title, active, disabled, onClick, children }: { title: string; active?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`icon-button${active ? ' is-active' : ''}`} title={title} aria-label={title} aria-pressed={active} disabled={disabled} onClick={onClick}>{children}</button>;
}

function App({ userId }: { userId: string }) {
  const [symbol, setSymbol] = useState<ReplaySymbol>('XAUUSD');
  const [showPrevious, setShowPrevious] = useState(false);
  const hasPrevious = useMemo(() => Boolean(loadSession(userId)), [userId]);
  return <ReplayWorkspace key={`${userId}:${symbol}:${showPrevious}`} userId={userId} symbol={symbol} onSymbolChange={next => { setShowPrevious(false); setSymbol(next); }} showPrevious={showPrevious} hasPrevious={hasPrevious} onTogglePrevious={() => setShowPrevious(current => !current)} />;
}

function ReplayWorkspace({ userId, symbol, onSymbolChange, showPrevious, hasPrevious, onTogglePrevious }: { userId: string; symbol: ReplaySymbol; onSymbolChange: (symbol: ReplaySymbol) => void; showPrevious: boolean; hasPrevious: boolean; onTogglePrevious: () => void }) {
  const simulationUserId = `simulation-v1:${userId}`;
  const saved = useMemo(() => loadSession(showPrevious ? userId : simulationUserId, symbol), [simulationUserId, symbol, showPrevious, userId]);
  const [settings, setSettings] = useState<Settings>(saved ? { ...DEFAULT_SETTINGS, ...saved.settings, speed: SPEEDS.includes(saved.settings.speed) ? saved.settings.speed : 1, bottomEmaSell: { ...DEFAULT_BOTTOM_EMA_SELL, ...saved.settings.bottomEmaSell }, playing: false } : DEFAULT_SETTINGS);
  const [replayPartial, setReplayPartial] = useState<ReplayPartial | null>(saved?.replayPartial ?? null);
  const [dataSet, setDataSet] = useState<DataSet | null>(null);
  const [trades, setTrades] = useState<Trade[]>(saved?.trades ?? []);
  const [fileName, setFileName] = useState(saved?.fileName ?? '');
  const [sourceType, setSourceType] = useState<'simulated' | 'imported'>(showPrevious ? 'imported' : saved?.sourceType ?? (symbol === 'XAUUSD' ? 'simulated' : 'imported'));
  const [isImporting, setIsImporting] = useState(false);
  const [notice, setNotice] = useState('');
  const [editingBalance, setEditingBalance] = useState(false);
  const [balanceInput, setBalanceInput] = useState('');
  const [balanceError, setBalanceError] = useState('');
  const [drawMode, setDrawMode] = useState(false);
  const [activeTab, setActiveTab] = useState<'positions' | 'history'>('positions');
  const [showSettings, setShowSettings] = useState(false);
  const [showChartSettings, setShowChartSettings] = useState(false);
  const [orderMinimized, setOrderMinimized] = useState(false);
  const [bottomSettingsId, setBottomSettingsId] = useState<string | null>(null);
  const [activePane, setActivePane] = useState(0);
  const [showLayouts, setShowLayouts] = useState(false);
  const [showIndicators, setShowIndicators] = useState(false);
  const [indicatorEditingId, setIndicatorEditingId] = useState<string | null>(null);
  const indicatorButtonRef = useRef<HTMLButtonElement>(null);
  const indicatorMenuRef = useRef<HTMLDivElement>(null);
  const [layoutCountRaw, layoutModeRaw] = (settings.chartLayout || '1-grid').split('-');
  const layoutCount = LAYOUT_COUNTS.includes(Number(layoutCountRaw)) ? Number(layoutCountRaw) : 1;
  const layoutMode = ['grid', 'columns', 'rows', 'left', 'right', 'top', 'bottom'].includes(layoutModeRaw) ? layoutModeRaw : 'grid';
  const activePaneIndex = Math.min(activePane, layoutCount - 1);
  const activeChart = paneSettings(settings, activePaneIndex);
  const activeAppearance = activeChart.chartAppearance ?? DEFAULT_CHART_APPEARANCE;
  const selectedBottomIndicator = activeChart.indicators.find(indicator => indicator.instanceId === bottomSettingsId && indicator.id === 'bottomEmaSell');
  const updateIndicators = (indicators: typeof activeChart.indicators) => {
    if (bottomSettingsId && !indicators.some(indicator => indicator.instanceId === bottomSettingsId)) setBottomSettingsId(null);
    updatePane(activePaneIndex, pane => ({ ...pane, indicators }));
  };
  const updatePane = (index: number, update: (pane: ChartPaneSettings) => ChartPaneSettings) => {
    setSettings(current => {
      if (index === 0) return { ...current, ...update(current) };
      const chartPanes = [...current.chartPanes];
      while (chartPanes.length < index) chartPanes.push(makePane(current));
      chartPanes[index - 1] = update(chartPanes[index - 1]);
      return { ...current, chartPanes };
    });
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dataOperationRef = useRef(0);
  const persistenceAvailableRef = useRef(true);
  const workspaceRef = useRef<HTMLElement>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const chartGridRef = useRef<HTMLDivElement>(null);
  const splitPointerRef = useRef<number | null>(null);
  const [chartSplit, setChartSplit] = useState({ columns: 0.5, rows: 0.5 });
  const orderPanelRef = useRef<HTMLElement>(null);
  const resizeRef = useRef<{ axis: 'width' | 'height'; pointerId: number; start: number; size: number } | null>(null);
  const [orderWidth, setOrderWidth] = useState<number | null>(null);
  const [chartHeight, setChartHeight] = useState<number | null>(null);
  const tradeSnapshots = useRef(new Map<number, Trade[]>(saved ? [[saved.settings.cursor, saved.trades]] : [[0, []]]));
  const baselineCursor = useRef(saved?.settings.cursor ?? 0);
  const baselineTrades = useRef(saved?.trades ?? []);
  const legacyTradeIds = useRef(new Set((saved?.trades ?? []).map(trade => trade.id)));
  const cursorRef = useRef(saved?.settings.cursor ?? 0);
  const partialRef = useRef<ReplayPartial | null>(saved?.replayPartial ?? null);
  const tradesRef = useRef(saved?.trades ?? []);
  const allowedGapRef = useRef<number | null>(null);
  const blockedGapRef = useRef<number | null>(null);
  const legacyAccumulatorRef = useRef(0);
  const lastFrameRef = useRef<number | null>(null);
  const sessionRef = useRef({ settings, trades, fileName, sourceType, replayPartial });
  sessionRef.current = { settings, trades, fileName, sourceType, replayPartial };

  useEffect(() => {
    if (!showIndicators) return;
    const dismissOnPointer = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(indicatorButtonRef.current as EventTarget) && !path.includes(indicatorMenuRef.current as EventTarget)) setShowIndicators(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setShowIndicators(false); indicatorButtonRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', dismissOnPointer);
    document.addEventListener('keydown', dismissOnEscape);
    return () => { document.removeEventListener('pointerdown', dismissOnPointer); document.removeEventListener('keydown', dismissOnEscape); };
  }, [showIndicators]);

  useEffect(() => {
    let cancelled = false;
    const operation = dataOperationRef.current;
    void (async () => {
      let candles: Candle[] = [];
      try { candles = await loadCandles(showPrevious ? userId : simulationUserId, symbol); }
      catch {
        persistenceAvailableRef.current = false;
        if (!cancelled) setNotice(saved?.fileName ? 'Could not restore saved candles. Import your CSV again.' : symbol === 'XAUUSD' ? 'Simulated candles are available for this session only.' : 'Browser storage is unavailable. Imported candles will be available for this session only.');
        if (saved?.fileName) return;
      }
      if (cancelled || operation !== dataOperationRef.current) return;
      if (showPrevious) {
        if (candles.length) setDataSet({ candles, name: saved?.fileName || 'Previous Replay data', timeframe: inferTimeframe(candles), pricePrecision: saved?.settings.pricePrecision ?? 3, rowsSkipped: 0, duplicateRows: 0, otherSymbolRows: 0, gapCount: 0 });
        setNotice('Previous session is read-only. Your original data remains saved; export trade history or return to current Replay to import a CSV.');
        return;
      }
      if (saved?.fileName) {
        try {
          if (candles.length && saved.sourceType === 'imported') {
            if (symbol === 'XAUUSD' && !candles.every(candle => typeof candle.spread === 'number' && Number.isFinite(candle.spread) && candle.spread >= 0)) {
              setNotice('Your saved CSV predates spread support. Reimport it to continue with correct practice prices.');
              return;
            }
            setDataSet({ candles, name: saved.fileName, timeframe: 'M1', pricePrecision: symbol === 'XAUUSD' ? Math.max(3, saved.settings.pricePrecision) : saved.settings.pricePrecision, rowsSkipped: 0, duplicateRows: 0, otherSymbolRows: 0, gapCount: 0 });
            return;
          }
          if (symbol === 'XAUUSD' && candles.length && simulationParameters(saved.fileName)) {
            setDataSet(importSimulatedCsv(exportSimulatedCsv(candles), saved.fileName));
            return;
          }
        } catch {
          setNotice('Saved candles could not be restored. Import your CSV again.');
          return;
        }
        setNotice('Saved candles are unavailable. Import your CSV again.');
        return;
      }
      if (symbol !== 'XAUUSD') return;
      const dataset = defaultSimulation();
      setDataSet(dataset);
      setFileName(dataset.name);
      setSettings(current => ({ ...current, pricePrecision: 3 }));
      try { await saveCandles(simulationUserId, dataset.candles, symbol); }
      catch { persistenceAvailableRef.current = false; if (!cancelled) setNotice('Simulated candles are available for this session only.'); }
    })();
    return () => { cancelled = true; };
  }, [simulationUserId, symbol]);

  useEffect(() => {
    if (showPrevious || settings.playing || !persistenceAvailableRef.current) return;
    try { saveSession(simulationUserId, { settings: { ...settings, playing: false }, trades, fileName, sourceType, replayPartial }, symbol); }
    catch { setNotice('Browser storage is full. Remove a large dataset and import a smaller file.'); }
  }, [settings, trades, fileName, sourceType, replayPartial, userId]);

  useEffect(() => {
    if (showPrevious || !settings.playing) return;
    const interval = window.setInterval(() => {
      const current = sessionRef.current;
      if (!persistenceAvailableRef.current) return;
      try { saveSession(simulationUserId, { ...current, settings: { ...current.settings, playing: false } }, symbol); }
      catch { setNotice('Browser storage is full. Remove a large dataset and import a smaller file.'); }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [settings.playing, userId]);

  const sourceCursor = dataSet ? Math.min(settings.cursor, Math.max(0, dataSet.candles.length - 1)) : 0;
  const sourceCandle = dataSet?.candles[sourceCursor];
  const partialCandle = dataSet && replayPartial?.index === sourceCursor + 1 && dataSet.candles[replayPartial.index] ? partialMinute(dataSet.candles[replayPartial.index], replayPartial.progress) : null;
  const completedSource = useMemo(() => dataSet?.candles.slice(0, sourceCursor + 1) ?? [], [dataSet, sourceCursor]);
  const sourcePrefix = useMemo(() => partialCandle ? [...completedSource, partialCandle] : completedSource, [completedSource, replayPartial]);
  const chartFrames = Array.from({ length: layoutCount }, (_, index) => paneSettings(settings, index).timeframe).join(',');
  const baseChartData = useMemo(() => {
    if (!dataSet) return [];
    const cache = new Map<string, { candles: Candle[]; completed: Candle[]; history: Candle[] }>();
    return chartFrames.split(',').map(frame => {
      const selectedTimeframe = TIMEFRAMES.find(timeframe => timeframe === frame) ?? dataSet.timeframe;
      const timeframe = timeframeSeconds(selectedTimeframe) < timeframeSeconds(dataSet.timeframe) ? dataSet.timeframe : selectedTimeframe;
      if (!cache.has(timeframe)) {
        const candles = timeframe === dataSet.timeframe ? completedSource : aggregateCandles(completedSource, timeframe);
        const last = candles.at(-1);
        const end = last && timeframe === 'MN' ? Date.UTC(new Date(last.time * 1000).getUTCFullYear(), new Date(last.time * 1000).getUTCMonth() + 1, 1) / 1000 : (last?.time ?? 0) + timeframeSeconds(timeframe);
        const completed = timeframe === dataSet.timeframe || !last || !sourceCandle || sourceCandle.time + timeframeSeconds(dataSet.timeframe) >= end ? candles : candles.slice(0, -1);
        cache.set(timeframe, { candles: candles.slice(-1000), completed, history: candles });
      }
      return { ...cache.get(timeframe)!, timeframe };
    });
  }, [dataSet, completedSource, sourceCandle, chartFrames]);
  const chartData = useMemo(() => baseChartData.map(chart => {
    if (!partialCandle) return chart;
    const time = replayBucket(partialCandle.time, chart.timeframe);
    const history = chart.history.slice();
    const last = history.at(-1);
    if (last?.time === time) history[history.length - 1] = { ...last, high: Math.max(last.high, partialCandle.high), low: Math.min(last.low, partialCandle.low), close: partialCandle.close, volume: last.volume + partialCandle.volume };
    else history.push({ ...partialCandle, time });
    return { ...chart, history, candles: history.slice(-1000), completed: history.slice(0, -1) };
  }), [baseChartData, replayPartial]);
  const cursor = sourceCursor;
  const visibleCandles = chartData[0]?.candles ?? [];
  const currentCandle = visibleCandles.at(-1);
  const activeCandle = chartData[activePaneIndex]?.candles.at(-1);
  const activeSpread = sourceType === 'imported' ? sourceCandle?.spread ?? 0 : settings.spread;
  const floating = trades.reduce((total, trade) => total + (trade.status === 'open' && currentCandle ? (sourceType === 'imported' ? bidFloatingPnl(trade, currentCandle.close, activeSpread) : floatingPnl(trade, currentCandle.close, settings.spread, settings.slippage, settings.contractSize)) - trade.realizedPnl : 0), 0);
  const closedTrades = trades.filter(trade => trade.status === 'closed');
  const realized = trades.reduce((total, trade) => total + (trade.status === 'closed' ? trade.pnl ?? 0 : trade.realizedPnl), 0);
  const wins = closedTrades.filter(trade => (trade.pnl ?? 0) > 0);
  const losses = closedTrades.filter(trade => (trade.pnl ?? 0) < 0);
  const profitFactor = losses.length ? wins.reduce((total, trade) => total + (trade.pnl ?? 0), 0) / Math.abs(losses.reduce((total, trade) => total + (trade.pnl ?? 0), 0)) : wins.length ? Infinity : 0;
  const drawdown = (() => {
    let equity = settings.balance;
    let peak = equity;
    let maximum = 0;
    for (const trade of [...closedTrades].sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0))) {
      equity += trade.pnl ?? 0;
      peak = Math.max(peak, equity);
      maximum = Math.max(maximum, peak - equity);
    }
    return maximum;
  })();
  const winRate = closedTrades.length ? wins.length / closedTrades.length * 100 : 0;
  const averageR = closedTrades.length ? closedTrades.reduce((total, trade) => {
    const risk = trade.initialRisk ?? 0;
    return total + (risk ? (trade.pnl ?? 0) / (risk * trade.lots * trade.contractSize) : 0);
  }, 0) / closedTrades.length : 0;
  const equityPoints = drawEquityCurve(trades);

  const smoothReplay = sourceType === 'simulated' && symbol === 'XAUUSD' && ['M1', 'M5', 'M15', 'H1', 'H4'].includes(activeChart.timeframe);
  const advanceReplay = (minuteBudget: number, legacy = false) => {
    if (showPrevious || !dataSet?.candles.length) return;
    const candles = dataSet.candles;
    let index = cursorRef.current;
    let partial = partialRef.current;
    let nextTrades = tradesRef.current;
    let remaining = minuteBudget;
    let paused = false;
    if (!legacy && dataSet.timeframe !== 'M1') {
      setNotice('Smooth replay needs a CSV with 1-minute candles.');
      setSettings(current => ({ ...current, playing: false }));
      return;
    }
    const applyMovement = (before: Trade[], after: Trade[], sourceIndex: number) => sourceIndex <= baselineCursor.current ? after.map((trade, index) => legacyTradeIds.current.has(trade.id) ? before[index] : trade) : after;
    while (remaining > 0.00000001) {
      const nextIndex = index + 1;
      if (nextIndex >= candles.length) { paused = true; break; }
      const candle = candles[nextIndex];
      if (!partial) {
        const gap = !legacy ? missingMinutes(candles[index].time, candle.time) : null;
        if (gap && allowedGapRef.current !== nextIndex) {
          blockedGapRef.current = nextIndex;
          setNotice(`Missing 1-minute candles: ${dayLabel(gap.start)} to ${dayLabel(gap.end)}. Replay paused. Press Play to continue at the next available candle.`);
          paused = true;
          break;
        }
        allowedGapRef.current = null;
        blockedGapRef.current = null;
        tradeSnapshots.current.set(index, nextTrades);
        if (legacy) {
          if (symbol === 'XAUUSD') nextTrades = applyMovement(nextTrades, sourceType === 'imported' ? processBidCandle(nextTrades, candle) : processCandle(nextTrades, candle, settings.spread, settings.slippage), nextIndex);
          index = nextIndex;
          tradeSnapshots.current.set(index, nextTrades);
          remaining -= 1;
          continue;
        }
        partial = { index: nextIndex, progress: 0, startTrades: nextTrades };
        nextTrades = applyMovement(nextTrades, processPriceMovement(nextTrades, candle.open, candle.open, candle.time, settings.spread, settings.slippage), nextIndex);
      }
      const progress = Math.min(1, partial.progress + remaining);
      nextTrades = applyMovement(nextTrades, advanceMinuteTrades(nextTrades, candle, partial.progress, progress, settings.spread, settings.slippage), nextIndex);
      remaining -= progress - partial.progress;
      if (progress >= 1 - 0.000000001) {
        index = nextIndex;
        partial = null;
        tradeSnapshots.current.set(index, nextTrades);
      } else partial = { ...partial, progress };
    }
    cursorRef.current = index;
    partialRef.current = partial;
    tradesRef.current = nextTrades;
    setReplayPartial(partial);
    setTrades(nextTrades);
    setSettings(current => current.cursor === index && (!paused || !current.playing) ? current : { ...current, cursor: index, playing: paused ? false : current.playing });
  };
  const advanceRef = useRef(advanceReplay);
  advanceRef.current = advanceReplay;
  useEffect(() => {
    if (!settings.playing || !dataSet?.candles.length) { lastFrameRef.current = null; return; }
    let frame = 0;
    const tick = (now: number) => {
      if (lastFrameRef.current !== null) {
        const elapsed = Math.min(250, now - lastFrameRef.current);
        const minutesPerBar = smoothReplay ? timeframeSeconds(activeChart.timeframe) / 60 : 1;
        if (smoothReplay) advanceRef.current(elapsed / 1000 * settings.speed * minutesPerBar, false);
        else {
          legacyAccumulatorRef.current += elapsed / 1000 * settings.speed;
          if (legacyAccumulatorRef.current >= 1) {
            legacyAccumulatorRef.current -= 1;
            advanceRef.current(1 - (partialRef.current?.progress ?? 0), true);
          }
        }
      }
      lastFrameRef.current = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); lastFrameRef.current = null; };
  }, [settings.playing, settings.speed, dataSet, activeChart.timeframe, smoothReplay]);

  const updateTrades = useCallback((update: (current: Trade[]) => Trade[]) => {
    const next = update(tradesRef.current);
    tradesRef.current = next;
    if (!partialRef.current) tradeSnapshots.current.set(cursorRef.current, next);
    setTrades(next);
  }, []);

  const seekBackward = (target: number) => {
    if (showPrevious) return;
    const index = Math.max(0, target);
    let next = partialRef.current && index === cursorRef.current ? partialRef.current.startTrades : tradeSnapshots.current.get(index);
    if (!next) {
      const checkpoint = [...tradeSnapshots.current.keys()].filter(value => value <= index).sort((first, second) => second - first)[0];
      next = checkpoint === undefined ? baselineTrades.current : tradeSnapshots.current.get(checkpoint) ?? baselineTrades.current;
    }
    if (index <= baselineCursor.current) next = [...baselineTrades.current, ...next.filter(trade => !legacyTradeIds.current.has(trade.id))];
    if (index < baselineCursor.current) setNotice('Older trades were kept unchanged because their earlier history is unavailable.');
    for (const savedIndex of tradeSnapshots.current.keys()) if (savedIndex > index) tradeSnapshots.current.delete(savedIndex);
    tradeSnapshots.current.set(index, next);
    cursorRef.current = index;
    partialRef.current = null;
    tradesRef.current = next;
    allowedGapRef.current = null;
    blockedGapRef.current = null;
    setTrades(next);
    setReplayPartial(null);
    setSettings(current => ({ ...current, cursor: index, playing: false }));
  };

  const seekTo = (target: number) => {
    if (showPrevious || !dataSet) return;
    const index = Math.max(0, Math.min(target, dataSet.candles.length - 1));
    setSettings(current => ({ ...current, playing: false }));
    if (index <= cursorRef.current) seekBackward(index);
    else advanceReplay(index - cursorRef.current - (partialRef.current?.progress ?? 0), !smoothReplay);
  };

  const stepBackward = () => {
    if (!dataSet) return;
    const candles = dataSet.candles;
    if (!smoothReplay) { seekBackward(Math.max(0, cursorRef.current - (partialRef.current ? 0 : 1))); return; }
    const shown = partialRef.current?.index ?? cursorRef.current;
    const bucket = replayBucket(candles[shown].time, activeChart.timeframe);
    let target = shown - 1;
    while (target > 0 && replayBucket(candles[target].time, activeChart.timeframe) === bucket) target -= 1;
    seekBackward(Math.max(0, target));
  };

  const stepForward = () => {
    if (!dataSet) return;
    setSettings(current => ({ ...current, playing: false }));
    if (!smoothReplay) { advanceReplay(1 - (partialRef.current?.progress ?? 0), true); return; }
    const candles = dataSet.candles;
    const current = cursorRef.current;
    const start = partialRef.current?.index ?? (candles[current + 1] && replayBucket(candles[current + 1].time, activeChart.timeframe) === replayBucket(candles[current].time, activeChart.timeframe) ? current : current + 1);
    if (!candles[start]) return;
    const bucket = replayBucket(candles[start].time, activeChart.timeframe);
    let last = start;
    while (last + 1 < candles.length && replayBucket(candles[last + 1].time, activeChart.timeframe) === bucket) last += 1;
    advanceReplay(last - current - (partialRef.current?.progress ?? 0));
  };

  const activateDataSet = async (parsed: DataSet, nextSource: 'simulated' | 'imported') => {
    let storageWarning = '';
    try {
      await saveCandles(simulationUserId, parsed.candles, symbol);
      persistenceAvailableRef.current = true;
    } catch {
      persistenceAvailableRef.current = false;
      storageWarning = ' Candles are available for this session only; browser storage is unavailable.';
    }
    setDataSet(parsed);
    setSourceType(nextSource);
    setFileName(parsed.name);
    setTrades([]);
    tradesRef.current = [];
    cursorRef.current = 0;
    partialRef.current = null;
    setReplayPartial(null);
    baselineCursor.current = 0;
    baselineTrades.current = [];
    legacyTradeIds.current.clear();
    allowedGapRef.current = null;
    blockedGapRef.current = null;
    tradeSnapshots.current.clear();
    tradeSnapshots.current.set(0, []);
    setSettings(current => ({ ...current, cursor: 0, timeframe: parsed.timeframe, chartPanes: current.chartPanes.map(pane => ({ ...pane, timeframe: timeframeSeconds(pane.timeframe) < timeframeSeconds(parsed.timeframe) ? parsed.timeframe : pane.timeframe })), pricePrecision: parsed.pricePrecision, playing: false }));
    const gaps = parsed.gapCount ? ` ${parsed.gapCount} missing minutes detected; gaps are not filled.` : '';
    setNotice(`${nextSource === 'simulated' ? 'Simulated' : 'Imported CSV'}: ${parsed.candles.length.toLocaleString()} candles loaded locally.${gaps}${storageWarning}`);
  };

  const loadFile = async (file?: File) => {
    if (!file) return;
    if (tradesRef.current.length && !window.confirm('Importing a new dataset clears the current practice trades. Continue?')) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    dataOperationRef.current += 1;
    setIsImporting(true);
    setNotice('');
    try {
      const parsed = importReplayM1Csv(await file.text(), file.name, symbol);
      await activateDataSet(parsed, 'imported');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not read this CSV file.');
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const useSimulated = async () => {
    if (tradesRef.current.length && !window.confirm('Switching datasets clears the current practice trades. Continue?')) return;
    dataOperationRef.current += 1;
    setIsImporting(true);
    try { await activateDataSet(defaultSimulation(), 'simulated'); }
    catch { setNotice('Could not generate simulated candles.'); }
    finally { setIsImporting(false); }
  };

  const setCursorFromDate = (value: string) => {
    if (!value || !dataSet?.candles.length) return;
    const chosen = Date.parse(`${value}T00:00:00Z`) / 1000;
    let index = dataSet.candles.findIndex(candle => candle.time >= chosen);
    if (index < 0) index = dataSet.candles.length - 1;
    seekTo(index);
  };

  const changeTimeframe = (timeframe: Settings['timeframe']) => {
    if (dataSet && timeframeSeconds(timeframe) < timeframeSeconds(dataSet.timeframe)) {
      setNotice(`This CSV contains ${dataSet.timeframe} candles. Smaller timeframes require finer source data.`);
      return;
    }
    updatePane(activePaneIndex, pane => ({ ...pane, timeframe }));
  };

  const placeTrade = (side: Side) => {
    if (!currentCandle) return;
    const isPending = settings.orderKind !== 'market';
    const requestedPrice = Number(settings.pendingPrice);
    const rawEntry = isPending && Number.isFinite(requestedPrice) && requestedPrice > 0 ? requestedPrice : currentCandle.close;
    const entryPrice = isPending ? rawEntry : sourceType === 'imported' ? bidEntryPrice(rawEntry, side, activeSpread) : entryFill(rawEntry, side, settings.spread, settings.slippage);
    const requestedSl = Number(settings.stopLoss);
    const requestedTp = Number(settings.takeProfit);
    const stopLoss = snapStop(side, entryPrice, requestedSl);
    const takeProfit = snapTarget(side, entryPrice, requestedTp);
    const risk = Math.abs(entryPrice - (stopLoss ?? entryPrice));
    const trade: Trade = {
      id: createId(), side, status: isPending ? 'pending' : 'open', orderKind: isPending ? settings.pendingKind : 'market',
      openedAt: partialCandle?.time ?? sourceCandle?.time ?? currentCandle.time, entryPrice, orderPrice: isPending ? rawEntry : undefined,
      stopLoss, initialRisk: risk || undefined, takeProfit,
      contractSize: settings.contractSize, lots: settings.lots, remainingLots: settings.lots, realizedPnl: 0,
    };
    if (isPending && !(requestedPrice > 0)) { setNotice('Enter a valid pending-order price first.'); return; }
    updateTrades(current => [trade, ...current]);
    setNotice(`${side.toUpperCase()} XAUUSD ${isPending ? `${settings.pendingKind} order placed` : 'position opened'} at ${formatPrice(entryPrice, settings.pricePrecision)}.`);
  };

  const closeTrade = (trade: Trade, fraction = 1) => {
    if (!currentCandle) return;
    updateTrades(current => current.map(item => {
      if (item.id !== trade.id || item.status !== 'open') return item;
      const lotsToClose = item.remainingLots * fraction;
      const price = sourceType === 'imported' ? bidExitPrice(currentCandle.close, item.side, activeSpread) : exitFill(currentCandle.close, item.side, settings.spread, settings.slippage);
      const direction = item.side === 'buy' ? 1 : -1;
      const segmentPnl = (price - item.entryPrice) * direction * lotsToClose * item.contractSize;
      const remainingLots = item.remainingLots - lotsToClose;
      const closedAt = partialCandle?.time ?? sourceCandle?.time ?? currentCandle.time;
      if (remainingLots < 0.000001) return { ...item, remainingLots: 0, realizedPnl: item.realizedPnl + segmentPnl, status: 'closed', closedAt, exitPrice: price, pnl: item.realizedPnl + segmentPnl };
      return { ...item, remainingLots, realizedPnl: item.realizedPnl + segmentPnl };
    }));
  };

  const updateTradeLevels = (tradeId: string, updates: { stopLoss?: number; takeProfit?: number }) => {
    updateTrades(current => current.map(item => {
      if (item.id !== tradeId || item.status === 'closed') return item;
      const stopLoss = updates.stopLoss ?? item.stopLoss;
      const takeProfit = updates.takeProfit ?? item.takeProfit;
      const entry = item.orderPrice ?? item.entryPrice;
      return { ...item, stopLoss, takeProfit, initialRisk: stopLoss === undefined ? undefined : Math.abs(entry - stopLoss) };
    }));
  };

  const addLevel = (index: number, price: number) => {
    const level = { id: createId(), price, label: `S/R ${formatPrice(price, settings.pricePrecision)}`, color: '#d4aa59' };
    updatePane(index, pane => ({ ...pane, levels: [...pane.levels, level] }));
    setDrawMode(false);
  };

  const exportCandles = () => {
    if (!dataSet) return;
    const blob = new Blob([exportSimulatedCsv(dataSet.candles)], { type: 'text/csv' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = dataSet.name;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  };

  const exportTrades = () => {
    const headers = ['side', 'status', 'order_type', 'lots', 'entry', 'stop_loss', 'take_profit', 'exit', 'pnl', 'opened_at_utc', 'closed_at_utc'];
    const rows = trades.map(trade => [trade.side, trade.status, trade.orderKind, trade.lots, trade.entryPrice, trade.stopLoss ?? '', trade.takeProfit ?? '', trade.exitPrice ?? '', trade.pnl ?? '', new Date(trade.openedAt * 1000).toISOString(), trade.closedAt ? new Date(trade.closedAt * 1000).toISOString() : '']);
    const blob = new Blob([[headers, ...rows].map(row => row.join(',')).join('\r\n')], { type: 'text/csv' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `4xlife-xauusd-${sourceType === 'simulated' ? 'SIMULATED' : 'CSV'}-practice-trades.csv`;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  };

  const resizeWorkspace = (axis: 'width' | 'height', size: number) => {
    if (axis === 'width') {
      const maximum = Math.max(230, (workspaceRef.current?.clientWidth ?? 684) - 454);
      setOrderWidth(Math.max(230, Math.min(maximum, size)));
    } else {
      setChartHeight(Math.max(290, Math.min(1200, size)));
    }
  };

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>, axis: 'width' | 'height') => {
    if (event.button !== 0) return;
    const size = axis === 'width' ? orderPanelRef.current?.getBoundingClientRect().width : chartWrapRef.current?.getBoundingClientRect().height;
    if (size === undefined) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = { axis, pointerId: event.pointerId, start: axis === 'width' ? event.clientX : event.clientY, size };
  };

  const moveResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const delta = (resize.axis === 'width' ? event.clientX : event.clientY) - resize.start;
    resizeWorkspace(resize.axis, resize.size + (resize.axis === 'width' ? -delta : delta));
  };

  const endResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (resizeRef.current?.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, axis: 'width' | 'height') => {
    const direction = axis === 'width' ? (event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0) : (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
    if (!direction) return;
    event.preventDefault();
    const size = axis === 'width' ? orderPanelRef.current?.getBoundingClientRect().width : chartWrapRef.current?.getBoundingClientRect().height;
    if (size !== undefined) resizeWorkspace(axis, size + direction * 20);
  };

  const resizeChartSplit = (axis: 'columns' | 'rows', value: number) => {
    const grid = chartGridRef.current;
    if (!grid) return;
    const available = (axis === 'columns' ? grid.clientWidth : grid.clientHeight) - 2;
    const minimum = axis === 'columns' ? 260 : 220;
    if (available <= minimum * 2) return;
    const limit = minimum / available;
    setChartSplit(current => ({ ...current, [axis]: Math.max(limit, Math.min(1 - limit, value)) }));
  };

  const moveChartSplit = (event: ReactPointerEvent<HTMLButtonElement>, axis: 'columns' | 'rows') => {
    if (splitPointerRef.current !== event.pointerId) return;
    const grid = chartGridRef.current;
    if (!grid) return;
    const bounds = grid.getBoundingClientRect();
    const coordinate = axis === 'columns' ? event.clientX - bounds.left + grid.scrollLeft : event.clientY - bounds.top + grid.scrollTop;
    const available = (axis === 'columns' ? grid.clientWidth : grid.clientHeight) - 2;
    resizeChartSplit(axis, (coordinate - 1) / available);
  };

  const marketPrice = currentCandle?.close;
  const chartDate = partialCandle || sourceCandle ? toInputDate((partialCandle ?? sourceCandle)!.time) : '';
  const dateBounds = dataSet?.candles.length ? { min: toInputDate(dataSet.candles[0].time), max: toInputDate(dataSet.candles.at(-1)!.time) } : {};
  const dateCovered = Boolean(dataSet?.candles.length && chartDate);
  const visibleTrades = trades.filter(trade => activeTab === 'history' ? trade.status === 'closed' : trade.status !== 'closed');

  return (
    <main className="terminal">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="4XLIFE Replay home">
          <span className="brand-mark"><span>4X</span><i /></span>
          <span className="brand-word"><b>4XLIFE</b><small>REPLAY</small></span>
        </a>
        <div className="topbar-center">        <span className="desk-dot" /> PERSONAL DESK <span className="topbar-divider" /> {sourceType === 'simulated' ? 'SIMULATED REPLAY' : 'CSV REPLAY'}</div>
        <div className="topbar-right">
          <span className="local-badge"><ShieldCheck size={13} /> LOCAL WORKSPACE</span>
          <button className="settings-trigger" type="button" aria-label="Open execution settings" onClick={() => { if (orderMinimized) { setOrderMinimized(false); setShowSettings(true); } else setShowSettings(value => !value); }}><Settings2 size={16} /></button>
          <span className="avatar">4X</span>
        </div>
      </header>

      <section className="market-strip">
        <div className="instrument-lock"><span className="gold-stamp"><Landmark size={16} /></span><div><label htmlFor="replay-symbol">SYMBOL</label><select id="replay-symbol" aria-label="Replay symbol" value={symbol} onChange={event => onSymbolChange(event.target.value as ReplaySymbol)}>{REPLAY_SYMBOLS.map(item => <option key={item} value={item}>{item}</option>)}</select></div></div>
        <div className="market-data"><small>{sourceType === 'simulated' ? 'SIMULATED PRICE' : 'IMPORTED BID'}</small><strong>{marketPrice === undefined ? '—' : formatPrice(marketPrice, settings.pricePrecision)}</strong></div>
        <div className="market-data market-change"><small>LAST CANDLE</small><strong className={currentCandle && currentCandle.close >= currentCandle.open ? 'positive' : 'negative'}>{currentCandle ? `${currentCandle.close >= currentCandle.open ? '+' : ''}${formatPrice(currentCandle.close - currentCandle.open, settings.pricePrecision)}` : '—'}</strong></div>
        <div className="market-clock"><Clock3 size={14} /><span>{partialCandle || sourceCandle ? dayLabel((partialCandle ?? sourceCandle)!.time) : 'No replay data'}</span></div>
        {symbol === 'XAUUSD' && hasPrevious && <button className="import-button" type="button" onClick={onTogglePrevious}>{showPrevious ? 'RETURN TO CURRENT REPLAY' : 'VIEW PREVIOUS SESSION'}</button>}
        <button className="import-button" type="button" onClick={exportCandles} disabled={showPrevious || !dataSet || sourceType !== 'simulated'}><Download size={14} /> EXPORT SIMULATED CSV</button>
        <button className="import-button" type="button" onClick={() => fileInputRef.current?.click()} disabled={showPrevious || isImporting}><Upload size={14} /> {isImporting ? 'IMPORTING' : 'IMPORT CSV'}</button>
        {symbol === 'XAUUSD' && !showPrevious && (!dataSet || sourceType === 'imported') && <button className="import-button" type="button" onClick={() => void useSimulated()} disabled={isImporting}>USE SIMULATED</button>}
        <input ref={fileInputRef} className="file-input" type="file" accept=".csv,text/csv" onChange={event => void loadFile(event.target.files?.[0])} />
      </section>

      {notice && <div className="notice" role="status"><span><Check size={14} /> {notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={14} /></button></div>}

      {symbol === 'XAUUSD' && !showPrevious && <section className="metric-strip" aria-label="Performance summary">
        <Metric label="TOTAL TRADES" value={String(closedTrades.length)} detail={`${wins.length} winners · ${losses.length} losers`} />
        <Metric label="NET P&L" value={formatMoney(realized + floating)} tone={realized + floating >= 0 ? 'green' : 'red'} detail={`${trades.filter(trade => trade.status === 'open').length} open positions`} />
        <Metric label="WIN RATE" value={closedTrades.length ? `${winRate.toFixed(1)}%` : '—'} detail={`${wins.length}W / ${losses.length}L`} />
        <Metric label="PROFIT FACTOR" value={profitFactor ? (Number.isFinite(profitFactor) ? profitFactor.toFixed(2) : '∞') : '—'} detail="Gross win ÷ gross loss" />
        <Metric label="MAX DRAWDOWN" value={closedTrades.length ? formatMoney(drawdown) : '—'} tone="red" detail="Closed equity peak-to-trough" />
        <div className="metric-card account-equity-card">
          <span>ACCOUNT EQUITY <button type="button" className="balance-edit-button" aria-label="Edit starting balance" title="Edit starting balance" aria-expanded={editingBalance} onClick={() => { setBalanceInput(String(settings.balance)); setBalanceError(''); setEditingBalance(value => !value); }}><Pencil size={12} /></button></span>
          <strong>{formatMoney(settings.balance + realized + floating)}</strong>
          <small>Balance {formatMoney(settings.balance + realized)}</small>
          {editingBalance && <form className="balance-editor" onSubmit={event => { event.preventDefault(); const amount = Number(balanceInput); if (!balanceInput.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) { setBalanceError('Enter an amount greater than zero, up to $1 trillion.'); return; } setSettings(current => ({ ...current, balance: Math.round(amount * 100) / 100 })); setEditingBalance(false); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setEditingBalance(false); } }}>
            <label htmlFor="starting-balance">Starting balance (USD)</label>
            <input id="starting-balance" type="number" min="0.01" max="1000000000000" step="0.01" value={balanceInput} autoFocus onChange={event => { setBalanceInput(event.target.value); setBalanceError(''); }} />
            <small>Existing trades and their profit or loss stay unchanged.</small>
            {balanceError && <small className="balance-error" role="alert">{balanceError}</small>}
            <div><button type="button" onClick={() => setEditingBalance(false)}>Cancel</button><button type="submit">Save</button></div>
          </form>}
        </div>
      </section>}

      <section ref={workspaceRef} className={`workspace${orderMinimized ? ' workspace--order-minimized' : ''}`} id="workspace" style={{ '--order-width': orderWidth === null ? undefined : `${orderWidth}px`, '--chart-height': chartHeight === null ? undefined : `${chartHeight}px` } as CSSProperties}>
        <div className="chart-column">
          <div className="chart-toolbar">
            <div className="layout-picker">
              <button type="button" className={`icon-button${showLayouts ? ' is-active' : ''}`} title="Choose chart layout" aria-label="Choose chart layout" aria-expanded={showLayouts} onClick={() => setShowLayouts(value => !value)}><LayoutGrid size={16} /></button>
              {showLayouts && <div className="layout-menu" role="group" aria-label="Chart layouts">
                <strong>CHART LAYOUTS</strong>
                {LAYOUT_COUNTS.map(count => <div className="layout-row" key={count}><span>{count}</span>{(count === 1 ? ['grid'] : count === 2 ? ['columns', 'rows'] : ['grid', 'columns', 'rows', 'left', 'right', 'top', 'bottom']).map(mode => {
                  const columns = layoutColumns(count, mode);
                  const value = `${count}-${mode}`;
                  return <button type="button" key={value} className={settings.chartLayout === value ? 'is-selected' : ''} title={`${count} chart${count === 1 ? '' : 's'} · ${mode}`} aria-label={`${count} chart${count === 1 ? '' : 's'} ${mode}`} aria-pressed={settings.chartLayout === value} onClick={() => { setSettings(current => { const chartPanes = [...current.chartPanes]; while (chartPanes.length < count - 1) chartPanes.push(makePane(current)); return { ...current, chartLayout: value, chartPanes }; }); setActivePane(current => Math.min(current, count - 1)); setBottomSettingsId(null); setShowLayouts(false); }}><span className="layout-icon" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${layoutRows(count, mode)}, 1fr)` }}>{Array.from({ length: count }, (_, index) => <i key={index} style={layoutPosition(count, mode, index)} />)}</span></button>;
                })}</div>)}
                <small>All charts share replay. Select a chart to change its settings.</small>
              </div>}
            </div>
            <div className="timeframe-group" role="group" aria-label="Chart timeframe">
              {TIMEFRAMES.map(timeframe => <button key={timeframe} type="button" className={`timeframe-button${activeChart.timeframe === timeframe ? ' is-selected' : ''}`} aria-pressed={activeChart.timeframe === timeframe} onClick={() => changeTimeframe(timeframe)}>{timeframe}</button>)}
            </div>
            <div className="chart-type-switch" role="group" aria-label="Chart type">
              <IconButton title="Line chart" active={activeAppearance.chartType === 'line'} onClick={() => updatePane(activePaneIndex, pane => ({ ...pane, chartAppearance: { ...(pane.chartAppearance ?? DEFAULT_CHART_APPEARANCE), chartType: 'line' } }))}><ChartLine size={16} /></IconButton>
              <IconButton title="Candlestick chart" active={activeAppearance.chartType === 'candlestick'} onClick={() => updatePane(activePaneIndex, pane => ({ ...pane, chartAppearance: { ...(pane.chartAppearance ?? DEFAULT_CHART_APPEARANCE), chartType: 'candlestick' } }))}><CandlestickChart size={16} /></IconButton>
            </div>
            <div className="chart-tools">
              <button ref={indicatorButtonRef} type="button" className={`indicators-trigger${showIndicators ? ' is-open' : ''}`} aria-label="Indicators" aria-expanded={showIndicators} aria-controls="indicators-menu" onClick={() => { setShowLayouts(false); setIndicatorEditingId(null); setShowIndicators(value => !value); }}><ChartNoAxesCombined size={15} /> Indicators {activeChart.indicators.length > 0 && <span className="indicator-count" aria-label={`${activeChart.indicators.length} active indicators`}>{activeChart.indicators.length}</span>} <ChevronDown size={13} /></button>
              <span className="toolbar-separator" />
              <IconButton title="Chart settings" onClick={() => { setShowLayouts(false); setShowIndicators(false); setShowChartSettings(true); }}><Settings2 size={15} /></IconButton>
              {symbol === 'XAUUSD' && <IconButton title="Draw support or resistance line" active={drawMode} onClick={() => setDrawMode(value => !value)}><Crosshair size={15} /></IconButton>}
              {activeChart.levels.length > 0 && <details className="levels-picker"><summary title="Manage support and resistance lines" aria-label="Manage support and resistance lines">S/R <span>{activeChart.levels.length}</span></summary><div className="levels-menu" aria-label="Support and resistance lines"><strong>Support / resistance</strong><small>Remove a line from the selected chart.</small>{activeChart.levels.map(level => <div className="levels-row" key={level.id}><span>{level.label}</span><button type="button" title={`Remove ${level.label}`} aria-label={`Remove ${level.label}`} onClick={() => updatePane(activePaneIndex, pane => ({ ...pane, levels: pane.levels.filter(item => item.id !== level.id) }))}><X size={14} /></button></div>)}</div></details>}
              <IconButton title={`${symbol} Replay Chart · reset replay and clear trades`} disabled={showPrevious} onClick={() => { setSettings(current => ({ ...current, cursor: 0, playing: false })); setTrades([]); tradesRef.current = []; cursorRef.current = 0; partialRef.current = null; setReplayPartial(null); baselineCursor.current = 0; baselineTrades.current = []; legacyTradeIds.current.clear(); allowedGapRef.current = null; blockedGapRef.current = null; tradeSnapshots.current.clear(); tradeSnapshots.current.set(0, []); }}><RotateCcw size={15} /></IconButton>
            </div>
            {showIndicators && <IndicatorsPanel key={`${activePaneIndex}:${indicatorEditingId ?? 'library'}`} menuRef={indicatorMenuRef} active={activeChart.indicators} initialEditingId={indicatorEditingId} onChange={updateIndicators} onCustomSettings={indicator => { setBottomSettingsId(indicator.instanceId); setShowIndicators(false); }} onClose={() => { setShowIndicators(false); indicatorButtonRef.current?.focus(); }} />}
          </div>
          <div className="chart-caption"><span><span className="legend-dot gold" /> {symbol} <span className="candle-period">· {activeChart.timeframe} · {sourceType === 'simulated' ? 'SIMULATED' : 'IMPORTED CSV'}{layoutCount > 1 ? ` · CHART ${activePaneIndex + 1}` : ''}</span></span>{activeAppearance.showOhlc && <span className="ohlc-strip">{activeCandle ? <>O <b>{formatPrice(activeCandle.open, activeAppearance.precision === 'default' ? settings.pricePrecision : activeAppearance.precision)}</b> H <b>{formatPrice(activeCandle.high, activeAppearance.precision === 'default' ? settings.pricePrecision : activeAppearance.precision)}</b> L <b>{formatPrice(activeCandle.low, activeAppearance.precision === 'default' ? settings.pricePrecision : activeAppearance.precision)}</b> C <b>{formatPrice(activeCandle.close, activeAppearance.precision === 'default' ? settings.pricePrecision : activeAppearance.precision)}</b></> : 'OHLC VALUES WILL APPEAR AFTER IMPORT'}</span>}</div>
          <div ref={chartWrapRef} className="chart-wrap">
            {visibleCandles.length ? <div ref={chartGridRef} className={`chart-grid${layoutCount === 1 ? ' chart-grid--single' : ''}`} style={{ gridTemplateColumns: layoutCount === 2 && layoutMode === 'columns' ? `minmax(260px, ${chartSplit.columns}fr) minmax(260px, ${1 - chartSplit.columns}fr)` : `repeat(${layoutColumns(layoutCount, layoutMode)}, minmax(${layoutCount === 1 ? 0 : 260}px, 1fr))`, gridTemplateRows: layoutCount === 2 && layoutMode === 'rows' ? `minmax(220px, ${chartSplit.rows}fr) minmax(220px, ${1 - chartSplit.rows}fr)` : `repeat(${layoutRows(layoutCount, layoutMode)}, minmax(${layoutCount === 1 ? 0 : 220}px, 1fr))` }}>{chartData.map(({ candles, completed, history, timeframe }, index) => { const pane = { ...paneSettings(settings, index), timeframe }; return <div key={index} style={layoutCount === 2 ? (layoutMode === 'rows' ? { gridColumn: 1, gridRow: index + 1 } : { gridColumn: index + 1, gridRow: 1 }) : layoutPosition(layoutCount, layoutMode, index)} className={`chart-pane${activePaneIndex === index ? ' is-active' : ''}`} onPointerDownCapture={() => { if (activePaneIndex !== index) { setActivePane(index); setBottomSettingsId(null); setDrawMode(false); } }}>
              {layoutCount > 1 && <div className="chart-pane-label">{symbol} · {sourceType === 'simulated' ? 'SIMULATED' : 'IMPORTED CSV'} · {pane.timeframe} <span>CHART {index + 1}</span></div>}
              <GoldChart symbol={symbol} allowDrawings={symbol === 'XAUUSD'} sourceCandles={sourcePrefix} appearance={pane.chartAppearance ?? DEFAULT_CHART_APPEARANCE} active={activePaneIndex === index} candles={candles} indicatorCandles={history} completedCandles={completed} indicators={pane.indicators} onIndicatorVisibilityChange={instanceId => updatePane(index, current => ({ ...current, indicators: current.indicators.map(indicator => indicator.instanceId === instanceId ? { ...indicator, visible: !indicator.visible } : indicator) }))} onIndicatorSettings={indicator => { setShowLayouts(false); if (indicator.id === 'bottomEmaSell') { setShowIndicators(false); setBottomSettingsId(indicator.instanceId); } else { setBottomSettingsId(null); setIndicatorEditingId(indicator.instanceId); setShowIndicators(true); } }} onIndicatorRemove={instanceId => { if (bottomSettingsId === instanceId) setBottomSettingsId(null); updatePane(index, current => ({ ...current, indicators: current.indicators.filter(indicator => indicator.instanceId !== instanceId) })); }} levels={pane.levels} trades={trades} lots={settings.lots} contractSize={settings.contractSize} drawings={pane.drawings} onDrawingsChange={update => updatePane(index, current => ({ ...current, drawings: typeof update === 'function' ? update(current.drawings) : update }))} timeframe={pane.timeframe} pricePrecision={pane.chartAppearance?.precision === undefined || pane.chartAppearance.precision === 'default' ? settings.pricePrecision : pane.chartAppearance.precision} drawMode={drawMode && activePaneIndex === index} onAddLevel={price => addLevel(index, price)} onTradeLevelsChange={showPrevious ? () => {} : updateTradeLevels} />
            </div>})}{layoutCount === 2 && (layoutMode === 'columns' || layoutMode === 'rows') && <button type="button" role="separator" aria-label="Resize charts" aria-orientation={layoutMode === 'columns' ? 'vertical' : 'horizontal'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(chartSplit[layoutMode] * 100)} className={`chart-split-handle chart-split-handle--${layoutMode}`} title={`Drag ${layoutMode === 'columns' ? 'left or right' : 'up or down'} to resize charts; double-click to reset`} onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); splitPointerRef.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={event => moveChartSplit(event, layoutMode)} onPointerUp={event => { if (splitPointerRef.current === event.pointerId) { splitPointerRef.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } }} onPointerCancel={() => { splitPointerRef.current = null; }} onLostPointerCapture={() => { splitPointerRef.current = null; }} onDoubleClick={() => resizeChartSplit(layoutMode, 0.5)} onKeyDown={event => { const direction = layoutMode === 'columns' ? (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0) : (event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0); if (direction) { event.preventDefault(); resizeChartSplit(layoutMode, chartSplit[layoutMode] + direction * 0.02); } }}><GripVertical size={16} /></button>}</div> : <div className="chart-empty"><div className="empty-icon"><CandlestickChart size={26} /></div><p className="empty-eyebrow">REPLAY DATA</p><h2>{symbol} candles unavailable</h2><p>{symbol === 'XAUUSD' ? 'Import a local CSV or use simulated candles for practice.' : 'Import a local M1 CSV to start chart replay.'}</p></div>}
            {selectedBottomIndicator && <BottomEmaSettings settings={selectedBottomIndicator.params as import('./lib/bottomEmaSell').BottomEmaSellSettings} onSave={params => updateIndicators(activeChart.indicators.map(indicator => indicator.instanceId === selectedBottomIndicator.instanceId ? { ...indicator, params } : indicator))} onClose={() => setBottomSettingsId(null)} />}
          </div>
          <button type="button" className="workspace-resizer workspace-resizer--height" aria-label="Resize chart height" title="Drag up or down to resize the chart" onPointerDown={event => startResize(event, 'height')} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={event => resizeWithKeyboard(event, 'height')}><GripHorizontal size={16}/></button>
          <div className="replay-dock">
            <div className="replay-simulation-note">{showPrevious ? 'Previous session is read-only. Original candles and trades remain stored in this browser.' : symbol !== 'XAUUSD' ? 'Imported CSV stays in this browser. Source and symbol are not verified. Times without a timezone are read as UTC. Forex chart replay only; practice trading and profit calculations are unavailable.' : sourceType === 'simulated' ? 'SIMULATED prices and intraminute movement. Not historical market data or actual ticks.' : 'Imported CSV stays in this browser. Source and symbol are not verified. Times without a timezone are read as UTC. Candles are Bid; the CSV spread uses 1 point = 0.001, with one spread applied throughout each candle and no additional slippage. real_volume is not used. Candle-based trade results are estimates: if SL and TP both occur in one candle, SL is assumed first; pending-order exits begin on the next candle.'}</div>
            <div className="replay-controls">
              <IconButton title="Previous candle" disabled={showPrevious || !dataSet || (cursor <= 0 && !replayPartial)} onClick={stepBackward}><StepBack size={17} /></IconButton>
              <button className={`play-button${settings.playing ? ' is-playing' : ''}`} type="button" disabled={showPrevious || !dataSet || (cursor >= dataSet.candles.length - 1 && !settings.playing)} onClick={() => { if (!settings.playing && blockedGapRef.current !== null) allowedGapRef.current = blockedGapRef.current; setSettings(current => ({ ...current, playing: !current.playing })); }}>{settings.playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}<span>{settings.playing ? 'PAUSE' : 'PLAY'}</span></button>
              <IconButton title="Next candle" disabled={showPrevious || !dataSet || cursor >= dataSet.candles.length - 1} onClick={stepForward}><StepForward size={17} /></IconButton>
              <span className="toolbar-separator" />
              <label className="speed-control"><Gauge size={14} /><select aria-label="Replay speed" value={settings.speed} onChange={event => setSettings(current => ({ ...current, speed: Number(event.target.value) }))}>{SPEEDS.map(speed => <option value={speed} key={speed}>{speed}×</option>)}</select><ChevronDown size={12} /></label>
            </div>
            <div className="timeline-control"><div className="timeline-heading"><span>{partialCandle || sourceCandle ? dayLabel((partialCandle ?? sourceCandle)!.time) : 'NO REPLAY DATE'}</span><span>{dataSet ? `${cursor + 1} / ${dataSet.candles.length} SOURCE BARS` : '0 SOURCE BARS'}</span></div><input aria-label="Replay candle position" type="range" min={0} max={Math.max(0, (dataSet?.candles.length ?? 0) - 1)} value={cursor} disabled={showPrevious || !dataSet} onChange={event => seekTo(Number(event.target.value))} /></div>
            <label className="date-control"><span>GO TO DATE</span><input type="date" value={dateCovered ? chartDate : ''} min={dateBounds.min} max={dateBounds.max} disabled={showPrevious || !dataSet} onChange={event => setCursorFromDate(event.target.value)} /></label>
          </div>
        </div>

        {showPrevious ? <aside className="order-panel"><div className="panel-heading"><h2>Previous session</h2></div><p className="execution-note">This session is read-only. Return to current Replay to place practice orders.</p></aside> : symbol !== 'XAUUSD' ? <aside className="order-panel"><div className="panel-heading"><h2>Chart replay</h2></div><p className="execution-note">Forex trading and profit calculations are unavailable for now.</p></aside> : orderMinimized ? <button type="button" className="order-restore" aria-label="Open order panel" title="Open order panel" onClick={() => setOrderMinimized(false)}><PanelRightOpen size={17} /><span>NEW ORDER</span></button> : <>
        <button type="button" className="workspace-resizer workspace-resizer--width" aria-label="Resize chart width" title="Drag left or right to resize the chart" onPointerDown={event => startResize(event, 'width')} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={event => resizeWithKeyboard(event, 'width')}><GripVertical size={16}/></button>
        <aside ref={orderPanelRef} className="order-panel">
          <div className="panel-heading"><div><span className="panel-kicker">EXECUTION</span><h2>New order</h2></div><div className="order-heading-actions"><button className="text-icon-button" type="button" aria-label="Execution settings" title="Execution settings" onClick={() => setShowSettings(value => !value)}><SlidersHorizontal size={15} /></button><button className="text-icon-button" type="button" aria-label="Minimize order panel" title="Minimize order panel" onClick={() => setOrderMinimized(true)}><PanelRightClose size={16} /></button></div></div>
          <div className="order-kind-tabs"><button type="button" className={settings.orderKind === 'market' ? 'is-selected' : ''} onClick={() => setSettings(current => ({ ...current, orderKind: 'market' }))}>MARKET</button><button type="button" className={settings.orderKind !== 'market' ? 'is-selected' : ''} onClick={() => setSettings(current => ({ ...current, orderKind: current.pendingKind }))}>PENDING</button></div>
          {settings.orderKind !== 'market' && <div className="form-row"><label htmlFor="pending-kind">PENDING TYPE</label><select id="pending-kind" value={settings.pendingKind} onChange={event => setSettings(current => ({ ...current, pendingKind: event.target.value as PendingKind, orderKind: event.target.value as PendingKind }))}><option value="limit">Limit</option><option value="stop">Stop</option></select></div>}
          <div className="price-ticket"><span>{sourceType === 'simulated' ? 'SIMULATED PRICE' : 'IMPORTED BID'}</span><strong>{marketPrice === undefined ? '—' : formatPrice(marketPrice, settings.pricePrecision)}</strong><small>{partialCandle ? 'SIMULATED INTRAMINUTE PRICE' : `${sourceType === 'simulated' ? 'SIMULATED' : 'IMPORTED'} CLOSE · ${settings.timeframe}`}</small></div>
          {settings.orderKind !== 'market' && <NumberField label="ORDER PRICE" value={settings.pendingPrice} placeholder="e.g. 2,330.00" onChange={value => setSettings(current => ({ ...current, pendingPrice: value }))} />}
          <NumberField label="POSITION SIZE" value={String(settings.lots)} suffix="LOTS" min="0.01" step="0.01" onChange={value => setSettings(current => ({ ...current, lots: Math.max(0.01, Number(value) || 0.01) }))} />
          <div className="order-fields-grid"><NumberField label="STOP LOSS" value={settings.stopLoss} placeholder="Price" onChange={value => setSettings(current => ({ ...current, stopLoss: value }))} /><NumberField label="TAKE PROFIT" value={settings.takeProfit} placeholder="Price" onChange={value => setSettings(current => ({ ...current, takeProfit: value }))} /></div>
          <div className="risk-summary"><span>RISK / REWARD</span><strong>{(() => { const entry = settings.orderKind === 'market' ? marketPrice : Number(settings.pendingPrice); const sl = Number(settings.stopLoss); const tp = Number(settings.takeProfit); const risk = Math.abs(entry! - sl); return entry && sl && tp && risk ? `1 : ${(Math.abs(tp - entry!) / risk).toFixed(2)}` : '—'; })()}</strong></div>
          <div className="side-buttons"><button type="button" className="sell-button" disabled={!currentCandle} onClick={() => placeTrade('sell')}><ArrowDownRight size={16} /><span>SELL</span><small>{marketPrice === undefined ? 'XAUUSD' : formatPrice(marketPrice, settings.pricePrecision)}</small></button><button type="button" className="buy-button" disabled={!currentCandle} onClick={() => placeTrade('buy')}><ArrowUpRight size={16} /><span>BUY</span><small>{marketPrice === undefined ? 'XAUUSD' : formatPrice(sourceType === 'imported' ? bidEntryPrice(marketPrice, 'buy', activeSpread) : marketPrice, settings.pricePrecision)}</small></button></div>
          <p className="execution-note"><ShieldCheck size={12} /> SIMULATED ONLY · NO LIVE ORDERS</p>
          {showSettings && <div className="execution-settings"><div className="settings-title"><span>EXECUTION COSTS</span><button type="button" aria-label="Close execution settings" onClick={() => setShowSettings(false)}><X size={14} /></button></div><NumberField label="CONTRACT SIZE (OZ / LOT)" value={String(settings.contractSize)} min="0.01" step="0.01" onChange={value => setSettings(current => ({ ...current, contractSize: Math.max(0.01, Number(value) || 0.01) }))} /><NumberField label={sourceType === 'imported' ? 'CSV SPREAD ($ / OZ)' : 'SPREAD ($ / OZ)'} value={String(sourceType === 'imported' ? activeSpread : settings.spread)} disabled={sourceType === 'imported'} min="0" step="0.001" onChange={value => setSettings(current => ({ ...current, spread: Math.max(0, Number(value) || 0) }))} /><NumberField label="SLIPPAGE ($ / OZ)" value={String(sourceType === 'imported' ? 0 : settings.slippage)} disabled={sourceType === 'imported'} min="0" step="0.01" onChange={value => setSettings(current => ({ ...current, slippage: Math.max(0, Number(value) || 0) }))} /></div>}
        </aside>
        </>}
        {showChartSettings && <ChartSettings symbol={symbol} key={activePaneIndex} appearance={activeAppearance} onClose={() => setShowChartSettings(false)} onApply={appearance => { updatePane(activePaneIndex, pane => ({ ...pane, chartAppearance: appearance })); setShowChartSettings(false); }} />}
      </section>

      {symbol === 'XAUUSD' && <section className="lower-grid">
        <div className="panel-card trade-panel">
          <div className="panel-card-heading"><div className="trade-tabs"><button type="button" className={activeTab === 'positions' ? 'is-selected' : ''} onClick={() => setActiveTab('positions')}>POSITIONS <span>{trades.filter(trade => trade.status !== 'closed').length}</span></button><button type="button" className={activeTab === 'history' ? 'is-selected' : ''} onClick={() => setActiveTab('history')}>HISTORY <span>{closedTrades.length}</span></button></div><div className="panel-heading-actions"><button type="button" className="subtle-button" disabled={!trades.length} onClick={exportTrades}><Download size={13} /> EXPORT</button><button type="button" className="subtle-button" disabled={showPrevious || !trades.length} onClick={() => { if (window.confirm('Reset all positions and replay trades?')) { updateTrades(() => []); tradeSnapshots.current.clear(); tradeSnapshots.current.set(cursorRef.current, []); baselineCursor.current = cursorRef.current; baselineTrades.current = []; legacyTradeIds.current.clear(); } }}><RotateCcw size={13} /> RESET</button></div></div>
          {visibleTrades.length ? (
            <div className="table-scroll">
              <table>
                <thead><tr><th>SYMBOL</th><th>SIDE / TYPE</th><th>SIZE</th><th>ENTRY</th><th>SL / TP</th><th>TIME</th><th>STATUS</th><th>NET P&amp;L</th><th>ACTIONS</th></tr></thead>
                <tbody>
                  {visibleTrades.map(trade => (
                    <TradeRow
                      key={trade.id}
                      trade={trade}
                      readOnly={showPrevious}
                      currentPrice={marketPrice}
                      spread={activeSpread}
                      useBidPrices={sourceType === 'imported'}
                      slippage={settings.slippage}
                      contractSize={settings.contractSize}
                      pricePrecision={settings.pricePrecision}
                      trailingDistance={settings.trailingDistance}
                      onClose={() => closeTrade(trade)}
                      onPartial={() => closeTrade(trade, 0.5)}
                      onBreakEven={() => updateTrades(current => current.map(item => item.id === trade.id ? { ...item, stopLoss: item.entryPrice } : item))}
                      onTrail={() => updateTrades(current => current.map(item => item.id === trade.id ? { ...item, trailingDistance: item.trailingDistance ? undefined : settings.trailingDistance } : item))}
                      onCancel={() => updateTrades(current => current.filter(item => item.id !== trade.id))}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-table">
              <span>{activeTab === 'positions' ? 'No open trades or pending orders.' : 'Closed trades appear here after a replay exit.'}</span>
              <span>Advance the replay, then place a practice order.</span>
            </div>
          )}
        </div>
        {!showPrevious && <div className="panel-card analytics-panel">
          <div className="panel-card-heading"><div><span className="panel-kicker">PERFORMANCE</span><h2>Equity curve</h2></div><span className="history-chip"><History size={12} /> {closedTrades.length} CLOSED</span></div>
          {equityPoints ? <div className="equity-chart"><div className="equity-scale"><span>{formatMoney(settings.balance + Math.max(realized, 0))}</span><span>{formatMoney(settings.balance)}</span><span>{formatMoney(settings.balance + Math.min(realized, 0))}</span></div><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Closed-trade equity curve">{equityPoints.map((segment, index) => <g key={index}><polygon points={segment.area} fill={segment.color} fillOpacity=".12"/><polyline points={segment.points} fill="none" stroke={segment.color} strokeWidth="1.3" vectorEffect="non-scaling-stroke"/></g>)}</svg></div> : <div className="equity-empty"><Activity size={19} /><span>Equity builds as trades close.</span></div>}
          <div className="analytics-footer"><span>AVERAGE R</span><strong>{closedTrades.length ? `${averageR >= 0 ? '+' : ''}${averageR.toFixed(2)}R` : '—'}</strong><span>REALIZED P&L</span><strong className={realized >= 0 ? 'positive' : 'negative'}>{formatMoney(realized)}</strong></div>
        </div>}
      </section>}

      <footer className="footer"><span><span className="footer-brand">4XLIFE</span> REPLAY <i /> TRADE SMARTER. LIVE BIGGER. <i /> HISTORICAL SIMULATOR</span><span>{sourceType === 'simulated' ? 'SIMULATED prices are independently generated, not historical market data.' : 'Imported CSV data is not verified.'} Local browser storage only. Not financial advice.</span><span>Charts powered by <a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">TradingView Lightweight Charts</a></span></footer>
    </main>
  );
}

function Metric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: 'green' | 'red' }) {
  return <div className="metric-card"><span>{label}</span><strong className={tone === 'green' ? 'positive' : tone === 'red' ? 'negative' : ''}>{value}</strong><small>{detail}</small></div>;
}

function NumberField({ label, value, placeholder, suffix, min, step, disabled, onChange }: { label: string; value: string; placeholder?: string; suffix?: string; min?: string; step?: string; disabled?: boolean; onChange: (value: string) => void }) {
  return <label className="form-row"><span>{label}</span><span className="number-input-wrap"><input type="number" min={min} step={step ?? '0.01'} value={value} placeholder={placeholder} disabled={disabled} onChange={event => onChange(event.target.value)} />{suffix && <small>{suffix}</small>}</span></label>;
}

function TradeRow({ trade, currentPrice, spread, slippage, useBidPrices, readOnly, contractSize, pricePrecision, trailingDistance, onClose, onPartial, onBreakEven, onTrail, onCancel }: { trade: Trade; currentPrice?: number; spread: number; slippage: number; useBidPrices: boolean; readOnly: boolean; contractSize: number; pricePrecision: number; trailingDistance: number; onClose: () => void; onPartial: () => void; onBreakEven: () => void; onTrail: () => void; onCancel: () => void }) {
  const pnl = trade.status === 'closed' ? trade.pnl ?? 0 : currentPrice === undefined ? 0 : useBidPrices ? bidFloatingPnl(trade, currentPrice, spread) : floatingPnl(trade, currentPrice, spread, slippage, contractSize);
  return <tr><td><span className="gold-mini">Au</span> XAUUSD</td><td><span className={`side-pill ${trade.side}`}>{trade.side.toUpperCase()}</span><small className="row-subtext">{trade.orderKind.toUpperCase()}</small></td><td>{trade.remainingLots.toFixed(2)}<small className="row-subtext">LOTS</small></td><td>{formatPrice(trade.entryPrice, pricePrecision)}</td><td><span className="sl-cell">{trade.stopLoss ? formatPrice(trade.stopLoss, pricePrecision) : '—'}</span><small className="row-subtext">{trade.takeProfit ? formatPrice(trade.takeProfit, pricePrecision) : '—'}</small></td><td>{new Date(trade.openedAt * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}<small className="row-subtext">UTC</small></td><td><span className={`status-pill ${trade.status}`}>{trade.status}</span></td><td className={pnl >= 0 ? 'positive' : 'negative'}>{trade.status === 'pending' || (readOnly && trade.status === 'open') ? '—' : formatMoney(pnl)}</td><td><div className="row-actions">{readOnly ? <span className="row-subtext">READ ONLY</span> : trade.status === 'open' ? <><button type="button" title="Close full position" onClick={onClose}><X size={13} /></button><button type="button" title="Close half" onClick={onPartial}><Minus size={13} /></button><button type="button" title="Move stop to breakeven" onClick={onBreakEven}><Crosshair size={13} /></button><button type="button" title={`Toggle ${trailingDistance} trailing stop`} onClick={onTrail}><Activity size={13} /></button></> : trade.status === 'pending' ? <button type="button" title="Cancel pending order" onClick={onCancel}><X size={13} /></button> : <span className="row-subtext">CLOSED</span>}</div></td></tr>;
}

export default App;
