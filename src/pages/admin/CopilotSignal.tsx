import { AlertTriangle, ShieldCheck } from 'lucide-react';

const COPILOT_SIGNAL_TEMPORARILY_UNAVAILABLE = true;

export default function CopilotSignal() {
  return (
    <div className="space-y-6 text-white">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div>
            <h2 className="font-bold">Copilot Signal — Temporarily Unavailable</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">Text parsing, independent trade decisions, editing of generated levels, and publication are disabled. Copilot cannot create or publish a signal.</p>
          </div>
        </div>
      </div>
      <div className="rounded-2xl border border-[#202735] bg-[#11141A] p-5">
        <div className="flex items-center gap-2 font-bold"><ShieldCheck className="h-4 w-4 text-emerald-300" />Existing signal management is preserved</div>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">Use the Admin Signal Management and History sections to review existing records, update their status, and manage existing-signal tracking. Those tools do not create new trading decisions.</p>
      </div>
      {!COPILOT_SIGNAL_TEMPORARILY_UNAVAILABLE && <span className="sr-only">Copilot generation available</span>}
    </div>
  );
}
