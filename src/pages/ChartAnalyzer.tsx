import React, { useState, useRef, useEffect } from 'react';
import { Upload, Scan, TrendingUp, TrendingDown, Minus, AlertTriangle, RotateCcw, Zap, Shield, Sparkles } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { formatLegacyAnalyzerPrice, getLegacyTimeframePair, getLegacyWaitTimeframeSummary, getLegacyMainReason, getLegacyPlainEnglish, getLegacyWatchPlan, getLegacyPositionSizeLots, isLegacyPositionSizeSupported, isLegacyPublishableTrade } from '../lib/chartAnalyzerDisplay';
import { useAuth } from '../context/AuthContext';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function formatAnalyzerPrice(value: string | number | null | undefined, instrument: string): string {
  return formatLegacyAnalyzerPrice(value, instrument);
}

function createTimeframeHeaderCrop(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const cropWidth = Math.max(1, Math.ceil(image.naturalWidth * 0.55));
      const cropHeight = Math.max(1, Math.ceil(image.naturalHeight * 0.12));
      const canvas = document.createElement('canvas');
      canvas.width = cropWidth * 4;
      canvas.height = cropHeight * 4;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(dataUrl);
        return;
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

interface AnalysisResult {
  instrument: string;
  timeframe: string;
  trend: string;
  marketStructure: string;
  support: string;
  resistance: string;
  trade: string;
  status?: string;
  entryType?: string;
  entry: string;
  screenshotMarketPrice?: string;
  stopLoss: string;
  tp1: string;
  tp2: string;
  tp3: string;
  riskReward: string;
  confidence: number;
  reasoning: string;
  warnings: string;
  newsHasEvent?: boolean;
  newsStatus?: 'HIGH_IMPACT' | 'HIGH_IMPACT_UNASSESSED' | 'NO_HIGH_IMPACT' | 'UNAVAILABLE';
  newsEvent?: string;
  newsPrediction?: string;
  newsProbability?: number;
  newsReason?: string;
  newsBigMove?: boolean;
  tfStatus?: string;
  tfNote?: string;
  triggerPrice?: string;
}

const ANALYSIS_STEPS = [
  'Scanning chart for patterns...',
  'Analyzing price action & structure...',
  'Identifying support & resistance zones...',
  'Evaluating momentum indicators...',
  'Calculating optimal risk levels...',
  'Generating professional trade setup...',
  'Finalizing screenshot-based analysis...'
];

export default function ChartAnalyzer() {
  const { isAdmin } = useAuth();
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [selectedImage2, setSelectedImage2] = useState<string | null>(null);
  const [selectedFileName2, setSelectedFileName2] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState(0);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string>('');
  const [usage, setUsage] = useState(0);
  const [isPro, setIsPro] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [accountBalance, setAccountBalance] = useState('');
  const [riskPercent, setRiskPercent] = useState('1');
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState('');
  const [limits, setLimits] = useState({ freeDaily: 4, proDaily: 30 });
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
    if (!file.type.startsWith('image/')) { setError('Please upload an image file (PNG, JPG, JPEG)'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Image must be under 10MB'); return; }
    setError(''); setResult(null); setSelectedFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => setSelectedImage(e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) processFile(file); };
  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); };

  const processFile2 = (file: File) => {
    if (!file.type.startsWith('image/')) { setError('Chart 2: please upload an image file (PNG, JPG, JPEG)'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Chart 2: image must be under 10MB'); return; }
    setError(''); setResult(null); setSelectedFileName2(file.name);
    const reader = new FileReader();
    reader.onload = (e) => setSelectedImage2(e.target?.result as string);
    reader.readAsDataURL(file);
  };
  const handleImageSelect2 = (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; if (file) processFile2(file); };
  const handleDrop2 = (e: React.DragEvent) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) processFile2(file); };

  const handleAnalyze = async () => {
    if (!selectedImage) return;
    if (isPro) {
      if (usage >= limits.proDaily) { setError(`Daily Pro limit reached (${limits.proDaily}/${limits.proDaily}). Reset at UTC 00:00.`); return; }
    } else {
      if (usage >= limits.freeDaily) { setError(`Daily free limit reached (${limits.freeDaily}/${limits.freeDaily}). Upgrade to Pro for ${limits.proDaily} daily analyses!`); return; }
    }
    setIsAnalyzing(true); setAnalysisStep(0); setResult(null); setError('');
    try {
      const timeframeImageBase64 = await createTimeframeHeaderCrop(selectedImage);
      const timeframeImageBase64_2 = selectedImage2 ? await createTimeframeHeaderCrop(selectedImage2) : undefined;
      const requestBody = JSON.stringify({
        imageBase64: selectedImage,
        imageBase64_2: selectedImage2 || undefined,
        timeframeImageBase64,
        timeframeImageBase64_2,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setError('Please sign in again to analyze charts.');
        return;
      }
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` };
      let res = await fetch('/api/chart-analyzer', { method: 'POST', headers, body: requestBody });
      
      if (res.status === 503) {
        setAnalysisStep(analysisStep);
        await new Promise(r => setTimeout(r, 3000));
        res = await fetch('/api/chart-analyzer', { method: 'POST', headers, body: requestBody });
      }
      
      const data = await res.json();
      if (data.success) {
        setResult(data.analysis);
        const newUsage = usage + 1; 
        setUsage(newUsage);
        
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.email) {
          localStorage.setItem(`4xlifeai_usage_${user.email}`, newUsage.toString());
        }
        
        setTimeout(() => { resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
      } else {
        const errMsg = data.error || '';
        if (errMsg.includes('high demand') || errMsg.includes('UNAVAILABLE') || errMsg.includes('429')) {
          setError('The AI is temporarily busy. Please wait 30 seconds and try again.');
        } else {
          setError(errMsg || 'Failed to analyze chart. Please try again.');
        }
      }
    } catch (e: any) { setError('Network error. Please check your connection and try again.'); }
    finally { setIsAnalyzing(false); }
  };

  const handleReset = () => { setSelectedImage(null); setSelectedFileName(''); setSelectedImage2(null); setSelectedFileName2(''); setResult(null); setError(''); setAnalysisStep(0); if (fileInputRef.current) fileInputRef.current.value = ''; if (fileInput2Ref.current) fileInput2Ref.current.value = ''; };

  const handleSendConfirm = async () => {
    if (!result || !isAdmin || isPublishing || !isLegacyPublishableTrade(result.trade, result.entry, result.stopLoss)) return;
    setIsPublishing(true);
    setPublishMessage('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const rawPair = String(result.instrument || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const normalizedPair = ({ XAUUSDM: 'XAUUSD', GOLD: 'XAUUSD', GOLDUSD: 'XAUUSD', XAU: 'XAUUSD' } as Record<string, string>)[rawPair] || rawPair;
      const response = await fetch('/api/admin/manual-signal/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ pair: normalizedPair, analysis: { ...result, instrument: normalizedPair } }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Could not publish signal');
      if (data.signal) {
        setResult(current => current ? {
          ...current,
          entry: String(data.signal.entry_price),
          screenshotMarketPrice: String(data.signal.entry_price),
          stopLoss: String(data.signal.sl),
          tp1: String(data.signal.tp1),
          tp2: String(data.signal.tp2),
          tp3: String(data.signal.tp3),
          riskReward: '1:3',
        } : current);
      }
      setPublishMessage('Published to Today Signals, All Signals, and Engine Signal.');
    } catch (e: any) {
      setPublishMessage(e.message || 'Could not publish signal');
    } finally {
      setIsPublishing(false);
    }
  };

  const getTradeBadge = (trade: string) => {
    switch (trade.toUpperCase()) {
      case 'BUY': return { label: 'BUY', bg: 'bg-emerald-500/20', text: 'text-emerald-400', border: 'border-emerald-500/30', icon: TrendingUp };
      case 'SELL': return { label: 'SELL', bg: 'bg-red-500/20', text: 'text-red-400', border: 'border-red-500/30', icon: TrendingDown };
      default: return { label: 'WAIT', bg: 'bg-blue-500/20', text: 'text-blue-300', border: 'border-blue-500/30', icon: Minus };
    }
  };

  const getTrendColor = (trend: string) => {
    const upper = trend.toUpperCase();
    if (upper.includes('BULL')) return 'text-emerald-400';
    if (upper.includes('BEAR')) return 'text-red-400';
    return 'text-blue-400';
  };

  const getConfidenceColor = (c: number) => c >= 85 ? 'text-emerald-400' : c >= 70 ? 'text-cyan-400' : c >= 50 ? 'text-blue-400' : 'text-red-400';
  const getConfidenceBg = (c: number) => c >= 85 ? 'bg-emerald-500' : c >= 70 ? 'bg-cyan-500' : c >= 50 ? 'bg-blue-500' : 'bg-red-500';
  const getConfidenceLabel = (c: number) => c >= 70 ? 'Strong' : c >= 50 ? 'Moderate' : 'Developing';

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedValue(text);
      setTimeout(() => setCopiedValue(null), 2000);
    });
  };

  const isWaitResult = result?.trade.toUpperCase() !== 'BUY' && result?.trade.toUpperCase() !== 'SELL';
  const canPublishResult = Boolean(result && isLegacyPublishableTrade(result.trade, result.entry, result.stopLoss));
  const resultTimeframes = result ? getLegacyTimeframePair(result.timeframe) : null;
  const waitTimeframeSummary = result ? getLegacyWaitTimeframeSummary(result.trend, result.marketStructure, result.timeframe) : null;
  const watchPlan = result ? getLegacyWatchPlan(result.support, result.resistance, result.instrument) : [];
  const plainMarketStructure = getLegacyPlainEnglish(result?.marketStructure);
  const plainTrend = getLegacyPlainEnglish(result?.trend);
  const supportPriceLabel = result ? formatAnalyzerPrice(result.support, result.instrument) : 'Price unavailable';
  const resistancePriceLabel = result ? formatAnalyzerPrice(result.resistance, result.instrument) : 'Price unavailable';
  const currentPriceLabel = result ? [result.screenshotMarketPrice, result.entry].map(price => formatAnalyzerPrice(price, result.instrument)).find(price => price !== 'Price unavailable') || 'Price unavailable' : 'Price unavailable';
  const mainReason = getLegacyMainReason(result?.reasoning);
  const confidenceScore = Math.min(80, Math.max(0, Number(result?.confidence) || 0));
  const positionSizeLots = result ? getLegacyPositionSizeLots(result.instrument, result.entry, result.stopLoss, accountBalance, riskPercent) : null;

  return (
    <div className="flex-1 w-full bg-gradient-to-br from-slate-900 via-blue-900 to-slate-900 min-h-screen">
      {/* Premium Gradient Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 right-1/3 w-96 h-96 bg-cyan-500/20 rounded-full blur-3xl opacity-20"></div>
        <div className="absolute bottom-1/3 left-1/4 w-80 h-80 bg-blue-500/20 rounded-full blur-3xl opacity-20"></div>
      </div>

      {/* Header */}
      <div className="relative bg-gradient-to-b from-slate-800/80 to-slate-900/40 border-b border-cyan-500/20 backdrop-blur-md py-8 px-4 sticky top-0 z-40">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center gap-4 mb-3">
            <div className="w-14 h-14 bg-gradient-to-br from-cyan-400/30 to-blue-500/30 border border-cyan-400/50 rounded-2xl flex items-center justify-center shadow-[0_0_30px_rgba(34,211,238,0.3)]">
              <Sparkles className="w-7 h-7 text-cyan-400" />
            </div>
            <div>
              <h1 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-400">
                Professional Chart Scanner
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">AI chart analysis from your screenshots</p>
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
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="relative max-w-6xl mx-auto px-4 py-8 space-y-8">
        {/* Upload Area */}
        <div 
          onDrop={handleDrop} 
          onDragOver={handleDragOver} 
          className={cn(
            "border-2 border-dashed rounded-3xl p-12 text-center transition-all cursor-pointer backdrop-blur-sm",
            selectedImage 
              ? "border-cyan-400/50 bg-cyan-500/10 shadow-[0_0_30px_rgba(34,211,238,0.2)]" 
              : "border-blue-500/30 bg-blue-500/5 hover:border-cyan-400/40 hover:bg-cyan-500/8 hover:shadow-[0_0_25px_rgba(34,211,238,0.15)]"
          )} 
          onClick={() => fileInputRef.current?.click()}
        >
          <input ref={fileInputRef} type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
          {selectedImage ? (
            <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <img src={selectedImage} alt="Selected chart" className="max-h-96 mx-auto rounded-2xl border border-cyan-400/30 shadow-2xl" />
              <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 1 — Main screenshot (timeframe read from chart)</p>
              <p className="text-sm text-slate-400 font-medium">{selectedFileName}</p>
              <p className="text-xs text-slate-600">Click or drop to replace</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="w-20 h-20 mx-auto bg-gradient-to-br from-cyan-500/20 to-blue-500/20 border border-cyan-400/40 rounded-2xl flex items-center justify-center">
                <Upload className="w-10 h-10 text-cyan-400" />
              </div>
              <div>
                <p className="text-lg font-bold text-white">Chart 1 — Main screenshot (timeframe read from chart)</p>
                <p className="text-sm text-slate-400 mt-1">Drop or click to select your chart</p>
                <p className="text-xs text-slate-600 mt-3">PNG, JPG, JPEG • Max 10MB • TradingView, MT4, MT5 supported</p>
              </div>
            </div>
          )}
        </div>

        {/* Chart 2 — Additional screenshot (optional) */}
        <div
          onDrop={handleDrop2}
          onDragOver={handleDragOver}
          className={cn(
            "border-2 border-dashed rounded-2xl p-5 text-center transition-all cursor-pointer backdrop-blur-sm",
            selectedImage2
              ? "border-cyan-400/50 bg-cyan-500/10"
              : "border-slate-600/40 bg-slate-800/20 hover:border-cyan-400/40"
          )}
          onClick={() => fileInput2Ref.current?.click()}
        >
          <input ref={fileInput2Ref} type="file" accept="image/*" onChange={handleImageSelect2} className="hidden" />
          {selectedImage2 ? (
            <div className="flex items-center justify-center gap-4">
              <img src={selectedImage2} alt="Second chart screenshot" className="max-h-28 rounded-xl border border-cyan-400/30" />
              <div className="text-left">
                <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 2 — Additional screenshot (timeframe read from chart)</p>
                <p className="text-sm text-slate-400 font-medium mt-0.5">{selectedFileName2}</p>
                <p className="text-[11px] text-slate-500 mt-1">Click to replace</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">
              <span className="font-bold text-slate-200">+ Chart 2 (optional):</span> another screenshot of the same instrument. The analyzer reads its timeframe from the chart itself.
            </p>
          )}
        </div>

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
            disabled={!selectedImage || isAnalyzing || (isPro ? usage >= limits.proDaily : usage >= limits.freeDaily)} 
            className={cn(
              "flex-1 flex items-center justify-center gap-2 py-4 rounded-xl font-bold text-sm tracking-wide transition-all",
              !selectedImage || isAnalyzing || (isPro ? usage >= limits.proDaily : usage >= limits.freeDaily) 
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
          <div ref={resultRef} className="space-y-6">
            {/* Trade Decision Card */}
            <div className={cn(
              "rounded-2xl p-6 sm:p-8 border-2 flex items-center justify-between flex-wrap gap-6 backdrop-blur-sm",
              isWaitResult ? 'bg-amber-500/10 border-amber-400/40' : getTradeBadge(result.trade).bg,
              isWaitResult ? 'border-amber-400/40' : getTradeBadge(result.trade).border
            )}>
              <div className="flex items-center gap-4">
                {(() => {
                  const BadgeIcon = isWaitResult ? Minus : getTradeBadge(result.trade).icon;
                  return <BadgeIcon className={cn("w-12 h-12", isWaitResult ? 'text-amber-300' : getTradeBadge(result.trade).text)} />;
                })()}
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Trade decision</p>
                  <p className={cn("text-3xl sm:text-4xl font-black", isWaitResult ? 'text-amber-300' : getTradeBadge(result.trade).text)}>
                    {isWaitResult ? 'WAIT: no trade yet' : getTradeBadge(result.trade).label}
                  </p>
                  {isWaitResult && <p className="mt-2 text-sm text-slate-300">{mainReason}</p>}
                </div>
              </div>
              {!isWaitResult && (
                <div className="text-right">
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Confidence</p>
                  <p className={cn("text-3xl font-black", getConfidenceColor(confidenceScore))}>{confidenceScore}/80</p>
                  <p className={cn("text-xs font-semibold mt-1", getConfidenceColor(confidenceScore))}>{getConfidenceLabel(confidenceScore)}</p>
                </div>
              )}
              {isWaitResult && (
                <div className="text-right">
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Current screenshot price</p>
                  <p className="text-2xl sm:text-3xl font-black text-white">{currentPriceLabel}</p>
                </div>
              )}
            </div>

            {!isWaitResult && (
              <div className="w-full bg-slate-700/50 rounded-full h-2.5 overflow-hidden border border-slate-600/50" aria-label={`Confidence ${confidenceScore} out of 80`}>
                <div className={cn("h-full rounded-full transition-all duration-1000 shadow-lg", getConfidenceBg(confidenceScore))} style={{ width: `${confidenceScore / 80 * 100}%` }}></div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2">{result.instrument}</span>
              {resultTimeframes?.lower && <span className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2">{resultTimeframes.display}</span>}
              {result.status === 'CONTEXT_ONLY' && <span className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">Context only</span>}
            </div>

            {isWaitResult && waitTimeframeSummary && (
              <p className="text-sm text-slate-300">{waitTimeframeSummary}</p>
            )}

            {(plainMarketStructure || supportPriceLabel !== 'Price unavailable' || resistancePriceLabel !== 'Price unavailable') && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {plainMarketStructure && (
                  <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-5 backdrop-blur-sm">
                    <p className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-3">Market Structure</p>
                    <p className="text-sm text-slate-200 leading-relaxed">{plainMarketStructure}</p>
                  </div>
                )}
                {(supportPriceLabel !== 'Price unavailable' || resistancePriceLabel !== 'Price unavailable') && (
                  <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-5 backdrop-blur-sm">
                    <p className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-3">Support / Resistance Levels</p>
                    <div className="flex items-center justify-between">
                      {supportPriceLabel !== 'Price unavailable' && <div><p className="text-xs text-slate-500">Support</p><p className="text-lg font-bold text-emerald-400">{supportPriceLabel}</p></div>}
                      {supportPriceLabel !== 'Price unavailable' && resistancePriceLabel !== 'Price unavailable' && <div className="text-2xl text-slate-600">—</div>}
                      {resistancePriceLabel !== 'Price unavailable' && <div className="text-right"><p className="text-xs text-slate-500">Resistance</p><p className="text-lg font-bold text-red-400">{resistancePriceLabel}</p></div>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Trade Levels */}
            {!isWaitResult && (
              <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-6 space-y-5 backdrop-blur-sm">
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-3">
                    <Shield className="w-5 h-5 text-cyan-400" />
                    <h2 className="text-lg font-bold text-white">Trade Levels</h2>
                  </div>
                  <div className={cn(
                    "px-5 py-3 rounded-xl font-bold text-lg flex items-center gap-2",
                    result.trade.toUpperCase() === 'BUY'
                      ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-400'
                      : 'bg-red-500/20 border border-red-500/50 text-red-400'
                  )}>
                    {result.trade.toUpperCase() === 'BUY' ? '↗️ BUY' : '↘️ SELL'}
                  </div>
                </div>
                <p className="text-xs text-slate-400 font-medium">{result.trade.toUpperCase() === 'BUY' ? 'Use these prices to BUY' : 'Use these prices to SELL'}</p>
                <p className="text-xs text-slate-500">Screenshot price: {formatAnalyzerPrice(result.screenshotMarketPrice || result.entry, result.instrument)}.</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {[
                    { label: 'Entry', value: formatAnalyzerPrice(result.entry, result.instrument), color: 'text-white', bg: 'bg-slate-700/50' },
                    { label: 'Stop Loss', value: formatAnalyzerPrice(result.stopLoss, result.instrument), color: 'text-red-400', bg: 'bg-red-500/10' },
                    { label: 'TP1', value: formatAnalyzerPrice(result.tp1, result.instrument), color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                    { label: 'TP2', value: formatAnalyzerPrice(result.tp2, result.instrument), color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                    { label: 'TP3', value: formatAnalyzerPrice(result.tp3, result.instrument), color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                  ].map((level) => (
                    <button
                      key={level.label}
                      onClick={() => copyToClipboard(level.value)}
                      className={cn("border border-slate-600/50 rounded-xl p-3 text-center transition-all hover:border-cyan-400/50 hover:shadow-lg group relative", level.bg)}
                      title={`Click to copy ${level.label}`}
                    >
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1">{level.label}</p>
                      <p className={cn("text-sm font-bold", level.color)}>{level.value}</p>
                      <div className="absolute -top-8 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity text-xs bg-slate-700 text-cyan-300 px-2 py-1 rounded whitespace-nowrap pointer-events-none">
                        {copiedValue === level.value ? '✓ Copied!' : 'Click to copy'}
                      </div>
                    </button>
                  ))}
                </div>
                {result.riskReward && result.riskReward !== 'N/A' && (
                  <div className="flex items-center justify-between pt-4 border-t border-slate-700/50">
                    <div>
                      <p className="text-xs text-slate-500 font-medium">Risk : Reward Ratio</p>
                      <p className="text-2xl font-bold text-cyan-400 mt-1">{result.riskReward}</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isWaitResult && (
              <div className="bg-amber-500/5 border border-amber-400/25 rounded-2xl p-5 space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-amber-200">Watch plan</h2>
                  <p className="text-xs text-slate-400 mt-1">Ideas only, based on levels visible in the screenshots.</p>
                </div>
                {watchPlan.length > 0 ? (
                  <ul className="space-y-2 text-sm text-slate-200">{watchPlan.map(idea => <li key={idea}>• {idea}</li>)}</ul>
                ) : <p className="text-sm text-slate-400">No clear visible support or resistance levels were returned. Do not trade now.</p>}
                <p className="text-sm font-bold text-amber-300">Do not trade now.</p>
              </div>
            )}

            {/* News Bias strip — one line, tap to expand */}
            {isAdmin && !isWaitResult && canPublishResult && (
              <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-5">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Admin confirmation</p>
                <p className="mt-2 text-sm text-slate-300">Publish this screenshot-based setup using the chart Entry shown above.</p>
                <button type="button" onClick={handleSendConfirm} disabled={isPublishing || publishMessage.startsWith('Published')} className="mt-4 w-full rounded-xl bg-amber-400 px-5 py-3 font-black text-slate-950 disabled:opacity-60">
                  {isPublishing ? 'Publishing...' : publishMessage.startsWith('Published') ? 'Published' : 'Send Confirm'}
                </button>
                {publishMessage && <p className={cn('mt-3 text-sm', publishMessage.startsWith('Published') ? 'text-emerald-300' : 'text-red-300')}>{publishMessage}</p>}
              </div>
            )}


            {/* Dual-timeframe alignment strip */}
            {resultTimeframes?.lower && ['ALIGNED', 'CONFLICT'].includes(result.tfStatus || '') && !isWaitResult && (
              <div className={cn(
                "rounded-2xl px-5 py-3.5 backdrop-blur-sm border",
                result.tfStatus === 'ALIGNED' ? "bg-emerald-500/10 border-emerald-500/40" : "bg-amber-500/10 border-amber-500/40"
              )}>
                <p className="text-sm font-bold">{result.tfStatus === 'ALIGNED' ? <span className="text-emerald-300">Timeframes aligned</span> : <span className="text-amber-300">Timeframes disagree</span>}</p>
              </div>
            )}

            {/* Reasoning & Warnings */}
            <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-5 sm:p-6 space-y-4 backdrop-blur-sm">
              <h2 className="text-lg font-bold text-white">Analysis Reasoning</h2>
              <div className="space-y-3 text-sm text-slate-300 leading-relaxed">
                {plainTrend && <p><span className="font-semibold text-slate-100">Bias:</span> {resultTimeframes?.higher ? `${resultTimeframes.higher} ` : ''}{plainTrend}</p>}
                {plainMarketStructure && <p><span className="font-semibold text-slate-100">Entry structure:</span> {plainMarketStructure}</p>}
                {(formatAnalyzerPrice(result.support, result.instrument) !== 'Price unavailable' || formatAnalyzerPrice(result.resistance, result.instrument) !== 'Price unavailable') && (
                  <p><span className="font-semibold text-slate-100">Key levels:</span> Support {formatAnalyzerPrice(result.support, result.instrument)} · Resistance {formatAnalyzerPrice(result.resistance, result.instrument)}</p>
                )}
                <p><span className="font-semibold text-slate-100">{isWaitResult ? 'Why wait:' : 'Why this trade:'}</span> {mainReason || result.marketStructure}</p>
                {result.triggerPrice && formatAnalyzerPrice(result.triggerPrice, result.instrument) !== 'Price unavailable' && <p><span className="font-semibold text-slate-100">What would change it:</span> Watch for a move through {formatAnalyzerPrice(result.triggerPrice, result.instrument)}.</p>}
                <p><span className="font-semibold text-slate-100">Risk note:</span> Screenshot-based analysis only; no live price or news was checked.</p>
              </div>
              {((result.warnings && result.warnings !== 'None' && result.warnings !== '') || result.tfNote) && (
                <details className="rounded-xl border border-slate-700 bg-slate-900/40 p-4">
                  <summary className="cursor-pointer text-sm font-semibold text-slate-300">Details</summary>
                  <div className="mt-3 space-y-2 text-xs text-slate-400">
                    {result.warnings && result.warnings !== 'None' && <p>{result.warnings}</p>}
                    {result.tfNote && <p>{result.tfNote}</p>}
                  </div>
                </details>
              )}
            </div>

            {/* Position Size Calculator */}
            {!isWaitResult && canPublishResult && (
              <div className="bg-gradient-to-br from-cyan-500/10 to-blue-500/10 border border-cyan-500/30 rounded-2xl p-5 sm:p-6 space-y-5 backdrop-blur-sm">
                <div className="flex items-center gap-3">
                  <Zap className="w-5 h-5 text-cyan-400" />
                  <h2 className="text-lg font-bold text-white">Position Size Calculator</h2>
                </div>
                {isLegacyPositionSizeSupported(result.instrument) ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="text-xs font-semibold text-slate-300">Account balance
                      <input type="number" min="0" step="any" value={accountBalance} onChange={event => setAccountBalance(event.target.value)} placeholder="e.g. 1000" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" />
                    </label>
                    <label className="text-xs font-semibold text-slate-300">Risk per trade (%)
                      <input type="number" min="0.01" max="100" step="0.1" value={riskPercent} onChange={event => setRiskPercent(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400" />
                    </label>
                    <p className="sm:col-span-2 text-sm text-slate-300">Estimated size: <span className="font-bold text-cyan-200">{positionSizeLots === null ? 'Enter a valid balance and risk' : `${positionSizeLots.toFixed(3)} lots`}</span></p>
                    <p className="sm:col-span-2 text-xs text-slate-500">Estimate only. Confirm contract size and pip value with your broker before use.</p>
                  </div>
                ) : <p className="text-sm text-slate-300">Position size unavailable for this instrument.</p>}
              </div>
            )}

            {/* Comprehensive Disclaimer & Market Warning */}
            <div className="space-y-4">
              {/* Kill Zone Warning */}
              <div className="bg-orange-500/15 border border-orange-500/40 rounded-xl p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-orange-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-orange-300">⚡ High Volatility Kill Zone</p>
                    <p className="text-sm text-orange-200/80 mt-1">
                      🔴 <strong>London Session (08:00-17:00 UTC)</strong> & <strong>New York Session (13:00-22:00 UTC)</strong> experience extreme volatility and rapid price movements. 
                      Use TIGHTER stops and smaller positions during these windows. Many traders get stopped out in the kill zone — trade with caution.
                    </p>
                  </div>
                </div>
              </div>

              {/* Legal Disclaimer */}
              <div className="bg-slate-800/60 border border-slate-700/40 rounded-xl p-5 space-y-3">
                <p className="text-xs font-bold text-slate-300 uppercase tracking-wider">📋 Important Disclaimers</p>
                <div className="space-y-2 text-xs text-slate-400 leading-relaxed">
                  <p>
                    <strong>🚫 Not Financial Advice:</strong> 4xLifeAI Chart Analyzer is an educational tool only. Nothing here constitutes financial advice, investment advice, or a recommendation to buy/sell. Always consult a licensed financial advisor before trading.
                  </p>
                  <p>
                    <strong>📊 Probability, Not Certainty:</strong> All trading is based on <strong>probabilities, not predictions</strong>. No analysis tool (manual or AI) can predict exact market movements. Past performance does not guarantee future results.
                  </p>
                  <p>
                    <strong>⚠️ Full Risk Disclosure:</strong> Trading and investing involve substantial risk of loss, including potential loss of principal. You could lose your entire investment. Only trade what you can afford to lose.
                  </p>
                  <p>
                    <strong>💡 Recommended:</strong> Use your own verified analysis process and risk controls before placing any trade.
                  </p>
                </div>
              </div>

              {/* Simple Footer Disclaimer */}
              <div className="bg-slate-800/40 border border-slate-700/30 rounded-xl p-4 text-center">
                <p className="text-sm text-slate-400">Educational analysis from screenshots only. No live price, news or volume checked. Not financial advice. Trading carries risk of loss.</p>
              </div>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!result && !isAnalyzing && (
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-12 text-center space-y-4 backdrop-blur-sm">
            <Scan className="w-16 h-16 text-slate-600 mx-auto opacity-50" />
            <p className="text-slate-400 text-sm font-medium">Upload a chart to receive AI analysis and trade ideas from your screenshot</p>
            <p className="text-slate-600 text-xs">Supported: TradingView • MT4 • MT5 • CTrader • Any broker platform</p>
          </div>
        )}
      </div>
    </div>
  );
}
