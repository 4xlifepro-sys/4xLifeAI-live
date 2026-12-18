import React, { useState, useRef, useEffect } from 'react';
import { Upload, Scan, AlertTriangle, RotateCcw, Zap, Shield, Sparkles, Copy, Check } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type TradeTarget = {
  price: number;
  label: 'TP1' | 'TP2' | 'TP3';
  risk_reward: number;
  distance: number;
  distance_unit: string;
};

interface AnalysisResult {
  strategy_version: string;
  symbol: string | null;
  bias_1h: 'bullish' | 'bearish' | 'range' | 'unclear';
  structure_15m: string;
  decision: 'BUY' | 'SELL' | 'NO_TRADE';
  order_type: 'market' | 'buy_limit' | 'sell_limit' | null;
  entry: number | null;
  stop_loss: number | null;
  stop_distance: number | null;
  distance_unit: string | null;
  take_profits: TradeTarget[];
  expiry_candles: number | null;
  invalidation: string | null;
  rationale: string[];
  confidence: 'low' | 'medium' | 'high' | null;
  confidence_score?: number | null;
  warnings: string[];
  screenshot_time: string | null;
  generated_at: string;
  management_style: 'A' | 'B' | 'C' | 'D';
  current_price: number | null;
  support_resistance: { support: number | null; resistance: number | null; support_source: string | null; resistance_source: string | null };
  what_would_make_this_a_trade: string;
  reason: string;
}

function isNullablePrice(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0);
}

function isAnalysisResult(value: unknown): value is AnalysisResult {
  if (!value || typeof value !== 'object') return false;
  const analysis = value as Partial<AnalysisResult>;
  if (analysis.strategy_version !== 'v0.1' || !['BUY', 'SELL', 'NO_TRADE'].includes(analysis.decision || '')) return false;
  if (analysis.symbol !== null && typeof analysis.symbol !== 'string') return false;
  if (typeof analysis.reason !== 'string' || !analysis.reason.trim() || !Array.isArray(analysis.rationale) || !Array.isArray(analysis.warnings)) return false;
  if (!['bullish', 'bearish', 'range', 'unclear'].includes(analysis.bias_1h || '') || typeof analysis.structure_15m !== 'string') return false;
  if (!analysis.support_resistance || !isNullablePrice(analysis.support_resistance.support) || !isNullablePrice(analysis.support_resistance.resistance) || typeof analysis.what_would_make_this_a_trade !== 'string') return false;
  if (!['A', 'B', 'C', 'D'].includes(analysis.management_style || '')) return false;
  if (!Number.isFinite(Date.parse(analysis.generated_at || '')) || !Array.isArray(analysis.take_profits)) return false;
  if (analysis.decision === 'NO_TRADE') return analysis.entry === null && analysis.stop_loss === null && analysis.take_profits.length === 0;
  if (!['market', 'buy_limit', 'sell_limit'].includes(analysis.order_type || '')) return false;
  if (!isNullablePrice(analysis.entry) || !isNullablePrice(analysis.stop_loss) || !isNullablePrice(analysis.current_price)) return false;
  if (analysis.entry === null || analysis.stop_loss === null || !analysis.symbol || !analysis.invalidation || !analysis.distance_unit) return false;
  if (analysis.take_profits.length < 1 || analysis.take_profits.length > 3) return false;
  return analysis.take_profits.every((target, index) => target.label === `TP${index + 1}` && Number.isFinite(target.price) && target.price > 0 && Number.isFinite(target.risk_reward) && target.risk_reward > 0 && Number.isFinite(target.distance) && typeof target.distance_unit === 'string');
}


const ENTRY_CANDLE_MINUTES = 15;

function formatPrice(price: number | null | undefined): string | null {
  return typeof price === 'number' && Number.isFinite(price)
    ? price.toLocaleString('en-US', { maximumFractionDigits: 8 })
    : null;
}

function formatExpiry(candles: number | null): string | null {
  if (candles === null || !Number.isFinite(candles) || candles <= 0) return null;
  const totalMinutes = candles * ENTRY_CANDLE_MINUTES;
  if (totalMinutes % 60 === 0) {
    const hours = totalMinutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${totalMinutes} minutes`;
}

function orderLabel(orderType: AnalysisResult['order_type']): string | null {
  if (!orderType) return null;
  return orderType === 'market' ? 'Market order' : 'Limit order';
}

function summaryText(result: AnalysisResult): string {
  const bias = result.bias_1h === 'unclear' ? 'unclear' : result.bias_1h;
  const structure = result.structure_15m.replace(/^15m\s+/i, '').split(/[.:;]/)[0].trim() || 'unclear';
  const reason = result.reason.replace(/^NO TRADE[.:]?\s*/i, '').split(/[.!?]\s/)[0].trim();
  const shortReason = reason.length > 100 ? `${reason.slice(0, 97).trimEnd()}…` : reason;
  return `1H ${bias} bias, 15M ${structure}. ${shortReason || (result.decision === 'NO_TRADE' ? 'Wait for a clearer setup.' : 'This idea passed the current checks.')}`;
}

function managementText(style: AnalysisResult['management_style']): string {
  if (style === 'A') return 'At TP1: close 50%, move the remaining stop to entry. Take the rest at TP2; never widen the stop.';
  if (style === 'B') return 'Do not move the stop to breakeven at TP1. Never widen the stop.';
  if (style === 'C') return 'Manage toward the visible TP1, TP2 and TP3 levels. Never widen the stop.';
  return 'TP1 is the target. Never widen the stop.';
}

const ANALYSIS_STEPS = [
  'Sending both screenshots together...',
  'Reading visible labels and prices...',
  'Checking that the evidence is clear...',
  'Returning the server-validated result...',
];

export default function ChartAnalyzer() {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [selectedImage2, setSelectedImage2] = useState<string | null>(null);
  const [selectedFileName2, setSelectedFileName2] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState(0);
  const [result, setResult] = useState<(AnalysisResult & { log_id: string | null }) | null>(null);
  const [error, setError] = useState<string>('');
  const [usage, setUsage] = useState(0);
  const [isPro, setIsPro] = useState(false);
  const [limits, setLimits] = useState({ freeDaily: 4, proDaily: 30 });
  const [accountBalance, setAccountBalance] = useState('');
  const [riskPercent, setRiskPercent] = useState('1');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [screenshotTakenJustNow, setScreenshotTakenJustNow] = useState(true);
  const [analysisContextOnly, setAnalysisContextOnly] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInput2Ref = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const checkUserStatus = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        
        if (user?.email) {
          const { data: sessionData } = await supabase.auth.getSession();
          const accessToken = sessionData.session?.access_token;
          if (accessToken) {
            const subscriptionRes = await fetch('/api/auth/subscription', {
              headers: { 'Authorization': `Bearer ${accessToken}` }
            });
            if (subscriptionRes.ok) {
              const subscription = await subscriptionRes.json();
              setIsPro(subscription?.isPro === true);
            }
          }

          const usageKey = `4xlifeai_usage_${user.email}`;
          const dateKey = `4xlifeai_date_${user.email}`;
          
          const savedUsage = localStorage.getItem(usageKey);
          const savedDate = localStorage.getItem(dateKey);
          const today = new Date().toDateString();

          if (savedDate !== today) {
            localStorage.setItem(dateKey, today);
            localStorage.setItem(usageKey, '0');
            setUsage(0);
          } else if (savedUsage) {
            setUsage(parseInt(savedUsage, 10));
          }
        }
      } catch (e) {
        console.error('Failed to check status:', e);
      }
    };
    
    checkUserStatus();
  }, []);

  useEffect(() => {
    fetch('/api/limits')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d && Number(d.freeDaily) > 0 && Number(d.proDaily) > 0) {
          setLimits({ freeDaily: Number(d.freeDaily), proDaily: Number(d.proDaily) });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (isAnalyzing) {
      const interval = setInterval(() => {
        setAnalysisStep(prev => {
          if (prev >= ANALYSIS_STEPS.length - 1) { clearInterval(interval); return prev; }
          return prev + 1;
        });
      }, 1200);
      return () => clearInterval(interval);
    }
  }, [isAnalyzing]);

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const processFile = (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('Please upload a PNG, JPG, or WebP chart image'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Image must be under 10MB'); return; }
    setError(''); setResult(null); setSelectedFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => setSelectedImage(e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) processFile(file); };
  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); };

  const processFile2 = (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('Chart 2: please upload a PNG, JPG, or WebP chart image'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Chart 2: image must be under 10MB'); return; }
    setError(''); setResult(null); setSelectedFileName2(file.name);
    const reader = new FileReader();
    reader.onload = (e) => setSelectedImage2(e.target?.result as string);
    reader.readAsDataURL(file);
  };
  const handleImageSelect2 = (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; if (file) processFile2(file); };
  const handleDrop2 = (e: React.DragEvent) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) processFile2(file); };

  const handleAnalyze = async () => {
    if (!selectedImage || !selectedImage2) {
      setError('Please upload exactly two chart screenshots before analysis.');
      return;
    }
    if (isPro) {
      if (usage >= limits.proDaily) { setError(`Daily Pro limit reached (${limits.proDaily}/${limits.proDaily}). Reset at UTC 00:00.`); return; }
    } else {
      if (usage >= limits.freeDaily) { setError(`Daily free limit reached (${limits.freeDaily}/${limits.freeDaily}). Upgrade to Pro for ${limits.proDaily} daily analyses!`); return; }
    }
    setAnalysisContextOnly(!screenshotTakenJustNow);
    setIsAnalyzing(true); setAnalysisStep(0); setResult(null); setError('');
    try {
      const requestBody = JSON.stringify({ imageBase64: selectedImage, imageBase64_2: selectedImage2, screenshotTakenJustNow });
      if (!supabase) {
        setError('Sign-in is not configured. Please contact support.');
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setError('Please sign in again to analyze a chart.');
        return;
      }
      const response = await fetch('/api/chart-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: requestBody,
      });
      if (response.status === 401) {
        setError('Please sign in again to analyze a chart.');
        return;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || (data.log_id !== null && typeof data.log_id !== 'string') || !isAnalysisResult(data.analysis)) {
        setError(data?.error || 'Chart analysis returned an incomplete result. Nothing was saved or charged. Please try again later.');
        return;
      }
      setResult({ ...data.analysis, log_id: data.log_id });
      setTimeout(() => { resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
    } catch {
      setError('Chart analysis is temporarily unavailable. No analysis was saved or charged. Check your connection and try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReset = () => { setSelectedImage(null); setSelectedFileName(''); setSelectedImage2(null); setSelectedFileName2(''); setResult(null); setError(''); setAnalysisStep(0); setCopyStatus('idle'); setScreenshotTakenJustNow(true); setAnalysisContextOnly(false); if (fileInputRef.current) fileInputRef.current.value = ''; if (fileInput2Ref.current) fileInput2Ref.current.value = ''; };

  const enteredRiskPercent = Number(riskPercent);
  const riskBudget = Number(accountBalance) > 0 && enteredRiskPercent > 0 && enteredRiskPercent <= 100 ? Number(accountBalance) * enteredRiskPercent / 100 : Number.NaN;
  const rawStopGap = result?.entry !== null && result?.entry !== undefined && result?.stop_loss !== null && result?.stop_loss !== undefined ? Math.abs(result.entry - result.stop_loss) : 0;
  const estimatedLots = result?.symbol === 'XAUUSD' && rawStopGap > 0 && riskBudget > 0
    ? riskBudget / (rawStopGap * 100)
    : result?.symbol && ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD'].includes(result.symbol) && rawStopGap > 0 && riskBudget > 0
      ? riskBudget / (rawStopGap * 10_000 * 10)
      : null;
  const positionSizeSupported = result?.symbol === 'XAUUSD' || Boolean(result?.symbol && ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD'].includes(result.symbol));

  const handleCopySignal = async () => {
    if (!result || result.decision === 'NO_TRADE') return;
    const text = [
      `${result.symbol} · ${result.decision} · 1H bias + 15M entry`,
      `Order: ${orderLabel(result.order_type)}`,
      `Entry: ${result.entry}`,
      `Stop Loss: ${result.stop_loss}`,
      ...result.take_profits.map(target => `${target.label}: ${target.price} (${target.risk_reward.toFixed(2)}R)`),
      `Confidence: ${result.confidence}`,
      `Invalidation: ${result.invalidation}`,
      `Idea timestamp: ${new Date(result.generated_at).toLocaleString()}`,
      'Educational analysis from screenshots only. No live price, news or volume checked. Not financial advice. Trading carries risk of loss.',
    ].join('\\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  };

  return (
    <div className="flex-1 w-full bg-gradient-to-br from-slate-900 via-blue-900 to-slate-900 min-h-screen">
      {/* Premium Gradient Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 right-1/3 w-96 h-96 bg-cyan-500/20 rounded-full blur-3xl opacity-20"></div>
        <div className="absolute bottom-1/3 left-1/4 w-80 h-80 bg-blue-500/20 rounded-full blur-3xl opacity-20"></div>
      </div>

      {/* Header */}
      <div className="relative bg-gradient-to-b from-slate-800/80 to-slate-900/40 border-b border-cyan-500/20 backdrop-blur-md py-6 sm:py-8 px-4">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-start sm:items-center gap-3 sm:gap-4 mb-3">
            <div className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 bg-gradient-to-br from-cyan-400/30 to-blue-500/30 border border-cyan-400/50 rounded-2xl flex items-center justify-center shadow-[0_0_30px_rgba(34,211,238,0.3)]">
              <Sparkles className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-400">
                Screenshot Chart Analyzer
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">Screenshot-only analysis with visible evidence checks. Unclear evidence returns NO TRADE.</p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs mt-4 flex-wrap">
            <span className="flex items-center gap-1.5 text-cyan-400 font-semibold bg-cyan-500/10 px-3 py-1 rounded-lg border border-cyan-400/30">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse"></span> 4xLifeAI Engine
            </span>
            <span className="text-slate-600">•</span>
            <span className="text-slate-400 font-medium">{isPro ? `${usage}/${limits.proDaily} Pro Daily` : `${usage}/${limits.freeDaily} Free Daily`}</span>
            {!isPro && (
              <>
                <span className="text-slate-600">•</span>
                <Link to="/plans" className="text-cyan-400 hover:text-cyan-300 font-semibold transition-colors">
                  Upgrade Pro → {limits.proDaily} Daily ✨
                </Link>
              </>
            )}
            <Link to="/chart-analyzer/stats" className="text-cyan-300 hover:text-cyan-200 font-semibold transition-colors">Strategy v0.1 log</Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="relative max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6 sm:space-y-8">
        <div role="status" className="rounded-2xl border border-cyan-400/30 bg-cyan-500/10 p-5 text-cyan-100 shadow-lg">
          <p className="text-sm font-black uppercase tracking-widest">Screenshot-only trade idea</p>
          <p className="mt-2 text-sm leading-relaxed">Screenshot-only Strategy v0.1. Upload a 1H context chart and a 15M view of the same instrument. Screenshot time defaults to upload time; untick the box below if the screenshots are not current. Gemini estimates visible swings, price and candle ranges; the server keeps all level-order, volatility, stop and reward-to-risk checks. No live price, volume, or news is checked.</p>
        </div>
        {/* Upload Area */}
        <div 
          onDrop={handleDrop} 
          onDragOver={handleDragOver} 
          className={cn(
            "border-2 border-dashed rounded-3xl p-6 sm:p-12 text-center transition-all cursor-pointer backdrop-blur-sm",
            selectedImage 
              ? "border-cyan-400/50 bg-cyan-500/10 shadow-[0_0_30px_rgba(34,211,238,0.2)]" 
              : "border-blue-500/30 bg-blue-500/5 hover:border-cyan-400/40 hover:bg-cyan-500/8 hover:shadow-[0_0_25px_rgba(34,211,238,0.15)]"
          )} 
          onClick={() => fileInputRef.current?.click()}
        >
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageSelect} className="hidden" />
          {selectedImage ? (
            <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <img src={selectedImage} alt="Selected chart" className="max-h-96 mx-auto rounded-2xl border border-cyan-400/30 shadow-2xl" />
              <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 1 — 1H context screenshot</p>
              <p className="text-sm text-slate-400 font-medium">{selectedFileName}</p>
              <p className="text-xs text-slate-600">Click or drop to replace</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="w-20 h-20 mx-auto bg-gradient-to-br from-cyan-500/20 to-blue-500/20 border border-cyan-400/40 rounded-2xl flex items-center justify-center">
                <Upload className="w-10 h-10 text-cyan-400" />
              </div>
              <div>
                <p className="text-lg font-bold text-white">Chart 1 — 1H context screenshot</p>
                <p className="text-sm text-slate-400 mt-1">Drop or click to select your chart</p>
                <p className="text-xs text-slate-600 mt-3">PNG, JPG, JPEG • Max 10MB • TradingView, MT4, MT5 supported</p>
              </div>
            </div>
          )}
        </div>

        {/* Chart 2 — Required second screenshot */}
        <div
          onDrop={handleDrop2}
          onDragOver={handleDragOver}
          className={cn(
            "border-2 border-dashed rounded-2xl p-4 sm:p-5 text-center transition-all cursor-pointer backdrop-blur-sm",
            selectedImage2
              ? "border-cyan-400/50 bg-cyan-500/10"
              : "border-slate-600/40 bg-slate-800/20 hover:border-cyan-400/40"
          )}
          onClick={() => fileInput2Ref.current?.click()}
        >
          <input ref={fileInput2Ref} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageSelect2} className="hidden" />
          {selectedImage2 ? (
            <div className="flex items-center justify-center gap-4">
              <img src={selectedImage2} alt="Second chart screenshot" className="max-h-28 rounded-xl border border-cyan-400/30" />
              <div className="text-left">
                <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 2 — 15M entry screenshot</p>
                <p className="text-sm text-slate-400 font-medium mt-0.5">{selectedFileName2}</p>
                <p className="text-[11px] text-slate-500 mt-1">Click to replace</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">
              <span className="font-bold text-slate-200">+ Chart 2 (required):</span> upload the 15M entry view of the same instrument and chart moment.
            </p>
          )}
        </div>

        <label className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-200">
          <input aria-label="Screenshot taken just now" type="checkbox" checked={screenshotTakenJustNow} onChange={event => setScreenshotTakenJustNow(event.target.checked)} className="mt-0.5 h-4 w-4 accent-cyan-400" />
          <span><strong>Screenshot taken just now</strong><span className="mt-1 block text-xs text-slate-400">Checked by default. Untick to mark these charts as context only.</span></span>
        </label>

        {/* Error Alert */}
        {error && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 flex items-start gap-3 backdrop-blur-sm">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}

        {/* Daily Limit Warning */}
        {usage >= limits.freeDaily && !isPro && !error && !result && (
          <div className="bg-gradient-to-r from-blue-500/10 to-cyan-500/10 border border-blue-500/30 rounded-2xl p-6 text-center backdrop-blur-sm">
            <Shield className="w-6 h-6 text-cyan-400 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-cyan-300 mb-2">Daily Analysis Limit Reached</h3>
            <p className="text-sm text-slate-400 mb-4">Upgrade to Pro for {limits.proDaily} daily analyses and priority support.</p>
            <Link to="/plans" className="inline-flex items-center gap-2 bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-white font-bold px-6 py-2.5 rounded-xl text-sm transition-all shadow-lg hover:shadow-xl">
              <Zap className="w-4 h-4" />
              Upgrade to Pro
            </Link>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleAnalyze}
            disabled={!selectedImage || !selectedImage2 || isAnalyzing || (isPro ? usage >= limits.proDaily : usage >= limits.freeDaily)}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 py-4 rounded-xl font-bold text-sm tracking-wide transition-all",
              !selectedImage || !selectedImage2 || isAnalyzing || (isPro ? usage >= limits.proDaily : usage >= limits.freeDaily)
                ? "bg-slate-700 text-slate-500 cursor-not-allowed"
                : "bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-white shadow-[0_0_30px_rgba(34,211,238,0.4)] hover:shadow-[0_0_40px_rgba(34,211,238,0.5)]"
            )}
          >
            {isAnalyzing ? (
              <><Scan className="w-5 h-5 animate-spin" /> Analyzing Chart...</>
            ) : (
              <><Sparkles className="w-5 h-5" /> Analyze Now</>
            )}
          </button>
          <button 
            onClick={handleReset} 
            className="px-6 py-4 bg-slate-700/60 hover:bg-slate-600 text-slate-300 hover:text-white rounded-xl transition-all border border-slate-600/50" 
            title="Reset"
          >
            <RotateCcw className="w-5 h-5" />
          </button>
        </div>

        {/* Analyzing State */}
        {isAnalyzing && (
          <div className="bg-slate-800/60 border border-cyan-500/20 rounded-3xl p-12 text-center space-y-8 backdrop-blur-sm">
            <div className="relative w-24 h-24 mx-auto">
              <div className="absolute inset-0 rounded-full border-4 border-slate-700"></div>
              <div className="absolute inset-0 rounded-full border-4 border-cyan-400 border-t-transparent animate-spin shadow-[0_0_20px_rgba(34,211,238,0.5)]"></div>
              <div className="absolute inset-2 rounded-full border-4 border-blue-500 border-b-transparent animate-spin" style={{ animationDirection: 'reverse', animationDuration: '1.5s' }}></div>
              <Scan className="absolute inset-0 m-auto w-8 h-8 text-cyan-400" />
            </div>
            <div>
              <p className="text-white font-bold text-xl">Professional Analysis in Progress</p>
              <p className="text-cyan-300 text-sm mt-2 font-medium">{ANALYSIS_STEPS[analysisStep]}</p>
            </div>
            <div className="w-full bg-slate-700/50 rounded-full h-2 max-w-md mx-auto overflow-hidden">
              <div className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 rounded-full transition-all duration-1000 shadow-lg" style={{ width: `${((analysisStep + 1) / ANALYSIS_STEPS.length) * 100}%` }}></div>
            </div>
          </div>
        )}

        {/* Results */}
        {result && !isAnalyzing && (
          <div ref={resultRef} className="space-y-5 scroll-mt-20 sm:scroll-mt-24" aria-live="polite">
            <section className={cn(
              'overflow-hidden rounded-2xl border bg-[#0b1220]/95 shadow-[0_24px_70px_rgba(0,0,0,0.4)] backdrop-blur-sm',
              result.decision === 'BUY' ? 'border-emerald-400/40' : result.decision === 'SELL' ? 'border-rose-400/40' : 'border-amber-300/40'
            )}>
              <div className="border-b border-white/10 px-4 py-4 sm:px-7 sm:py-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-black tracking-tight text-white sm:text-2xl">{result.symbol || 'Instrument unclear'}</h2>
                    <p className="mt-1 text-xs font-medium text-slate-400 sm:text-sm">1H bias + 15M entry</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-md border border-cyan-300/30 bg-cyan-300/10 px-2 py-1 text-[10px] font-extrabold tracking-[0.16em] text-cyan-200">BETA</span>
                    {analysisContextOnly && <span className="rounded-md border border-amber-300/30 bg-amber-300/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-200">Context only</span>}
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-500">{new Date(result.generated_at).toLocaleString()}</p>
              </div>

              <div className={cn(
                'px-4 py-5 sm:px-7 sm:py-7',
                result.decision === 'BUY' ? 'bg-emerald-500/[0.07]' : result.decision === 'SELL' ? 'bg-rose-500/[0.07]' : 'bg-amber-400/[0.06]'
              )}>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className={cn(
                      'inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-lg font-black tracking-wide sm:text-xl',
                      result.decision === 'BUY' ? 'bg-emerald-300 text-emerald-950' : result.decision === 'SELL' ? 'bg-rose-300 text-rose-950' : 'bg-amber-200 text-amber-950'
                    )}>
                      {result.decision === 'NO_TRADE' ? 'NO CLEAN SETUP' : result.decision}
                    </div>
                    {result.decision !== 'NO_TRADE' && orderLabel(result.order_type) && <p className="mt-2 text-sm font-semibold capitalize text-slate-300">{orderLabel(result.order_type)}</p>}
                  </div>
                  {formatPrice(result.current_price) && <div className="sm:text-right">
                    <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Current price</p>
                    <p className="mt-1 font-mono text-3xl font-bold tracking-tight text-white sm:text-4xl">{formatPrice(result.current_price)}</p>
                  </div>}
                </div>
                <p className="mt-4 border-t border-white/10 pt-3 text-sm leading-relaxed text-slate-300">
                  {summaryText(result)}
                </p>
                {result.confidence && <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{result.confidence} confidence</p>}
              </div>

              {result.decision === 'NO_TRADE' ? (
                <div className="space-y-5 p-4 sm:p-7">
                  <section className="rounded-xl border border-amber-200/20 bg-amber-200/[0.04] p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">Watch plan</h3>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-200">Ideas only · not signals</span>
                    </div>
                    <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-300">
                      {result.support_resistance.support !== null && <li><span className="font-semibold text-emerald-200">If/then idea:</span> If price reacts near support at {formatPrice(result.support_resistance.support)}, wait for confirmation before considering a setup.</li>}
                      {result.support_resistance.resistance !== null && <li><span className="font-semibold text-rose-200">If/then idea:</span> If price rejects near resistance at {formatPrice(result.support_resistance.resistance)}, wait for confirmation before considering a setup.</li>}
                      {result.support_resistance.support === null && result.support_resistance.resistance === null && <li>No visible support or resistance level is available for a watch idea.</li>}
                    </ul>
                  </section>

                  <div className="grid grid-cols-2 gap-3">
                    {result.support_resistance.support !== null && <div className="rounded-xl border border-slate-700/70 bg-slate-950/60 p-3 sm:p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Support</p><p className="mt-1 font-mono text-base font-bold text-white sm:text-lg">{formatPrice(result.support_resistance.support)}</p></div>}
                    {result.support_resistance.resistance !== null && <div className="rounded-xl border border-slate-700/70 bg-slate-950/60 p-3 sm:p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Resistance</p><p className="mt-1 font-mono text-base font-bold text-white sm:text-lg">{formatPrice(result.support_resistance.resistance)}</p></div>}
                  </div>

                  {typeof result.confidence_score === 'number' && Number.isFinite(result.confidence_score) && <section className="rounded-xl border border-slate-700/70 bg-slate-950/50 p-4">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300"><span>Confidence</span><span>{Math.max(0, Math.min(80, result.confidence_score))}/80</span></div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-cyan-300" style={{ width: `${Math.max(0, Math.min(80, result.confidence_score)) / 80 * 100}%` }} /></div>
                  </section>}
                </div>
              ) : (
                <div className="space-y-5 p-4 sm:p-7">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {result.entry !== null && <div className="rounded-xl border border-cyan-300/20 bg-cyan-300/[0.04] p-4"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-200">Entry</p><p className="mt-1 font-mono text-xl font-bold text-white">{formatPrice(result.entry)}</p><p className="mt-1 text-xs capitalize text-slate-400">{orderLabel(result.order_type)}</p></div>}
                    {result.stop_loss !== null && <div className="rounded-xl border border-rose-300/20 bg-rose-300/[0.04] p-4"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-rose-200">Stop Loss</p><p className="mt-1 font-mono text-xl font-bold text-white">{formatPrice(result.stop_loss)}</p>{result.stop_distance !== null && result.distance_unit && <p className="mt-1 text-xs text-slate-400">{result.stop_distance.toFixed(1)} {result.distance_unit} · 1.00R risk</p>}</div>}
                    {result.take_profits.filter(target => target.label === 'TP1' || target.label === 'TP2').map(target => <div key={target.label} className="rounded-xl border border-emerald-300/20 bg-emerald-300/[0.04] p-4"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-200">{target.label}</p><p className="mt-1 font-mono text-xl font-bold text-white">{formatPrice(target.price)}</p><p className="mt-1 text-xs text-slate-400">{target.distance.toFixed(1)} {target.distance_unit} · {target.risk_reward.toFixed(2)}R</p></div>)}
                  </div>

                  <p className="rounded-lg border border-slate-700/70 bg-slate-950/50 p-3 text-sm text-slate-300">{managementText(result.management_style)}</p>
                  {formatExpiry(result.expiry_candles) && <p className="rounded-lg border border-amber-300/20 bg-amber-300/[0.04] p-3 text-sm text-amber-100">Expires after {formatExpiry(result.expiry_candles)} if not filled. Cancel sooner if the setup is invalidated.</p>}

                  {result.rationale.length > 0 && <section className="rounded-xl border border-slate-700/70 bg-slate-950/45 p-4">
                    <h3 className="text-sm font-bold text-white">Why</h3>
                    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-300">{result.rationale.slice(0, 3).map((item, index) => <li key={index}>{item}</li>)}</ul>
                  </section>}
                  {result.invalidation && <p className="rounded-lg border border-rose-300/20 bg-rose-300/[0.04] p-3 text-sm text-slate-200"><span className="font-semibold text-rose-200">Invalidation:</span> {result.invalidation}</p>}

                  <section className="rounded-xl border border-slate-700/70 bg-slate-950/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-white">Position size</h3><span className="text-[10px] text-slate-500">Estimate only</span></div>
                    {!positionSizeSupported ? <p className="mt-2 text-sm text-slate-400">Position-size estimate unavailable for this pair.</p> : <>
                      <p className="mt-2 text-xs leading-relaxed text-slate-400">Confirm your broker’s contract size and account currency before using this estimate.</p>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <label className="text-xs font-semibold text-slate-300">Balance<input aria-label="Account balance" type="number" min="0" step="any" value={accountBalance} onChange={event => setAccountBalance(event.target.value)} placeholder="e.g. 1000" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" /></label>
                        <label className="text-xs font-semibold text-slate-300">Risk %<input aria-label="Risk percentage" type="number" min="0.01" max="100" step="0.1" value={riskPercent} onChange={event => setRiskPercent(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" /></label>
                      </div>
                      <p className="mt-3 text-sm text-slate-300">Risk budget: <span className="font-bold text-white">{Number.isFinite(riskBudget) && riskBudget > 0 ? riskBudget.toFixed(2) : '—'}</span></p>
                      <p className="mt-1 text-sm text-slate-300">Estimated size: <span className="font-bold text-cyan-200">{estimatedLots === null ? 'Enter balance and risk' : `${estimatedLots.toFixed(3)} lots`}</span></p>
                      <p className="mt-2 text-[11px] leading-relaxed text-slate-500">USD account and standard contract assumptions; this is not an order instruction.</p>
                    </>}
                  </section>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <button onClick={handleCopySignal} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-300 px-5 py-3.5 text-sm font-extrabold text-slate-950 transition hover:bg-cyan-200 sm:w-auto">
                      {copyStatus === 'copied' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copyStatus === 'copied' ? 'Signal copied' : 'Copy signal'}
                    </button>
                    {copyStatus === 'failed' && <span role="status" className="text-xs text-rose-300">Clipboard access failed. Copy the levels manually.</span>}
                  </div>
                </div>
              )}

              <details className="border-t border-white/10 bg-black/10 px-4 py-3 sm:px-7">
                <summary className="cursor-pointer list-none text-sm font-semibold text-slate-300 marker:hidden">Details</summary><span className="ml-1 text-xs text-slate-500">Warnings, evidence and raw reasons</span>
                <div className="mt-4 space-y-4 text-xs leading-relaxed text-slate-400">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <p><span className="text-slate-500">Bias:</span> {result.bias_1h}</p>
                    <p><span className="text-slate-500">Entry structure:</span> {result.structure_15m}</p>
                    {result.support_resistance.support !== null && <p><span className="text-slate-500">Nearest support:</span> {formatPrice(result.support_resistance.support)}{result.support_resistance.support_source ? ` (${result.support_resistance.support_source})` : ''}</p>}
                    {result.support_resistance.resistance !== null && <p><span className="text-slate-500">Nearest resistance:</span> {formatPrice(result.support_resistance.resistance)}{result.support_resistance.resistance_source ? ` (${result.support_resistance.resistance_source})` : ''}</p>}
                    {result.current_price !== null && <p><span className="text-slate-500">Visible current price:</span> {formatPrice(result.current_price)}</p>}
                    {result.support_resistance.support !== null && <p><span className="text-slate-500">Support source:</span> {result.support_resistance.support_source || 'Not provided'}</p>}
                    {result.support_resistance.resistance !== null && <p><span className="text-slate-500">Resistance source:</span> {result.support_resistance.resistance_source || 'Not provided'}</p>}
                    <p><span className="text-slate-500">Screenshot uploaded:</span> {result.screenshot_time ? new Date(result.screenshot_time).toLocaleString() : 'Unavailable'}</p>
                    <p><span className="text-slate-500">Strategy version:</span> {result.strategy_version}</p>
                    {result.log_id === null && <p className="text-amber-300">This analysis was not added to history.</p>}
                  </div>
                  <p><span className="text-slate-500">Decision reason:</span> {result.reason}</p>
                  {result.what_would_make_this_a_trade && <p><span className="text-slate-500">What would make this a trade:</span> {result.what_would_make_this_a_trade}</p>}
                  {result.rationale.length > 0 && <div><p className="mb-1 text-slate-500">Raw reasons</p><ul className="list-disc space-y-1 pl-4">{result.rationale.map((item, index) => <li key={`reason-${index}`}>{item}</li>)}</ul></div>}
                  {result.warnings.length > 0 && <div><p className="mb-1 text-slate-500">Warnings</p><ul className="list-disc space-y-1 pl-4">{result.warnings.map((item, index) => <li key={`warning-${index}`}>{item}</li>)}</ul></div>}
                </div>
              </details>
            </section>
            <p className="px-1 text-center text-[11px] leading-relaxed text-slate-500">Educational analysis from screenshots only. No live price, news or volume checked. Not financial advice. Trading carries risk of loss.</p>
          </div>
        )}

        {/* Empty State */}
        {!result && !isAnalyzing && (
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-12 text-center space-y-4 backdrop-blur-sm">
            <Scan className="w-16 h-16 text-slate-600 mx-auto opacity-50" />
            <p className="text-slate-400 text-sm font-medium">Upload exactly two chart screenshots to review their visible evidence</p>
            <p className="text-slate-600 text-xs">Supported: TradingView • MT4 • MT5 • CTrader • Any broker platform</p>
          </div>
        )}
      </div>
    </div>
  );
}
