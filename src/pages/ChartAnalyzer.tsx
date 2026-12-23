import React, { useState, useRef, useEffect } from 'react';
import { Upload, Scan, TrendingUp, TrendingDown, Minus, AlertTriangle, RotateCcw, Zap, Shield, Sparkles } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function isRealPrice(value: string | undefined): boolean {
  const normalized = String(value ?? '').trim().replace(/,/g, '');
  if (!normalized || /^(n\/?a|unavailable|null|undefined)$/i.test(normalized)) return false;
  return Number.isFinite(Number(normalized));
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
  planStatus?: 'CANDIDATE' | 'APPROVED' | null;
  orderType?: 'BUY' | 'SELL' | 'BUY LIMIT' | 'SELL LIMIT' | null;
  entryType?: string;
  entry: string;
  screenshotMarketPrice?: string;
  stopLoss: string;
  tp1: string;
  tp2: string;
  tp3: string;
  riskReward: string;
  tp2RiskReward?: string;
  tp3RiskReward?: string;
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
}

const ANALYSIS_STEPS = [
  'Scanning chart for patterns...',
  'Analyzing price action & structure...',
  'Identifying support & resistance zones...',
  'Evaluating momentum indicators...',
  'Calculating optimal risk levels...',
  'Generating professional trade setup...',
  'Finalizing AI chart analysis from your screenshots...'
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
  const [usage, setUsage] = useState<number | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [showNewsDetail, setShowNewsDetail] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState('');
  const [limits, setLimits] = useState({ freeDaily: 4, proDaily: 30 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInput2Ref = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const checkUserStatus = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const accessToken = session?.access_token;
        if (!accessToken) return;
        const response = await fetch('/api/chart-analyzer/usage', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) return;
        const data = await response.json();
        setUsage(Number(data.usage) || 0);
        setIsPro(data.plan === 'PRO');
        if (data.limits) setLimits(data.limits);
      } catch {
        setUsage(null);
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
    setIsAnalyzing(true); setAnalysisStep(0); setResult(null); setError(''); setShowNewsDetail(false);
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
      const requestHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) requestHeaders.Authorization = `Bearer ${session.access_token}`;
      let res = await fetch('/api/chart-analyzer', { method: 'POST', headers: requestHeaders, body: requestBody });
      
      if (res.status === 503) {
        setAnalysisStep(analysisStep);
        await new Promise(r => setTimeout(r, 3000));
        res = await fetch('/api/chart-analyzer', { method: 'POST', headers: requestHeaders, body: requestBody });
      }
      
      const data = await res.json();
      if (data.success) {
        setResult(data.analysis);
        if (Number.isFinite(Number(data.usage?.count))) setUsage(Number(data.usage.count));
        
        setTimeout(() => { resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
      } else {
        const errMsg = data.error || '';
        if (errMsg.includes('Please sign in') || res.status === 401) {
          setError('Please sign in to use Chart Analyzer.');
        } else if (res.status === 429 && data.usage !== undefined) {
          if (Number.isFinite(Number(data.usage))) setUsage(Number(data.usage));
          setError(data.error || 'You have reached your daily Chart Analyzer limit. Please try again after 00:00 UTC or upgrade your plan.');
        } else if (errMsg.includes('high demand') || errMsg.includes('UNAVAILABLE') || errMsg.includes('429')) {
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
    if (!result || !isAdmin || result.status !== 'PLANNED' || result.planStatus !== 'APPROVED' || isPublishing) return;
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
  const getConfidenceLabel = (c: number) => c >= 95 ? 'Exceptional' : c >= 85 ? 'Very Strong' : c >= 70 ? 'Strong' : c >= 50 ? 'Moderate' : 'Weak';

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedValue(text);
      setTimeout(() => setCopiedValue(null), 2000);
    });
  };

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
            <span className="text-slate-400 font-medium">{usage === null ? '—' : `${usage}/${isPro ? limits.proDaily : limits.freeDaily} ${isPro ? 'Pro' : 'Free'} Daily`}</span>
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
        {usage !== null && usage >= limits.freeDaily && !isPro && !error && !result && (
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
            disabled={!selectedImage || isAnalyzing}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 py-4 rounded-xl font-bold text-sm tracking-wide transition-all",
              !selectedImage || isAnalyzing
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
              "rounded-2xl p-8 border-2 flex items-center justify-between flex-wrap gap-6 backdrop-blur-sm",
              getTradeBadge(result.trade).bg, 
              getTradeBadge(result.trade).border
            )}>
              <div className="flex items-center gap-4">
                {(() => { 
                  const BadgeIcon = getTradeBadge(result.trade).icon; 
                  return <BadgeIcon className={cn("w-12 h-12", getTradeBadge(result.trade).text)} />; 
                })()}
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Trade Decision</p>
                  <p className={cn("text-4xl font-black", getTradeBadge(result.trade).text)}>
                    {result.planStatus === 'CANDIDATE' ? result.orderType : result.status !== 'PLANNED' ? 'Setup not approved' : result.entryType?.endsWith('LIMIT') ? result.entryType : getTradeBadge(result.trade).label}
                  </p>
                  {result.planStatus === 'CANDIDATE' && <p className="text-xs font-semibold text-slate-400 mt-1">Indicative only · Do not trade</p>}
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Setup Strength</p>
                <p className={cn("text-4xl font-black", getConfidenceColor(result.confidence))}>
                  {result.confidence}%
                </p>
                <p className={cn("text-xs font-semibold mt-1", getConfidenceColor(result.confidence))}>
                  {getConfidenceLabel(result.confidence)}
                </p>
              </div>
            </div>

            {/* Confidence Bar */}
            <div className="w-full bg-slate-700/50 rounded-full h-2.5 overflow-hidden border border-slate-600/50">
              <div className={cn("h-full rounded-full transition-all duration-1000 shadow-lg", getConfidenceBg(result.confidence))} style={{ width: `${result.confidence}%` }}></div>
            </div>

            {/* Quick Info Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { label: 'Instrument', value: result.instrument, icon: '📊', color: 'text-cyan-300' },
                { label: 'Timeframe', value: result.timeframe, icon: '⏱️', color: 'text-cyan-300' },
                { label: 'Trend Direction', value: result.trend, icon: '📈', color: getTrendColor(result.trend) },
              ].map((item) => (
                <div key={item.label} className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 backdrop-blur-sm hover:border-cyan-400/30 transition-colors">
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-2">{item.label}</p>
                  <p className={cn("text-lg font-bold", item.color)}>{item.value}</p>
                </div>
              ))}
            </div>

            {/* Market Structure & Support/Resistance */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-5 backdrop-blur-sm">
                <p className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-3">Market Structure</p>
                <p className="text-sm text-slate-200 leading-relaxed">{result.marketStructure}</p>
              </div>
              <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-5 backdrop-blur-sm">
                <p className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-3">Support / Resistance Levels</p>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Support</p>
                    <p className="text-lg font-bold text-emerald-400">{result.support}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-2xl text-slate-600">—</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-500">Resistance</p>
                    <p className="text-lg font-bold text-red-400">{result.resistance}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Trade Levels */}
            <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-6 space-y-5 backdrop-blur-sm">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <Shield className="w-5 h-5 text-cyan-400" />
                  <h2 className="text-lg font-bold text-white">Trade Levels</h2>
                </div>
                
                {/* ACTION BADGE - Shows BUY/SELL/WAIT prominently */}
                <div className={cn(
                  "px-6 py-3 rounded-xl font-bold text-lg flex items-center gap-2",
                  result.trade.toUpperCase() === 'BUY' 
                    ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-400' 
                    : result.trade.toUpperCase() === 'SELL' 
                      ? 'bg-red-500/20 border border-red-500/50 text-red-400'
                      : 'bg-blue-500/20 border border-blue-500/50 text-blue-300'
                )}>
                  {result.status === 'PLANNED' && result.trade.toUpperCase() === 'BUY' && `↗️ ${result.entryType === 'BUY LIMIT' ? 'BUY LIMIT' : 'BUY'}`}
                  {result.status === 'PLANNED' && result.trade.toUpperCase() === 'SELL' && `↘️ ${result.entryType === 'SELL LIMIT' ? 'SELL LIMIT' : 'SELL'}`}
                  {result.status !== 'PLANNED' && (result.planStatus === 'CANDIDATE' ? result.orderType : 'Setup not approved')}
                </div>
              </div>

              {/* Use these prices to [BUY/SELL] */}
              <p className="text-xs text-slate-500 font-medium">
                {result.trade.toUpperCase() === 'BUY' && (result.status === 'PLANNED' ? result.entryType === 'BUY LIMIT' ? 'BUY LIMIT — planned, not active' : '🔼 Use these prices to BUY' : result.planStatus === 'CANDIDATE' ? 'BUY bias; indicative only' : 'BUY bias; setup not approved')}
                {result.trade.toUpperCase() === 'SELL' && (result.status === 'PLANNED' ? result.entryType === 'SELL LIMIT' ? 'SELL LIMIT — planned, not active' : '🔽 Use these prices to SELL' : result.planStatus === 'CANDIDATE' ? 'SELL bias; indicative only' : 'SELL bias; setup not approved')}
                {result.trade.toUpperCase() === 'WAIT' && 'Setup not approved — do not trade now'}
              </p>
              <p className="text-xs text-slate-500">{result.planStatus === 'CANDIDATE' ? 'Indicative levels only; do not trade.' : result.status === 'DIRECTIONAL_ONLY' ? 'Tentative structure levels only. This setup is not approved for execution.' : result.entryType?.endsWith('LIMIT') ? `APPROVED ${result.entryType} — pending and not active until price reaches the Entry below.` : 'Entry uses the visible current-price marker from the lowest-timeframe screenshot.'} Screenshot price: {result.screenshotMarketPrice || 'Unavailable'}.</p>

              {result.trade.toUpperCase() === 'WAIT' && isRealPrice(result.entry) && isRealPrice(result.stopLoss) && isRealPrice(result.tp1) && (
                <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-3 flex items-start gap-2.5">
                  <span className="text-base leading-none mt-0.5">⏸️</span>
                  <p className="text-xs sm:text-sm text-amber-200 leading-relaxed">
                    <span className="font-bold text-amber-300">PLANNED — not active.</span> Do NOT trade now. This plan triggers only if price reaches the Entry level below.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                {[
                  { label: 'Entry (Chart)', value: result.entry, color: 'text-white', bg: 'bg-slate-700/50' },
                  { label: 'Stop Loss', value: result.stopLoss, color: 'text-red-400', bg: 'bg-red-500/10' },
                  { label: 'TP1', value: result.tp1, rr: result.riskReward, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                  { label: 'TP2', value: result.tp2, rr: result.tp2RiskReward, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                  { label: 'TP3', value: result.tp3, rr: result.tp3RiskReward, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
                ].map((level) => (
                  <button
                    key={level.label}
                    onClick={() => copyToClipboard(level.value)}
                    className={cn("border border-slate-600/50 rounded-xl p-3 text-center transition-all hover:border-cyan-400/50 hover:shadow-lg group relative", level.bg)}
                    title={`Click to copy ${level.label}`}
                  >
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1">{level.label}</p>
                    <p className={cn("text-sm font-bold", level.color)}>{level.value}</p>
                    {'rr' in level && level.rr && level.rr !== 'N/A' && <p className="text-[10px] text-slate-400 mt-1">{level.rr} R:R</p>}
                    <div className="absolute -top-8 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity text-xs bg-slate-700 text-cyan-300 px-2 py-1 rounded whitespace-nowrap pointer-events-none">
                      {copiedValue === level.value ? '✓ Copied!' : 'Click to copy'}
                    </div>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-4 border-t border-slate-700/50">
                <div>
                  <p className="text-xs text-slate-500 font-medium">Risk : Reward Ratio</p>
                  <p className="text-2xl font-bold text-cyan-400 mt-1">{result.riskReward}</p>
                </div>
              </div>
            </div>

            {/* News Bias strip — one line, tap to expand */}
            {isAdmin && result.status === 'PLANNED' && result.planStatus === 'APPROVED' && result.trade.toUpperCase() !== 'WAIT' && (
              <div className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-5">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Admin confirmation</p>
                <p className="mt-2 text-sm text-slate-300">Publish this screenshot-based setup using the chart Entry shown above.</p>
                <button type="button" onClick={handleSendConfirm} disabled={isPublishing || publishMessage.startsWith('Published')} className="mt-4 w-full rounded-xl bg-amber-400 px-5 py-3 font-black text-slate-950 disabled:opacity-60">
                  {isPublishing ? 'Publishing...' : publishMessage.startsWith('Published') ? 'Published' : 'Send Confirm'}
                </button>
                {publishMessage && <p className={cn('mt-3 text-sm', publishMessage.startsWith('Published') ? 'text-emerald-300' : 'text-red-300')}>{publishMessage}</p>}
              </div>
            )}

            {result.newsHasEvent && result.newsEvent && (
              <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl px-5 py-3.5 backdrop-blur-sm">
                <button
                  onClick={() => setShowNewsDetail(v => !v)}
                  className="w-full flex items-center justify-between gap-3 text-left"
                  title="Tap for the reason"
                >
                  <p className="text-sm font-bold truncate">
                    <span className="text-slate-200">📰 {result.newsEvent}</span>
                    <span className="mx-2 text-slate-500">→</span>
                    {result.newsStatus === 'HIGH_IMPACT_UNASSESSED' ? (
                      <span className="text-amber-400">⚠️ HIGH IMPACT</span>
                    ) : (
                      <>
                        <span className={cn(
                          result.newsPrediction === 'BUY' ? 'text-emerald-400' :
                          result.newsPrediction === 'SELL' ? 'text-red-400' : 'text-slate-300'
                        )}>
                          {result.newsPrediction === 'BUY' ? 'BUY 🐂' : result.newsPrediction === 'SELL' ? 'SELL 🐻' : 'NEUTRAL ⚖️'}
                        </span>
                        {result.newsProbability !== undefined && (
                          <span className={cn('ml-2', result.newsProbability >= 65 ? 'text-emerald-400' : 'text-amber-400')}>
                            {result.newsProbability}%
                          </span>
                        )}
                      </>
                    )}
                    {result.newsBigMove && <span className="ml-2 text-amber-400">· ⚠️ big move</span>}
                  </p>
                  <span className="text-xs text-slate-500 shrink-0">{showNewsDetail ? '▾' : '▸'}</span>
                </button>
                {showNewsDetail && result.newsReason && (
                  <p className="text-xs text-slate-400 leading-relaxed mt-2 pt-2 border-t border-slate-700/50">
                    {result.newsReason} <span className="text-slate-500">(news lean, not a promise)</span>
                  </p>
                )}
              </div>
            )}
            {!result.newsHasEvent && (
              <div className={cn(
                'rounded-2xl border px-5 py-3.5 text-sm',
                result.newsStatus !== 'NO_HIGH_IMPACT'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-slate-700/50 bg-slate-800/60 text-slate-300'
              )}>
                {result.newsStatus === 'NO_HIGH_IMPACT'
                  ? 'No high-impact news scheduled today for this pair.'
                  : 'High-impact news calendar is unavailable; today’s news status could not be confirmed.'}
              </div>
            )}

            {/* Dual-timeframe alignment strip */}
            {result.tfStatus && result.tfStatus !== 'SINGLE' && (
              result.trade.toUpperCase() === 'WAIT'
                ? result.tfNote && <p className="text-xs text-slate-400 mt-1">{result.tfNote}</p>
                : (result.trade.toUpperCase() === 'BUY' || result.trade.toUpperCase() === 'SELL') && (
                  <div className={cn(
                    "rounded-2xl px-5 py-3.5 backdrop-blur-sm border",
                    result.tfStatus === 'ALIGNED' ? "bg-emerald-500/10 border-emerald-500/40" : "bg-amber-500/10 border-amber-500/40"
                  )}>
                    <p className="text-sm font-bold">
                      {result.tfStatus === 'ALIGNED'
                        ? <span className="text-emerald-300">🔄 Timeframes aligned ✅ — stronger signal</span>
                        : result.tfStatus === 'CONFLICT' && <span className="text-amber-300">🔄 Timeframes disagree ⚠️ — WAIT recommended</span>}
                    </p>
                    {result.tfNote && <p className="text-xs text-slate-400 mt-1">{result.tfNote}</p>}
                  </div>
                )
            )}

            {/* Reasoning & Warnings */}
            <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-6 space-y-5 backdrop-blur-sm">
              <h2 className="text-lg font-bold text-white">Analysis Reasoning</h2>
              <p className="text-sm text-slate-300 leading-relaxed">{result.reasoning}</p>
              {result.warnings && result.warnings !== 'None' && result.warnings !== '' && (
                <div className="flex items-start gap-4 bg-blue-500/10 border border-blue-500/30 rounded-xl p-4 mt-4">
                  <AlertTriangle className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-blue-300">⚠️ Important Warnings</p>
                    <p className="text-sm text-blue-200/80 mt-1">{result.warnings}</p>
                  </div>
                </div>
              )}
            </div>

            {(result.trade.toUpperCase() === 'BUY' || result.trade.toUpperCase() === 'SELL') && (
              <div className="bg-gradient-to-br from-cyan-500/10 to-blue-500/10 border border-cyan-500/30 rounded-2xl p-6 space-y-5 backdrop-blur-sm">
                <div className="flex items-center gap-3">
                  <Zap className="w-5 h-5 text-cyan-400" />
                  <h2 className="text-lg font-bold text-white">Example: risking 1% of $1,000 = $10</h2>
                </div>
                <div className="bg-slate-800/60 border border-cyan-500/20 rounded-xl p-6 text-center">
                  <p className="text-xs text-slate-500 font-medium">Example risk amount (1% of $1,000)</p>
                  <p className="text-3xl font-black text-cyan-400 mt-2">$10.00</p>
                  <p className="text-xs text-slate-500 mt-2">Illustrative only; actual position size depends on stop distance.</p>
                </div>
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
                      Expect fast moves. Keep your risk small and always use a stop loss.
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
                </div>
              </div>

              {/* Simple Footer Disclaimer */}
              <div className="bg-slate-800/40 border border-slate-700/30 rounded-xl p-4 text-center">
                <p className="text-[11px] text-slate-500 font-mono uppercase tracking-wider">
                  ⚠️ Chart Analysis Tool • Educational Purpose • Not Financial Advice • Trade at Your Own Risk
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!result && !isAnalyzing && (
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-2xl p-12 text-center space-y-4 backdrop-blur-sm">
            <Scan className="w-16 h-16 text-slate-600 mx-auto opacity-50" />
            <p className="text-slate-400 text-sm font-medium">Upload a chart for AI chart analysis from your screenshots</p>
            <p className="text-slate-600 text-xs">Supported: TradingView • MT4 • MT5 • CTrader • Any broker platform</p>
          </div>
        )}
      </div>
    </div>
  );
}
