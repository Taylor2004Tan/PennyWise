import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Mic,
  Square,
  X,
  RotateCcw,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Volume2,
  VolumeX,
  Plus,
  Send,
  Loader2,
  ShieldCheck,
  Wand2,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  Category,
  Classification,
  ExtractedTransactionDraft,
  PaymentMethod,
  VoiceStatus,
} from '../types/finance';
import { PAYMENT_METHOD_LABELS } from '../types/finance';
import { formatINR, todayIST, toNumber } from '../utils/format';

type VoiceState =
  | 'idle'
  | 'requesting_permission'
  | 'listening'
  | 'processing_speech'
  | 'extracting'
  | 'review'
  | 'saved'
  | 'error';

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const getSpeechRecognitionCtor = (): (new () => SpeechRecognitionLike) | null => {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

const EXAMPLE_PROMPTS = [
  'I spent 250 on lunch via GPay, 80 on an auto, and 120 on groceries in cash.',
  'Yesterday I spent 800 on clothes using my credit card.',
  'Bought groceries worth five hundred and coffee for 150.',
  'Paid 999 rupees for my monthly subscription.',
];

function speakFeedback(text: string, enabled: boolean) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Gracefully ignore TTS errors on unsupported devices
  }
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `voice-${crypto.randomUUID()}`;
  }
  return `voice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function VoiceAssistantPage() {
  const navigate = useNavigate();
  const { bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [state, setState] = useState<VoiceState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // STT config
  const speechSupported = Boolean(getSpeechRecognitionCtor());
  const [sttMode, setSttMode] = useState<'browser' | 'audio'>(speechSupported ? 'browser' : 'audio');
  const [language, setLanguage] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [ttsEnabled, setTtsEnabled] = useState(false); // OFF by default for privacy

  // Live transcript & waveform
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [levels, setLevels] = useState<number[]>(() => Array(20).fill(0.15));

  // Pending AI extraction review batch
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => makeIdempotencyKey());
  const [drafts, setDrafts] = useState<ExtractedTransactionDraft[]>([]);
  const [summaryMessage, setSummaryMessage] = useState('');
  const [correctionInput, setCorrectionInput] = useState('');
  const [correcting, setCorrecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSummary, setSavedSummary] = useState('');

  // Media / Web Speech refs
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

  const stopAudioVisuals = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setLevels(Array(20).fill(0.15));
  }, []);

  useEffect(() => {
    api.getVoiceStatus().then(setVoiceStatus).catch(() => undefined);
    api.listCategories('expense').then(setCategories).catch(() => undefined);
    return () => {
      recognitionRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      stopAudioVisuals();
      window.speechSynthesis?.cancel();
    };
  }, [stopAudioVisuals]);

  const startWaveform = (stream: MediaStream) => {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteFrequencyData(data);
      const next = Array.from({ length: 20 }, (_, i) => {
        const val = data[i % data.length] || 0;
        return Math.max(0.12, Math.min(1, val / 190));
      });
      setLevels(next);
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();
  };

  const handleStartListening = async () => {
    cancelledRef.current = false;
    setErrorMessage(null);
    setInterimText('');
    setState('requesting_permission');

    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error');
      setErrorMessage(
        'Microphone access is unavailable in this browser context. Use HTTPS or localhost, or type your expenses manually below.',
      );
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setState('error');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMessage(
          'Microphone permission was denied. Please allow microphone access in your browser settings and tap Retry.',
        );
      } else if (name === 'NotFoundError') {
        setErrorMessage('No microphone was found on this device. You can still type your expenses below.');
      } else {
        setErrorMessage('Unable to access microphone. Check device permissions and try again.');
      }
      return;
    }

    mediaStreamRef.current = stream;
    startWaveform(stream);
    setState('listening');

    if (sttMode === 'browser' && speechSupported) {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        stopAudioVisuals();
        setSttMode('audio');
        setState('error');
        setErrorMessage('Browser speech recognition is unavailable. Switched to audio upload mode.');
        return;
      }

      const rec = new Ctor();
      rec.lang = language;
      rec.continuous = true;
      rec.interimResults = true;
      recognitionRef.current = rec;

      let committed = transcript ? `${transcript.trim()} ` : '';
      rec.onresult = (event) => {
        let finalChunk = '';
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const r = event.results[i];
          if (r.isFinal) finalChunk += `${r[0].transcript} `;
          else interim += r[0].transcript;
        }
        setTranscript((committed + finalChunk).trim());
        setInterimText(interim.trim());
      };

      rec.onerror = (event) => {
        if (cancelledRef.current) return;
        if (event.error === 'no-speech') return;
        stopAudioVisuals();
        setState('error');
        if (event.error === 'not-allowed') {
          setErrorMessage('Microphone permission denied by browser.');
        } else if (event.error === 'network') {
          setErrorMessage(
            'Browser speech recognition hit a network issue. Try switching to Audio Fallback mode or typing below.',
          );
        } else {
          setErrorMessage(`Speech recognition error (${event.error}). Try Audio Fallback mode or edit text directly.`);
        }
      };

      rec.onend = () => {
        setInterimText('');
        stopAudioVisuals();
        if (!cancelledRef.current) {
          setState((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      };

      try {
        rec.start();
      } catch {
        stopAudioVisuals();
        setState('error');
        setErrorMessage('Could not start speech recognition. Try again.');
      }
      return;
    }

    // Mode 2: MediaRecorder -> backend Gemini STT fallback
    audioChunksRef.current = [];
    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
    const recorder = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
    };

    recorder.onstop = async () => {
      stopAudioVisuals();
      if (cancelledRef.current) return;
      const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      audioChunksRef.current = [];
      if (blob.size === 0) {
        setState('error');
        setErrorMessage('Recorded audio was empty. Please speak clearly and try again.');
        return;
      }
      setState('processing_speech');
      try {
        const res = await api.transcribeAudio(blob, language);
        setTranscript((prev) => (prev ? `${prev.trim()} ${res.transcript}` : res.transcript));
        setState('idle');
        showToast('Speech transcribed! Review text and tap Extract Expenses.');
      } catch (err) {
        setState('error');
        setErrorMessage(err instanceof Error ? err.message : 'Transcription failed.');
      }
    };

    recorder.start();
  };

  const handleStopListening = () => {
    cancelledRef.current = false;
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
      return;
    }
    stopAudioVisuals();
    setInterimText('');
    setState('idle');
  };

  const handleCancelRecording = () => {
    cancelledRef.current = true;
    if (recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    }
    stopAudioVisuals();
    setInterimText('');
    setState('idle');
  };

  const handleExtract = async (textOverride?: string) => {
    const clean = (textOverride ?? transcript).trim();
    if (clean.length < 2) {
      showToast('Speak or type at least one expense first.', 'error');
      return;
    }
    setErrorMessage(null);
    setState('extracting');
    try {
      const res = await api.extractVoiceExpenses(clean, todayIST());
      setDrafts(res.transactions);
      setSummaryMessage(res.summary_message);
      setIdempotencyKey(makeIdempotencyKey());
      setState('review');
      speakFeedback(res.summary_message, ttsEnabled);
    } catch (err) {
      setState('error');
      setErrorMessage(err instanceof Error ? err.message : 'Failed to extract expenses.');
    }
  };

  const updateDraft = (tempId: string, patch: Partial<ExtractedTransactionDraft>) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.temp_id !== tempId) return d;
        const next = { ...d, ...patch };
        if ('amount' in patch && patch.amount && Number(patch.amount) > 0) {
          next.low_confidence_fields = next.low_confidence_fields.filter((f) => f !== 'amount');
          next.needs_clarification = next.low_confidence_fields.length > 0;
        }
        return next;
      }),
    );
  };

  const removeDraft = (tempId: string) => {
    setDrafts((prev) => prev.filter((d) => d.temp_id !== tempId));
  };

  const addEmptyDraft = () => {
    const fallbackCat = categories[0];
    if (!fallbackCat) return;
    setDrafts((prev) => [
      ...prev,
      {
        temp_id: makeIdempotencyKey(),
        description: '',
        amount: null,
        currency: 'INR',
        category_id: fallbackCat.id,
        category: fallbackCat.name,
        subcategory: null,
        classification: fallbackCat.default_classification || 'non_essential_need',
        transaction_date: todayIST(),
        payment_method: null,
        notes: null,
        confidence: '1.00',
        needs_clarification: true,
        clarification_reason: 'Added manually — enter amount & description',
        low_confidence_fields: ['amount', 'description'],
      },
    ]);
  };

  const handleApplyCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = correctionInput.trim();
    if (!instr || drafts.length === 0) return;
    setCorrecting(true);
    try {
      const res = await api.correctVoiceExpenses(instr, drafts, todayIST());
      setDrafts(res.transactions);
      setSummaryMessage(res.summary_message);
      setCorrectionInput('');
      showToast('Updated pending expenses.');
      speakFeedback(res.summary_message, ttsEnabled);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Correction failed', 'error');
    } finally {
      setCorrecting(false);
    }
  };

  const handleConfirmAll = async () => {
    if (drafts.length === 0) return;
    const missing = drafts.find((d) => !d.description.trim() || !d.amount || Number(d.amount) <= 0);
    if (missing) {
      showToast('Every expense needs a description and a valid positive amount before saving.', 'error');
      speakFeedback("I couldn't identify the amount for one transaction. Please clarify.", ttsEnabled);
      return;
    }

    setSaving(true);
    try {
      const res = await api.confirmVoiceBatch(
        idempotencyKey,
        drafts.map((d) => ({
          description: d.description.trim(),
          amount: Number(d.amount).toFixed(2),
          category_id: d.category_id,
          subcategory: d.subcategory || null,
          classification: d.classification,
          transaction_date: d.transaction_date,
          payment_method: d.payment_method || 'other',
          notes: d.notes || null,
        })),
      );
      bumpDataVersion();
      setSavedSummary(res.summary_message);
      setState('saved');
      showToast(res.summary_message);
      speakFeedback(res.summary_message, ttsEnabled);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save batch', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelBatch = async () => {
    try {
      await api.cancelVoiceBatch(idempotencyKey);
    } catch {
      // Ignore cancellation error cleanly
    }
    setDrafts([]);
    setSummaryMessage('');
    setTranscript('');
    setIdempotencyKey(makeIdempotencyKey());
    setState('idle');
    showToast('Draft batch discarded.', 'info');
  };

  const draftTotal = drafts.reduce((sum, d) => sum + toNumber(d.amount), 0);
  const hasMissingAmount = drafts.some((d) => !d.amount || Number(d.amount) <= 0);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
            <Sparkles className="h-6 w-6 text-emerald-500" />
            Voice Expense Assistant
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Speak naturally about one or multiple expenses in Indian English or Hinglish.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setTtsEnabled((v) => !v)}
          className={`pw-btn-secondary py-2 text-xs ${ttsEnabled ? 'border-emerald-500 text-emerald-500' : ''}`}
          title="Toggle spoken feedback (off by default for privacy)"
        >
          {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          Voice Feedback {ttsEnabled ? 'On' : 'Off'}
        </button>
      </div>

      {/* Gemini Key Missing Banner */}
      {voiceStatus && !voiceStatus.ai_configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-500" />
          <div>
            <p className="font-bold">Gemini API key needed for AI extraction</p>
            <p className="mt-1 opacity-90">
              Live mic transcription works right now, and once you add your free{' '}
              <code>GEMINI_API_KEY</code> (from{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="underline font-semibold"
              >
                aistudio.google.com/apikey
              </a>
              ) into <code>backend/.env</code>, PennyWise will extract &amp; classify multiple
              expenses automatically.
            </p>
          </div>
        </div>
      )}

      {/* Main Recorder Card */}
      {state !== 'review' && state !== 'saved' && (
        <div className="pw-card space-y-5 p-6">
          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="pw-glass-pill inline-flex rounded-full p-1">
              <button
                type="button"
                onClick={() => setSttMode('browser')}
                disabled={!speechSupported || state === 'listening'}
                className={`rounded-full px-3.5 py-1.5 font-bold transition-all disabled:opacity-40 ${
                  sttMode === 'browser'
                    ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                    : 'text-sage-500 dark:text-sage-400'
                }`}
              >
                Live Speech
              </button>
              <button
                type="button"
                onClick={() => setSttMode('audio')}
                disabled={state === 'listening'}
                className={`rounded-full px-3.5 py-1.5 font-bold transition-all ${
                  sttMode === 'audio'
                    ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                    : 'text-sage-500 dark:text-sage-400'
                }`}
              >
                Audio Fallback
              </button>
            </div>

            <select
              className="pw-input w-auto rounded-full px-3.5 py-1.5 text-xs font-semibold"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en-IN' | 'hi-IN')}
              disabled={state === 'listening'}
            >
              <option value="en-IN">Indian English (en-IN)</option>
              <option value="hi-IN">Hindi / Hinglish (hi-IN)</option>
            </select>
          </div>

          {/* Big Mic Button + Waveform */}
          <div className="flex flex-col items-center py-4 text-center">
            <button
              type="button"
              onClick={state === 'listening' ? handleStopListening : handleStartListening}
              disabled={state === 'requesting_permission' || state === 'processing_speech' || state === 'extracting'}
              aria-label={state === 'listening' ? 'Stop recording' : 'Start voice recording'}
              className={`relative flex h-24 w-24 items-center justify-center rounded-full shadow-xl transition-all active:scale-95 disabled:opacity-60 ${
                state === 'listening'
                  ? 'bg-rose-500 text-white ring-8 ring-rose-500/25 animate-pulse'
                  : 'text-obsidian-950 ring-8 ring-mint-400/15 hover:brightness-105 pw-glow-ring'
              }`}
              style={
                state === 'listening'
                  ? undefined
                  : { background: 'linear-gradient(135deg, #a7f3d0 0%, #5cf2a0 52%, #10b981 100%)' }
              }
            >
              {state === 'requesting_permission' || state === 'processing_speech' || state === 'extracting' ? (
                <Loader2 className="h-9 w-9 animate-spin" />
              ) : state === 'listening' ? (
                <Square className="h-8 w-8 fill-white" />
              ) : (
                <Mic className="h-10 w-10" />
              )}
            </button>

            <p className="mt-4 text-sm font-bold">
              {state === 'idle' && 'Tap the mic to speak'}
              {state === 'requesting_permission' && 'Requesting microphone permission...'}
              {state === 'listening' && (sttMode === 'browser' ? 'Listening... tap stop when done' : 'Recording audio... tap stop to transcribe')}
              {state === 'processing_speech' && 'Converting speech to text...'}
              {state === 'extracting' && 'AI is extracting your expenses...'}
              {state === 'error' && 'Something went wrong'}
            </p>

            {/* Animated Waveform */}
            <div className="mt-4 flex h-10 items-center justify-center gap-1" aria-hidden="true">
              {levels.map((lvl, idx) => (
                <span
                  key={idx}
                  className={`w-1 rounded-full transition-all duration-75 ${
                    state === 'listening' ? 'bg-mint-400 shadow-mint-sm' : 'bg-emerald-900/20 dark:bg-mint-300/20'
                  }`}
                  style={{ height: `${Math.round(lvl * 38)}px` }}
                />
              ))}
            </div>

            {state === 'listening' && (
              <div className="mt-4 flex items-center gap-2">
                <button type="button" onClick={handleStopListening} className="pw-btn-primary text-xs">
                  <Square className="h-3.5 w-3.5 fill-white" /> Stop
                </button>
                <button type="button" onClick={handleCancelRecording} className="pw-btn-secondary text-xs">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </div>
            )}

            {state === 'error' && errorMessage && (
              <div className="mt-4 w-full max-w-md rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
                <p>{errorMessage}</p>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setState('idle');
                  }}
                  className="mt-2 inline-flex items-center gap-1 font-bold underline"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry
                </button>
              </div>
            )}
          </div>

          {/* Editable Transcript */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="pw-label mb-0">Transcript (editable before AI extraction)</label>
              {transcript && (
                <button
                  type="button"
                  onClick={() => {
                    setTranscript('');
                    setInterimText('');
                  }}
                  className="text-[11px] font-semibold text-slate-400 hover:text-rose-500"
                >
                  Clear
                </button>
              )}
            </div>
            <textarea
              rows={3}
              className="pw-input resize-none"
              placeholder='Example: "I spent 250 on lunch via GPay, 80 on auto, and 120 on groceries."'
              value={transcript + (interimText ? ` ${interimText}` : '')}
              onChange={(e) => {
                setInterimText('');
                setTranscript(e.target.value);
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => handleExtract()}
            disabled={!transcript.trim() || state === 'listening' || state === 'extracting' || state === 'processing_speech'}
            className="pw-btn-primary w-full py-3"
          >
            {state === 'extracting' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            Extract Expenses with AI
          </button>

          {/* Example Chips */}
          <div>
            <p className="mb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Try an example:
            </p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLE_PROMPTS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setTranscript(ex)}
                  className="rounded-full border border-emerald-900/15 bg-white/40 px-3.5 py-1.5 text-left text-[11px] text-slate-600 hover:border-mint-400/50 hover:text-emerald-700 dark:border-mint-300/15 dark:bg-obsidian-950/55 dark:text-sage-400 dark:hover:text-mint-300 transition-colors"
                >
                  “{ex}”
                </button>
              ))}
            </div>
          </div>

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            Mic activates only on tap. Raw audio &amp; transcripts are never stored permanently.
          </p>
        </div>
      )}

      {/* REVIEW SCREEN (Mandatory before saving) */}
      {state === 'review' && (
        <div className="space-y-4">
          <div className="pw-card flex flex-col gap-3 border-emerald-500/25 bg-emerald-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold">{summaryMessage}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Review and edit any item before confirming. Nothing is saved yet.
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-[11px] uppercase text-slate-500 dark:text-slate-400">Batch Total</p>
              <p className="text-xl font-extrabold text-emerald-500">{formatINR(draftTotal)}</p>
            </div>
          </div>

          {/* Natural-language correction bar */}
          <form onSubmit={handleApplyCorrection} className="pw-card flex gap-2 p-3">
            <input
              type="text"
              className="pw-input flex-1 text-xs sm:text-sm"
              placeholder='Correction? e.g., "Actually lunch was 200 in cash yesterday"'
              value={correctionInput}
              onChange={(e) => setCorrectionInput(e.target.value)}
            />
            <button type="submit" disabled={correcting || !correctionInput.trim()} className="pw-btn-secondary shrink-0 text-xs">
              {correcting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Apply
            </button>
          </form>

          {/* Draft Transaction Cards */}
          <div className="space-y-3">
            {drafts.map((d) => {
              const conf = Math.round(toNumber(d.confidence) * 100);
              const missingAmt = !d.amount || Number(d.amount) <= 0;
              return (
                <div
                  key={d.temp_id}
                  className={`pw-card space-y-3 p-4 ${
                    missingAmt
                      ? 'border-rose-500/60 ring-1 ring-rose-500/20'
                      : d.needs_clarification
                        ? 'border-amber-500/50'
                        : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          conf >= 85
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : conf >= 65
                              ? 'bg-amber-500/15 text-amber-500'
                              : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        AI {conf}% confident
                      </span>
                      {d.clarification_reason && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-500">
                          <AlertTriangle className="h-3 w-3" /> {d.clarification_reason}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeDraft(d.temp_id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                      aria-label="Remove expense"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="pw-label">Description</label>
                      <input
                        className="pw-input"
                        value={d.description}
                        onChange={(e) => updateDraft(d.temp_id, { description: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="pw-label">Amount (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="Enter ₹"
                        className={`pw-input tabular-nums ${missingAmt ? 'border-rose-500' : ''}`}
                        value={d.amount ?? ''}
                        onChange={(e) => updateDraft(d.temp_id, { amount: e.target.value || null })}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="pw-label">Category</label>
                      <select
                        className="pw-input"
                        value={d.category_id}
                        onChange={(e) => {
                          const cat = categories.find((c) => c.id === e.target.value);
                          if (cat) {
                            updateDraft(d.temp_id, { category_id: cat.id, category: cat.name });
                          }
                        }}
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="pw-label">Classification</label>
                      <select
                        className="pw-input"
                        value={d.classification}
                        onChange={(e) =>
                          updateDraft(d.temp_id, { classification: e.target.value as Classification })
                        }
                      >
                        <option value="essential_need">Essential Need</option>
                        <option value="non_essential_need">Non-essential Need</option>
                        <option value="want">Want</option>
                      </select>
                    </div>
                    <div>
                      <label className="pw-label">Date</label>
                      <input
                        type="date"
                        className="pw-input"
                        value={d.transaction_date}
                        onChange={(e) => updateDraft(d.temp_id, { transaction_date: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="pw-label">Payment Method</label>
                      <select
                        className="pw-input"
                        value={d.payment_method || 'other'}
                        onChange={(e) =>
                          updateDraft(d.temp_id, { payment_method: e.target.value as PaymentMethod })
                        }
                      >
                        {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                          <option key={pm} value={pm}>
                            {PAYMENT_METHOD_LABELS[pm]}
                          </option>
                        ))}
                      </select>
                      {d.payment_method === null && (
                        <p className="mt-0.5 text-[10px] text-slate-400">Not mentioned (defaults to Other)</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <button type="button" onClick={addEmptyDraft} className="pw-btn-secondary w-full text-xs">
            <Plus className="h-4 w-4" /> Add Missing Expense Manually
          </button>

          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button type="button" onClick={handleCancelBatch} className="pw-btn-secondary" disabled={saving}>
              Cancel Batch
            </button>
            <button
              type="button"
              onClick={handleConfirmAll}
              disabled={saving || drafts.length === 0 || hasMissingAmount}
              className="pw-btn-primary"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Confirm &amp; Save {drafts.length} {drafts.length === 1 ? 'Expense' : 'Expenses'} ({formatINR(draftTotal)})
            </button>
          </div>
        </div>
      )}

      {/* SAVED STATE */}
      {state === 'saved' && (
        <div className="pw-card space-y-4 p-8 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <h3 className="text-xl font-extrabold">Expenses Saved!</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">{savedSummary}</p>
          <div className="flex flex-col justify-center gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => {
                setTranscript('');
                setDrafts([]);
                setSummaryMessage('');
                setIdempotencyKey(makeIdempotencyKey());
                setState('idle');
              }}
              className="pw-btn-primary"
            >
              <Mic className="h-4 w-4" /> Record More
            </button>
            <button type="button" onClick={() => navigate('/transactions')} className="pw-btn-secondary">
              View Transactions
            </button>
            <Link to="/" className="pw-btn-secondary">
              Dashboard
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
