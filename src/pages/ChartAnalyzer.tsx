import React, { useState, useRef, useEffect } from 'react';
import { Upload, Scan, AlertTriangle, RotateCcw, Zap, Shield, Sparkles } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type VisiblePrice = {
  value: number;
  source: 'CANDLE_CLOSE' | 'PRICE_MARKER' | 'OTHER_VISIBLE';
};

type ScreenshotSummary = {
  image: 1 | 2;
  instrument: string | null;
  timeframe: string | null;
  visiblePrices: VisiblePrice[];
};

interface AnalysisResult {
  decision: 'NO TRADE';
  screenshots: [ScreenshotSummary, ScreenshotSummary];
  reason: string;
}

function isAnalysisResult(value: unknown): value is AnalysisResult {
  if (!value || typeof value !== 'object') return false;
  const analysis = value as Partial<AnalysisResult>;
  if (analysis.decision !== 'NO TRADE' || typeof analysis.reason !== 'string' || !analysis.reason.trim()) return false;
  if (!Array.isArray(analysis.screenshots) || analysis.screenshots.length !== 2) return false;
  return analysis.screenshots.every((screenshot, index) => {
    if (!screenshot || typeof screenshot !== 'object' || screenshot.image !== index + 1) return false;
    if (screenshot.instrument !== null && typeof screenshot.instrument !== 'string') return false;
    if (screenshot.timeframe !== null && typeof screenshot.timeframe !== 'string') return false;
    if (!Array.isArray(screenshot.visiblePrices)) return false;
    return screenshot.visiblePrices.every(price =>
      Boolean(price) && typeof price === 'object' &&
      Number.isFinite(price.value) && price.value > 0 &&
      ['CANDLE_CLOSE', 'PRICE_MARKER', 'OTHER_VISIBLE'].includes(price.source)
    );
  });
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
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string>('');
  const [usage, setUsage] = useState(0);
  const [isPro, setIsPro] = useState(false);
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
    setIsAnalyzing(true); setAnalysisStep(0); setResult(null); setError('');
    try {
      const requestBody = JSON.stringify({ imageBase64: selectedImage, imageBase64_2: selectedImage2 });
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
      if (!response.ok || !data?.success || !isAnalysisResult(data.analysis)) {
        setError(data?.error || 'Chart analysis returned an incomplete result. Nothing was saved or charged. Please try again later.');
        return;
      }
      setResult(data.analysis);
      setTimeout(() => { resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
    } catch {
      setError('Chart analysis is temporarily unavailable. No analysis was saved or charged. Check your connection and try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReset = () => { setSelectedImage(null); setSelectedFileName(''); setSelectedImage2(null); setSelectedFileName2(''); setResult(null); setError(''); setAnalysisStep(0); if (fileInputRef.current) fileInputRef.current.value = ''; if (fileInput2Ref.current) fileInput2Ref.current.value = ''; };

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
              <p className="text-sm text-slate-400 mt-0.5">Both screenshots are checked together. This version returns NO TRADE only.</p>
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
      <div className="relative max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6 sm:space-y-8">
        <div role="status" className="rounded-2xl border border-amber-400/50 bg-amber-500/15 p-5 text-amber-100 shadow-lg">
          <p className="text-sm font-black uppercase tracking-widest">NO TRADE only</p>
          <p className="mt-2 text-sm leading-relaxed">Upload exactly two chart screenshots. Gemini extracts visible evidence in one request; the server currently returns NO TRADE and creates no trade levels. Service errors do not use an analysis allowance.</p>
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
              <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 1 — Main screenshot</p>
              <p className="text-sm text-slate-400 font-medium">{selectedFileName}</p>
              <p className="text-xs text-slate-600">Click or drop to replace</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="w-20 h-20 mx-auto bg-gradient-to-br from-cyan-500/20 to-blue-500/20 border border-cyan-400/40 rounded-2xl flex items-center justify-center">
                <Upload className="w-10 h-10 text-cyan-400" />
              </div>
              <div>
                <p className="text-lg font-bold text-white">Chart 1 — Main screenshot</p>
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
                <p className="text-xs font-bold text-cyan-300 uppercase tracking-wider">Chart 2 — Additional screenshot</p>
                <p className="text-sm text-slate-400 font-medium mt-0.5">{selectedFileName2}</p>
                <p className="text-[11px] text-slate-500 mt-1">Click to replace</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">
              <span className="font-bold text-slate-200">+ Chart 2 (required):</span> upload another screenshot of the same instrument with its timeframe visible.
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
            <section className="rounded-2xl border border-blue-400/40 bg-gradient-to-r from-blue-500/20 to-slate-800/70 p-6 sm:p-8 shadow-lg">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-200">Analysis result</p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-black text-white">NO TRADE</h2>
              <p className="mt-3 max-w-3xl text-sm sm:text-base leading-relaxed text-slate-200">{result.reason}</p>
            </section>

            <section className="rounded-2xl border border-slate-700/60 bg-slate-800/60 p-5 sm:p-6 backdrop-blur-sm">
              <h2 className="text-lg font-bold text-white">Screenshot details</h2>
              <p className="mt-1 text-sm text-slate-400">Labels and prices recognized in each image are listed; missing or unclear details are omitted.</p>
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                {result.screenshots.map((screenshot) => (
                  <article key={screenshot.image} className="rounded-xl border border-slate-700/60 bg-slate-900/50 p-4 sm:p-5 space-y-4">
                    <h3 className="text-base font-bold text-cyan-300">Screenshot {screenshot.image}</h3>
                    {screenshot.instrument && (
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Instrument shown</p>
                        <p className="mt-1 break-words text-sm font-semibold text-slate-100">{screenshot.instrument}</p>
                      </div>
                    )}
                    {screenshot.timeframe && (
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Timeframe shown</p>
                        <p className="mt-1 text-sm font-semibold text-slate-100">{screenshot.timeframe}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Readable prices</p>
                      {screenshot.visiblePrices.length > 0 ? (
                        <ul className="mt-2 space-y-1 text-sm text-slate-200">
                          {screenshot.visiblePrices.map((price, index) => (
                            <li key={`${price.value}-${index}`} className="break-words">
                              {price.value} <span className="text-slate-400">— {price.source === 'CANDLE_CLOSE' ? 'candle close' : price.source === 'PRICE_MARKER' ? 'price marker' : 'visible chart price'}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm text-slate-400">No readable price was verified.</p>
                      )}
                    </div>
                    {!screenshot.instrument && !screenshot.timeframe && screenshot.visiblePrices.length === 0 && (
                      <p className="text-sm text-amber-200">This screenshot did not provide enough readable details to verify.</p>
                    )}
                  </article>
                ))}
              </div>
            </section>

            <p className="px-1 text-xs leading-relaxed text-slate-500">This result is informational, not a trading instruction.</p>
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
