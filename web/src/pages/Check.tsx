import { Link, Navigate, useLocation } from 'react-router-dom';
import { ScanForm, ScanResultView } from '../components/Scan';
import { useDocumentTitle } from '../lib/hooks';
import type { ScanResult } from '../lib/types';
import { ArrowLeftIcon, InfoIcon } from '../components/Icons';

export function CheckPage() {
  useDocumentTitle('URL Checker');
  return (
    <div className="page-narrow">
      <h1 className="page-title">URL Checker</h1>
      <p className="page-sub">Paste a link you received by email, SMS or chat. We'll explain any warning signs we find.</p>
      <div className="card" style={{ marginTop: 24 }}>
        <ScanForm autoFocus />
      </div>
      <div className="alert info" style={{ marginTop: 24 }}>
        <InfoIcon color="#1F5FD6" />
        <div>
          Tip: Look at the part of the address right before the first single <span className="mono">/</span>. That is the real website. Everything to its left can be made
          up by anyone.
        </div>
      </div>
    </div>
  );
}

/** Design screen 2. The result comes from navigation state (POST /scans response). */
export function ResultPage() {
  useDocumentTitle('Scan result');
  const loc = useLocation();
  const scan = (loc.state as { scan?: ScanResult } | null)?.scan;
  if (!scan) return <Navigate to="/check" replace />;
  return (
    <div className="page-narrow">
      <div className="row between" style={{ marginBottom: 24 }}>
        <h1 className="page-title">Scan result</h1>
        <Link to="/check" className="btn ghost">
          <ArrowLeftIcon size={18} />
          Back to checker
        </Link>
      </div>
      <div className="card">
        <ScanResultView scan={scan} />
      </div>
    </div>
  );
}
