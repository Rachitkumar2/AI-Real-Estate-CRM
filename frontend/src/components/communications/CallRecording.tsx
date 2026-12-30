import { useEffect, useRef, useState } from 'react';
import { ApiError, crmApi } from '../../services/api/client';

export function CallRecording({ callId }: { callId: string }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const load = async () => {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const recording = await crmApi.getCallRecording(callId, controller.signal);
      if (controller.signal.aborted) URL.revokeObjectURL(recording);
      else setUrl(recording);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof ApiError ? cause.message : 'Unable to load call recording.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  return <div className="space-y-2">
    {url ? <audio controls src={url} className="w-full" aria-label="Call recording" onError={() => setError('Unable to play this recording.')} /> :
      <button type="button" className="text-sm font-medium text-teal-800 underline" disabled={loading} onClick={() => void load()}>{loading ? 'Loading recording…' : 'Load recording'}</button>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
