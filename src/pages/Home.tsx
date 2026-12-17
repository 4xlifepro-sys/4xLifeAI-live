import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, ShieldCheck, Upload } from 'lucide-react';

const faqs = [
  {
    question: 'Does the analyzer use live prices or news?',
    answer: 'No. Strategy v0.1 reads only the two screenshots you provide. It does not check live prices, news, spreads, or volume.',
  },
  {
    question: 'What screenshots should I upload?',
    answer: 'Use a 1H chart for directional context and a 15M chart for entry structure. They must show the same instrument and a closely aligned chart time.',
  },
  {
    question: 'Can it return no signal?',
    answer: 'Yes. NO_TRADE is a valid result whenever the screenshots are unclear, stale, mismatched, volatile, or fail a risk check.',
  },
  {
    question: 'Does it place trades?',
    answer: 'No. Results are educational beta ideas for manual review, not broker orders or instructions. You remain responsible for every trading decision.',
  },
];

const steps = [
  { icon: Upload, title: 'Upload two charts', description: 'Add aligned 1H and 15M screenshots for the same instrument.' },
  { icon: ShieldCheck, title: 'Review the evidence', description: 'Visible structure, levels, stop distance, and target risk/reward are checked.' },
  { icon: AlertTriangle, title: 'Use your judgment', description: 'Review the invalidation and management plan, or accept NO_TRADE.' },
];

export default function Home() {
  const [activeFaq, setActiveFaq] = useState<number | null>(null);

  return (
    <div className="relative flex-1 overflow-hidden bg-[#0A0D12] text-white">
      <div className="pointer-events-none absolute left-1/4 top-0 h-[30rem] w-[30rem] -translate-y-1/2 rounded-full bg-blue-500/10 blur-[130px]" />
      <main className="relative z-10">
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-20 text-center sm:px-6 sm:pt-28">
          <span className="inline-flex items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 px-4 py-2 text-xs font-bold uppercase tracking-widest text-cyan-200">
            Screenshot analysis · Beta
          </span>
          <h1 className="mx-auto mt-7 max-w-4xl text-4xl font-black leading-tight tracking-tight sm:text-6xl">
            Two charts. One <span className="bg-gradient-to-r from-cyan-300 to-blue-400 bg-clip-text text-transparent">evidence-led</span> plan.
          </h1>
          <p className="mx-auto mt-6 max-w-3xl text-base leading-7 text-slate-300 sm:text-lg">
            AI chart analysis and trade ideas from your screenshots. Upload aligned 1H and 15M charts for the same instrument and moment to review visible structure, risk, and invalidation — including NO_TRADE when the evidence is not good enough.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/chart-analyzer" className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-400 px-6 py-3.5 text-sm font-extrabold text-slate-950 transition hover:bg-cyan-300">
              Open Chart Analyzer <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/plans" className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-900/70 px-6 py-3.5 text-sm font-bold text-slate-200 transition hover:border-cyan-300/50 hover:text-white">
              View plans
            </Link>
          </div>
          <p className="mx-auto mt-5 max-w-2xl text-xs leading-5 text-slate-500">
            Screenshot evidence only. No live price, news, spread, or volume check. No automated execution or promised results.
          </p>
        </section>

        <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:px-6 md:grid-cols-3" aria-label="How analysis works">
          {steps.map(({ icon: Icon, title, description }, index) => (
            <article key={title} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-200">
                <Icon className="h-5 w-5" />
              </div>
              <p className="mt-5 text-xs font-bold uppercase tracking-widest text-slate-500">Step {index + 1}</p>
              <h2 className="mt-2 text-lg font-bold">{title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">{description}</p>
            </article>
          ))}
        </section>

        <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:px-6 md:grid-cols-2">
          <article className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 sm:p-8">
            <div className="flex items-center gap-3 text-emerald-200"><CheckCircle2 className="h-5 w-5" /><h2 className="font-bold">Safety checks stay on</h2></div>
            <p className="mt-4 text-sm leading-6 text-slate-400">The analyzer checks symbol and timeframe agreement, screenshot age, volatility spikes, visible stop placement, target ordering, and a minimum 1.5R TP1. Failed checks stay NO_TRADE.</p>
          </article>
          <article className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 sm:p-8">
            <div className="flex items-center gap-3 text-amber-200"><Clock3 className="h-5 w-5" /><h2 className="font-bold">Ideas can become stale</h2></div>
            <p className="mt-4 text-sm leading-6 text-slate-400">A limit idea expires after eight closed 15M candles and should be cancelled if its setup level breaks first. Re-check the chart before acting.</p>
          </article>
        </section>

        <section className="mx-auto max-w-4xl px-4 pb-20 sm:px-6">
          <div className="mb-6 text-center">
            <p className="text-xs font-bold uppercase tracking-widest text-cyan-200">Frequently asked questions</p>
            <h2 className="mt-2 text-2xl font-black sm:text-3xl">Know what the tool does — and does not do.</h2>
          </div>
          <div className="space-y-3">
            {faqs.map((faq, index) => (
              <article key={faq.question} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
                <button type="button" aria-expanded={activeFaq === index} onClick={() => setActiveFaq(activeFaq === index ? null : index)} className="flex w-full items-center justify-between gap-4 p-4 text-left text-sm font-bold text-slate-100 sm:p-5">
                  {faq.question}<span className="text-cyan-200">{activeFaq === index ? '−' : '+'}</span>
                </button>
                {activeFaq === index && <p className="border-t border-slate-800 px-4 py-4 text-sm leading-6 text-slate-400 sm:px-5">{faq.answer}</p>}
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
