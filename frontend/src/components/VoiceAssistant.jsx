import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  AudioLines,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { askCommuteAssistant } from "../api";

const SPEECH_LOCALES = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

export function VoiceAssistant({
  language,
  t,
  sourceStationId,
  destinationStation,
  timeBand,
  autoUnavailable,
  closedExitId,
  onOpenRouteInPlanner,
}) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [thinking, setThinking] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [messages, setMessages] = useState([]);

  const recognitionRef = useRef(null);

  const SpeechRecognitionCtor =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  const speechSupported = Boolean(SpeechRecognitionCtor);
  const ttsSupported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  const speakText = (text) => {
    if (!ttsSupported || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = SPEECH_LOCALES[language] || "en-IN";
      utterance.rate = 1.0;
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  };

  const stopSpeaking = () => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort?.();
      if (ttsSupported) window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  const sendDoubt = async (rawText) => {
    const clean = rawText.trim();
    if (!clean || thinking) return;

    setVoiceError("");
    const userMsg = { id: `usr-${Date.now()}`, role: "user", text: clean };
    const nextHistory = [...messages.slice(-5), userMsg];
    setMessages(nextHistory);
    setThinking(true);

    try {
      const resp = await askCommuteAssistant({
        message: clean,
        language,
        sourceStation: sourceStationId,
        destinationStation: destinationStation?.id,
        timeBand,
        disruptions: {
          auto_unavailable: autoUnavailable,
          closed_exits: closedExitId ? [closedExitId] : [],
        },
        history: nextHistory.map((m) => ({ role: m.role, text: m.text })),
      });

      const botMsg = {
        id: `bot-${Date.now()}`,
        role: "assistant",
        text: resp.reply,
        source: resp.source,
        route: resp.route || null,
      };
      setMessages((prev) => [...prev.slice(-7), botMsg]);
      if (autoSpeak && resp.reply) {
        speakText(resp.reply);
      }
    } catch {
      setVoiceError(t.voiceErrorGeneric);
    } finally {
      setThinking(false);
    }
  };

  const toggleListening = () => {
    setVoiceError("");
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    if (!SpeechRecognitionCtor) {
      setVoiceError(t.voiceUnsupported);
      return;
    }

    stopSpeaking();
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = SPEECH_LOCALES[language] || "en-IN";
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      let finalTranscript = "";

      recognition.onstart = () => {
        setListening(true);
        setTranscript("");
      };

      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || "";
          if (event.results[i].isFinal) {
            finalTranscript += ` ${piece}`;
          } else {
            interim += piece;
          }
        }
        setTranscript((finalTranscript || interim).trim());
      };

      recognition.onerror = (event) => {
        setListening(false);
        if (event.error === "not-allowed") {
          setVoiceError(t.voiceMicDenied);
        } else if (event.error !== "aborted") {
          setVoiceError(t.voiceErrorGeneric);
        }
      };

      recognition.onend = () => {
        setListening(false);
        const finalText = finalTranscript.trim();
        if (finalText) {
          setTranscript("");
          sendDoubt(finalText);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setListening(false);
      setVoiceError(t.voiceErrorGeneric);
    }
  };

  const handleManualSend = (e) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    const text = manualInput.trim();
    setManualInput("");
    sendDoubt(text);
  };

  const stationName = destinationStation?.name || "";
  const firstLandmark = destinationStation?.destinations?.[0]?.name || "";

  const doubtChips = [
    stationName ? `${t.voiceDoubtLift} (${stationName})` : t.voiceDoubtLift,
    stationName ? `${t.voiceDoubtCrowd} (${stationName})` : t.voiceDoubtCrowd,
    t.voiceDoubtAuto,
    ...(firstLandmark ? [firstLandmark] : []),
  ];

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden max-w-4xl mx-auto">
      {/* Header */}
      <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-stone-50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
              listening
                ? "bg-orange-600 text-white animate-pulse"
                : "bg-teal-800 text-orange-400"
            }`}
          >
            <AudioLines className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              {t.voiceTabTitle}
            </h2>
            <p className="text-xs text-slate-500 truncate">
              {listening
                ? t.voiceListening
                : thinking
                ? t.voiceThinking
                : speaking
                ? t.voiceSpeaking
                : t.voiceTabSubtitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (speaking) stopSpeaking();
            setAutoSpeak((v) => !v);
          }}
          title={autoSpeak ? t.voiceMute : t.voiceUnmute}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer shrink-0 ${
            autoSpeak
              ? "bg-teal-50 text-teal-800 border-teal-200"
              : "bg-slate-100 text-slate-600 border-slate-200"
          }`}
        >
          {autoSpeak ? (
            <Volume2 className="w-3.5 h-3.5" />
          ) : (
            <VolumeX className="w-3.5 h-3.5" />
          )}
          <span>{autoSpeak ? t.voiceAutoReadOn : t.voiceAutoReadOff}</span>
        </button>
      </div>

      {/* Controls + Doubt Prompts */}
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={toggleListening}
            disabled={thinking}
            className={`flex items-center justify-center gap-2 px-5 h-12 rounded-xl font-bold text-sm transition-colors cursor-pointer shrink-0 ${
              listening
                ? "bg-orange-600 hover:bg-orange-700 text-white"
                : "bg-teal-800 hover:bg-teal-900 text-white"
            }`}
          >
            {listening ? (
              <>
                <MicOff className="w-4 h-4 shrink-0" />
                <span>{t.voiceStopMic}</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4 text-orange-400 shrink-0" />
                <span>{t.voiceStartMic}</span>
              </>
            )}
          </button>

          <div className="flex-1 min-w-0 bg-stone-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 min-h-[48px] flex items-center">
            <span className="truncate">
              {transcript
                ? transcript
                : firstLandmark
                ? `${t.voiceHintPrefix} "${firstLandmark}"`
                : t.voiceReady}
            </span>
          </div>
        </div>

        {/* Dynamic doubt chips */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {t.voiceQuickDoubtsLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            {doubtChips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={thinking}
                onClick={() => sendDoubt(chip)}
                className="px-3 py-1.5 rounded-full bg-stone-100 hover:bg-teal-50 hover:text-teal-900 hover:border-teal-300 border border-slate-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {voiceError && (
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {voiceError}
          </p>
        )}

        {!speechSupported && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {t.voiceUnsupported}
          </p>
        )}

        {/* Conversation Feed */}
        {messages.length > 0 && (
          <div className="space-y-3 bg-stone-50 border border-slate-200 rounded-2xl p-3.5 max-h-96 overflow-y-auto">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  msg.role === "user"
                    ? "bg-teal-800 text-white ml-6 sm:ml-16"
                    : "bg-white border border-slate-200 text-slate-800 mr-4 sm:mr-12 shadow-xs"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="break-words">{msg.text}</p>
                  {msg.role === "assistant" && ttsSupported && (
                    <button
                      type="button"
                      onClick={() =>
                        speaking ? stopSpeaking() : speakText(msg.text)
                      }
                      className="text-teal-700 hover:text-teal-900 p-1 shrink-0 cursor-pointer"
                      aria-label={t.voiceReplay}
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {msg.role === "assistant" && msg.source && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <Sparkles className="w-3 h-3 text-orange-500" />
                      {msg.source === "gemini" ? t.sourceGemini : t.sourceFallback}
                    </span>

                    {msg.route && (
                      <button
                        type="button"
                        onClick={() => onOpenRouteInPlanner(msg.route)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-teal-800 hover:text-teal-950 cursor-pointer"
                      >
                        <span>{t.voiceOpenRouteBtn}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Text input inside Voice Assistant */}
        <form onSubmit={handleManualSend} className="flex items-center gap-2">
          <input
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder={t.voiceAskPlaceholder}
            className="flex-1 min-w-0 h-11 px-3.5 rounded-xl border border-slate-200 bg-stone-50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
          />
          <button
            type="submit"
            disabled={thinking || !manualInput.trim()}
            className="h-11 px-4 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>{t.voiceSend}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
