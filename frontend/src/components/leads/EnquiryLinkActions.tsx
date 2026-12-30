import { useEffect, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { publicEnquiryApi } from '../../services/api/client';

export function EnquiryLinkActions({ canEnable }: { canEnable: boolean }) {
  const [identifier, setIdentifier] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [showLink, setShowLink] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void publicEnquiryApi.getWorkspaceLink(controller.signal).then(({ identifier: link }) => {
      if (!controller.signal.aborted) setIdentifier(link);
    }).catch(() => {
      if (!controller.signal.aborted) setError('The enquiry link could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  const enable = async () => {
    setLoading(true);
    setError('');
    try {
      const link = await publicEnquiryApi.enableWorkspaceLink();
      setIdentifier(link.identifier);
    } catch {
      setError('The public enquiry form could not be enabled. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const url = identifier ? new URL(`/enquire/${encodeURIComponent(identifier)}`, window.location.origin).href : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setShowLink(true);
    }
  };

  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {url ? <>
        <a className="button-secondary" href={url} target="_blank" rel="noopener noreferrer" aria-label="Open Public Enquiry Form">
          <ExternalLink size={16} aria-hidden /> Open enquiry form
        </a>
        <button type="button" className="button-secondary" aria-label="Copy Enquiry Link" onClick={() => void copy()}>
          <Copy size={16} aria-hidden /> Copy link
        </button>
      </> : canEnable ? <button type="button" className="button-secondary" disabled={loading} onClick={() => void enable()}>
        {loading ? 'Loading enquiry link…' : 'Enable Public Enquiry Form'}
      </button> : !loading && !error ? <span className="text-sm text-slate-500">Ask a manager to enable the public enquiry form.</span> : null}
    </div>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {copied && <p role="status" className="text-sm text-teal-700">Enquiry link copied.</p>}
    {showLink && <input aria-label="Public enquiry URL" className="field" value={url} readOnly onFocus={(event) => event.currentTarget.select()} />}
  </div>;
}
