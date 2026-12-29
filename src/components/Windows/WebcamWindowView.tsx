import { Camera, Download, Eye, FlipHorizontal2, Pause, Play, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebcamPayload } from '../../types/assistant';

interface WebcamWindowViewProps {
  payload: WebcamPayload;
  onAnalyseFrame?: (imageBase64: string, prompt: string) => void;
}

export function WebcamWindowView({
  payload,
  onAnalyseFrame,
}: WebcamWindowViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [mirrored, setMirrored] = useState(payload.mirrored ?? true);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Initialising optical feed…');
  const [visionPrompt, setVisionPrompt] = useState(
    payload.autoAnalysePrompt || ''
  );

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const connectCamera = useCallback(
    async (deviceId?: string) => {
      stopStream();

      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera API is unavailable in this environment.');
        return;
      }

      try {
        const constraints: MediaStreamConstraints = {
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setError(null);
        setPaused(false);
        setStatus('LIVE // OPTICAL FEED ACTIVE');

        if (navigator.mediaDevices.enumerateDevices) {
          const list = await navigator.mediaDevices.enumerateDevices();
          const cams = list.filter((d) => d.kind === 'videoinput');
          setDevices(cams);
          if (!deviceId && cams[0]?.deviceId) {
            setSelectedDeviceId(cams[0].deviceId);
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access in Windows Privacy Settings.'
            : err instanceof Error && err.name === 'NotFoundError'
              ? 'No webcam detected on this PC.'
              : `Could not open webcam: ${err instanceof Error ? err.message : String(err)}`;
        setError(msg);
      }
    },
    [stopStream]
  );

  const startCamera = useCallback(
    async (deviceId?: string) => {
      setError(null);
      setStatus('Connecting to camera…');
      await connectCamera(deviceId);
    },
    [connectCamera]
  );

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) {
        void connectCamera();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      stopStream();
    };
  }, [connectCamera, stopStream]);

  const captureFrameDataUrl = (mime: 'image/jpeg' | 'image/png' = 'image/jpeg'): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    const maxW = 960;
    const scale = Math.min(1, maxW / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (mirrored) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(mime, 0.85);
  };

  const handleDownloadSnapshot = () => {
    const dataUrl = captureFrameDataUrl('image/png');
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `braga-webcam-${Date.now()}.png`;
    a.click();
  };

  const handleAnalyse = () => {
    if (!onAnalyseFrame) return;
    const dataUrl = captureFrameDataUrl('image/jpeg');
    if (!dataUrl) {
      setError('Camera frame not ready yet.');
      return;
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const prompt =
      visionPrompt.trim() ||
      'Look at this live webcam snapshot and briefly tell me what you see.';
    onAnalyseFrame(base64, prompt);
    setVisionPrompt('');
  };

  const togglePause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (paused) {
      void video.play().catch(() => {});
      setPaused(false);
    } else {
      video.pause();
      setPaused(true);
    }
  };

  return (
    <div className="webcam-shell">
      <div className="webcam-toolbar">
        <span className="webcam-status-pill">
          <Camera size={12} />
          {payload.label || status}
        </span>

        <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
          {devices.length > 1 && (
            <select
              className="field-select webcam-device-select"
              value={selectedDeviceId}
              aria-label="Select camera"
              onChange={(e) => {
                setSelectedDeviceId(e.target.value);
                void startCamera(e.target.value);
              }}
            >
              {devices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={`toolbar-btn ${mirrored ? 'active' : ''}`}
            onClick={() => setMirrored((m) => !m)}
            title="Mirror video horizontally"
          >
            <FlipHorizontal2 size={12} />
            Mirror
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={togglePause}
            title={paused ? 'Resume live video' : 'Freeze frame'}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            {paused ? 'Resume' : 'Freeze'}
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={handleDownloadSnapshot}
            title="Save PNG snapshot"
          >
            <Download size={12} />
            Snap
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => void startCamera(selectedDeviceId || undefined)}
            title="Reconnect camera"
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      <div className="webcam-viewport">
        {error ? (
          <div className="webcam-error-box" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="toolbar-btn"
              onClick={() => void startCamera(selectedDeviceId || undefined)}
            >
              Retry Camera
            </button>
          </div>
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="webcam-video"
            style={{ transform: mirrored ? 'scaleX(-1)' : 'none' }}
          />
        )}
      </div>

      {onAnalyseFrame && !error && (
        <div className="webcam-vision-row">
          <input
            type="text"
            className="note-add-input"
            placeholder="Ask Braga about what's on camera… (e.g. What am I holding?)"
            value={visionPrompt}
            onChange={(e) => setVisionPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAnalyse();
            }}
          />
          <button
            type="button"
            className="primary-btn"
            onClick={handleAnalyse}
            title="Send current webcam frame to Braga Vision"
          >
            <Eye size={13} />
            Ask Braga
          </button>
        </div>
      )}
    </div>
  );
}
