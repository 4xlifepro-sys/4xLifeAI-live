import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import ReplayApp from '../replay/App';
import { importLegacyReplay } from '../replay/lib/persistence';
import replayStyles from '../replay/style.css?inline';

function ReplayWorkspace({ userId }: { userId: string }) {
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const attachRoot = useCallback((node: HTMLDivElement | null) => {
    if (node) setRoot(node.shadowRoot ?? node.attachShadow({ mode: 'open' }));
  }, []);

  const importPreviousData = async () => {
    if (!window.confirm('Copy older Replay data from this browser and website? This replaces your current Replay workspace, while keeping a backup and the original data.')) return;
    setImporting(true);
    setMessage('');
    try {
      const imported = await importLegacyReplay(userId);
      setMessage(imported ? 'Older Replay data was copied. The original remains unchanged.' : 'No older Replay data was found on this browser and website.');
      if (imported) setVersion(current => current + 1);
    } catch {
      setMessage('Older Replay data is incomplete or could not be copied. Your original data was not removed.');
    } finally {
      setImporting(false);
    }
  };

  return <>
    <div className="px-4 py-2 text-sm text-slate-300">
      <button type="button" className="text-blue-400 hover:text-blue-300" onClick={importPreviousData} disabled={importing}>Import older Replay data</button>
      {message && <span role="status" className="ml-3">{message}</span>}
    </div>
    <div ref={attachRoot} />
    {root && createPortal(<>
      <style>{replayStyles.replace(':root {', ':host {').replace('body { margin: 0;', ':host { display: block; margin: 0;')}</style>
      {!importing && <ReplayApp key={`${userId}:${version}`} userId={userId} />}
    </>, root)}
  </>;
}

export default function Replay() {
  const { user } = useAuth();
  return user ? <ReplayWorkspace key={user.id} userId={user.id} /> : null;
}
