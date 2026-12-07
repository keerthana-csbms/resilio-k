import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../shared/AuthContext';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Crosshair,
  Image as ImageIcon,
  MapPin,
  RotateCcw,
  X,
} from 'lucide-react';

const CATEGORIES = [
  'Flooding / Waterlogging',
  'Road or bridge damage',
  'Landslide',
  'Fallen tree / obstruction',
  'Building or infrastructure damage',
  'Other emergency',
];

function formatCoordinate(value) {
  return Number.isFinite(value) ? value.toFixed(6) : 'Unavailable';
}


// ---------------------------------------------------------------------------
// Burns a visible location/time banner into the photo itself, so the picture
// stays self-explanatory when it is downloaded, printed or shared.
// Also scales big phone photos down (max 2000 px) to keep uploads small.
// Falls back to the original file if the browser cannot decode the image.
// ---------------------------------------------------------------------------
async function loadImageSource(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      /* fall through to <img> decoding */
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    img.src = url;
  });
}

async function stampPhoto(file, loc) {
  try {
    const source = await loadImageSource(file);
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    if (!srcW || !srcH) return file;

    const scale = Math.min(1, 2000 / Math.max(srcW, srcH));
    const width = Math.round(srcW * scale);
    const height = Math.round(srcH * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, width, height);

    const when = new Date().toLocaleString(undefined, {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const lines = [
      `${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}  (+/- ${Math.round(loc.accuracy)} m)`,
      `RESILIO report  |  ${when}`,
    ];

    const pad = Math.max(10, Math.round(width * 0.02));
    let fontSize = Math.max(14, Math.round(width * 0.028));
    ctx.font = `bold ${fontSize}px Arial, Helvetica, sans-serif`;
    // shrink the text until the longest line fits inside the photo
    while (fontSize > 10 && Math.max(...lines.map((l) => ctx.measureText(l).width)) > width - pad * 2) {
      fontSize -= 1;
      ctx.font = `bold ${fontSize}px Arial, Helvetica, sans-serif`;
    }

    const lineHeight = Math.round(fontSize * 1.35);
    const barHeight = pad * 2 + lineHeight * lines.length - Math.round(fontSize * 0.35);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.fillRect(0, height - barHeight, width, barHeight);

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => {
      ctx.fillText(line, pad, height - barHeight + pad + i * lineHeight);
    });

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob) return file;
    return new File([blob], `resilio-report-${Date.now()}.jpg`, { type: 'image/jpeg' });
  } catch (e) {
    return file;
  }
}

export default function IncidentReportCapture({ onClose }) {
  const { token, isCitizen, isPublicPortal } = useAuth();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);
  const photoUrlRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [photo, setPhoto] = useState(null);
  const [location, setLocation] = useState(null);
  const [locationStatus, setLocationStatus] = useState('idle');
  const [locationError, setLocationError] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [reviewReady, setReviewReady] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedReport, setSubmittedReport] = useState(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  const clearPhoto = useCallback(() => {
    if (photoUrlRef.current) {
      URL.revokeObjectURL(photoUrlRef.current);
      photoUrlRef.current = null;
    }
    setPhoto(null);
    setReviewReady(false);
  }, []);

  useEffect(() => {
    if (cameraActive && streamRef.current && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch((error) => {
        console.warn('Camera preview could not start automatically:', error);
      });
    }
  }, [cameraActive]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    };
  }, []);

  const startCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera is unavailable in this browser or connection. Use the upload-photo option below instead.');
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch (error) {
      console.error('Camera access failed:', error);
      setCameraError(
        error?.name === 'NotAllowedError'
          ? 'Camera permission was blocked. Allow camera access in your browser settings, or choose an existing photo.'
          : 'Could not open the camera. Check that your device has a camera available, or choose an existing photo.'
      );
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) {
      setCameraError('The camera is not ready yet. Wait a moment and try again.');
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setCameraError('Could not capture this photo. Please try again.');
        return;
      }
      clearPhoto();
      const file = new File([blob], `resilio-report-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const url = URL.createObjectURL(file);
      photoUrlRef.current = url;
      setPhoto({ file, url, name: file.name });
      stopCamera();
    }, 'image/jpeg', 0.88);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCameraError('Please choose an image file.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setCameraError('That image is larger than 30 MB. Please choose a smaller image.');
      return;
    }
    clearPhoto();
    stopCamera();
    const url = URL.createObjectURL(file);
    photoUrlRef.current = url;
    setPhoto({ file, url, name: file.name });
    setCameraError('');
  };

  const getLocation = () => {
    setLocationError('');
    if (!navigator.geolocation) {
      setLocationStatus('error');
      setLocationError('Location services are not supported by this browser.');
      return;
    }
    setLocationStatus('loading');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          capturedAt: new Date(position.timestamp).toISOString(),
        });
        setLocationStatus('success');
      },
      (error) => {
        setLocationStatus('error');
        if (error.code === 1) {
          setLocationError('Location permission was denied. Allow location access in your browser settings and try again.');
        } else if (error.code === 2) {
          setLocationError('Your device could not determine its location. Try moving near a window or outdoors.');
        } else {
          setLocationError('Getting your location timed out. Please try again.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleReview = (event) => {
    event.preventDefault();
    if (!photo || !location) return;
    stopCamera();
    setReviewReady(true);
  };

  const submitReport = async () => {
    if (!photo || !location) return;
    if (!token || !isCitizen || isPublicPortal) {
      setSubmitError('You must sign in through Citizen Access before submitting an incident report. The public portal is read-only.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError('');
    try {
      const stampedPhoto = await stampPhoto(photo.file, location);
      const formData = new FormData();
      formData.append('category', category);
      formData.append('description', description.trim());
      formData.append('latitude', String(location.latitude));
      formData.append('longitude', String(location.longitude));
      formData.append('accuracy_m', String(Math.max(location.accuracy, 0.1)));
      formData.append('photo', stampedPhoto, stampedPhoto.name || 'incident-photo.jpg');

      const response = await fetch('/api/v1/reports', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = typeof payload.detail === 'string' ? payload.detail : `Upload failed (HTTP ${response.status}).`;
        throw new Error(detail);
      }
      setSubmittedReport(payload);
    } catch (error) {
      setSubmitError(error.message || 'Could not submit the report. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="incident-report-title">
      <div className="w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-2xl overflow-y-auto bg-white sm:rounded-2xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 bg-white border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h2 id="incident-report-title" className="font-black text-slate-900">Report an Incident</h2>
              <p className="text-xs text-slate-500">Capture a photo and attach its location</p>
            </div>
          </div>
          <button type="button" onClick={() => { stopCamera(); onClose(); }} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Close incident report">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {reviewReady ? (
            <div className="space-y-4">
              {submittedReport ? (
                <>
                  <div className="flex items-center gap-2 text-emerald-800">
                    <CheckCircle2 className="w-6 h-6" />
                    <h3 className="text-lg font-black">Incident report submitted</h3>
                  </div>
                  <p className="text-sm text-emerald-800">{submittedReport.message || 'Your report was saved and is awaiting verification.'}</p>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm space-y-1">
                    <p><strong>Report ID:</strong> {submittedReport.id}</p>
                    <p><strong>Status:</strong> {submittedReport.status}</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-emerald-800">
                    <CheckCircle2 className="w-6 h-6" />
                    <h3 className="text-lg font-black">Review your incident report</h3>
                  </div>
                  <p className="text-sm text-slate-600">Check the photograph, location and description before submitting. The report will be stored for administrator verification.</p>
                </>
              )}
              <img src={photo.url} alt="Captured incident" className="w-full max-h-72 object-contain rounded-xl bg-slate-100" />
              <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-sm">
                <p><strong>Category:</strong> {category}</p>
                <p><strong>Description:</strong> {description.trim() || 'No description provided'}</p>
                <p><strong>Latitude:</strong> {formatCoordinate(location.latitude)}</p>
                <p><strong>Longitude:</strong> {formatCoordinate(location.longitude)}</p>
                <p><strong>GPS accuracy:</strong> ±{Math.round(location.accuracy)} m</p>
                <p><strong>Location captured:</strong> {new Date(location.capturedAt).toLocaleString()}</p>
              </div>
              {submitError && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">{submitError}</p>}
              <div className="flex flex-col sm:flex-row gap-2">
                {!submittedReport && <button type="button" disabled={isSubmitting} onClick={() => { setReviewReady(false); setSubmitError(''); }} className="flex-1 px-4 py-3 rounded-xl border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 disabled:opacity-60">Edit report</button>}
                {!submittedReport && <button type="button" disabled={isSubmitting} onClick={submitReport} className="flex-1 px-4 py-3 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700 disabled:opacity-60">{isSubmitting ? 'Submitting...' : 'Submit incident report'}</button>}
                <button type="button" disabled={isSubmitting} onClick={() => { stopCamera(); onClose(); }} className="flex-1 px-4 py-3 rounded-xl bg-slate-800 text-white font-bold hover:bg-slate-900 disabled:opacity-60">{submittedReport ? 'Close' : 'Cancel'}</button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleReview} className="space-y-5">
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">1. Photograph the incident</h3>
                  {photo && <span className="text-xs font-bold text-emerald-700">Photo added</span>}
                </div>
                {photo ? (
                  <div className="space-y-3">
                    <img src={photo.url} alt="Selected incident" className="w-full max-h-72 object-contain rounded-xl bg-slate-100" />
                    <div className="flex flex-col sm:flex-row gap-2">
                      <button type="button" onClick={() => { clearPhoto(); startCamera(); }} className="flex-1 inline-flex justify-center items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"><RotateCcw className="w-4 h-4" /> Retake photo</button>
                      <button type="button" onClick={() => fileInputRef.current?.click()} className="flex-1 inline-flex justify-center items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"><ImageIcon className="w-4 h-4" /> Choose another</button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                    {cameraActive ? (
                      <div className="space-y-3">
                        <video ref={videoRef} autoPlay playsInline muted className="w-full max-h-80 rounded-lg bg-black object-contain" />
                        <button type="button" onClick={capturePhoto} className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 text-white font-black hover:bg-blue-700"><Camera className="w-5 h-5" /> Capture photo</button>
                      </div>
                    ) : (
                      <div className="py-5 text-center space-y-3">
                        <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center"><Camera className="w-7 h-7" /></div>
                        <p className="text-sm text-slate-600">Use your device camera or select an existing photograph.</p>
                        <div className="flex flex-col sm:flex-row justify-center gap-2">
                          <button type="button" onClick={startCamera} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700"><Camera className="w-4 h-4" /> Open camera</button>
                          <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-100"><ImageIcon className="w-4 h-4" /> Choose photo</button>
                        </div>
                      </div>
                    )}
                    {cameraError && <p className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3"><AlertCircle className="w-4 h-4 shrink-0" />{cameraError}</p>}
                  </div>
                )}
                <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={handleFileChange} className="hidden" />
                <canvas ref={canvasRef} className="hidden" />
                <p className="text-[11px] text-slate-500">Use a clear photo of the affected area. Maximum selected image size: 12 MB.</p>
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">2. Attach GPS location</h3>
                  {locationStatus === 'success' && <span className="text-xs font-bold text-emerald-700">Location captured</span>}
                </div>
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  {location ? (
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div><p className="text-slate-500">Latitude</p><p className="font-mono font-bold text-slate-900">{formatCoordinate(location.latitude)}</p></div>
                      <div><p className="text-slate-500">Longitude</p><p className="font-mono font-bold text-slate-900">{formatCoordinate(location.longitude)}</p></div>
                      <div><p className="text-slate-500">Accuracy</p><p className="font-bold text-slate-900">±{Math.round(location.accuracy)} metres</p></div>
                      <div><p className="text-slate-500">Captured</p><p className="font-bold text-slate-900">{new Date(location.capturedAt).toLocaleTimeString()}</p></div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600">Your location is only requested when you tap the button.</p>
                  )}
                  <button type="button" onClick={getLocation} disabled={locationStatus === 'loading'} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-sm font-bold hover:bg-blue-100 disabled:opacity-60"><Crosshair className={`w-4 h-4 ${locationStatus === 'loading' ? 'animate-spin' : ''}`} />{locationStatus === 'loading' ? 'Getting GPS location...' : location ? 'Refresh GPS location' : 'Get my GPS location'}</button>
                  {locationError && <p className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3"><AlertCircle className="w-4 h-4 shrink-0" />{locationError}</p>}
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-black text-slate-900">3. Describe the incident</h3>
                <div className="space-y-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-700">Incident category</span>
                    <select value={category} onChange={(event) => setCategory(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                      {CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-700">Additional details (optional)</span>
                    <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={500} placeholder="Describe what you observed and any immediate risks..." className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm text-slate-900 resize-y focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    <span className="block text-right text-[11px] text-slate-400">{description.length}/500</span>
                  </label>
                </div>
              </section>

              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                <div className="flex gap-2"><MapPin className="w-4 h-4 shrink-0" /><p><strong>Privacy:</strong> Your GPS location is attached only after you request it. Do not photograph people in distress unless necessary for reporting.</p></div>
              </div>

              <button type="submit" disabled={!photo || !location} className="w-full px-4 py-3.5 rounded-xl bg-blue-600 text-white text-sm font-black shadow-lg shadow-blue-600/20 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none">Review incident report</button>
              <p className="text-center text-[11px] text-slate-500">Submitting uploads the photograph with its GPS coordinates and time stamped on the image.</p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
