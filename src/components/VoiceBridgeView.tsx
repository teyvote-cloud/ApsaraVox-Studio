import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileAudio,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Upload,
  Volume2,
} from "lucide-react";
import {
  EMOTION_MODES,
  VOICE_PRESETS,
  type ApsaraVoice,
  type BreathLevel,
  type EmotionKey,
  type PresetKey,
} from "../data/unifiedCatalog";
import { normalizeKhmerText } from "../utils/khmerUtils";
import {
  cloneApsaraVoice,
  formatTtsErrorMessage,
  generateVoiceSampleWav,
  synthesizeKhmerPreview,
} from "../utils/ttsClient";
import { KhmerAudioPlayer } from "./KhmerAudioPlayer";

interface VoiceBridgeViewProps {
  voices: ApsaraVoice[];
  selectedVoiceId: string;
  onSelectVoice: (id: string) => void;
  localSamples: Record<string, string>;
  onAttachLocalSamples: (updates: Record<string, string>) => void;
  clonedSamples: Record<string, string>;
  onAttachClonedSamples: (updates: Record<string, string>) => void;
  onAddSceneFromVoice: (voice: ApsaraVoice, preset: PresetKey, text: string) => void;
  onRelinkApsaraStyle?: (voiceId: string, apsaraName: string) => void;
}

export const VoiceBridgeView: React.FC<VoiceBridgeViewProps> = ({
  voices,
  selectedVoiceId,
  onSelectVoice,
  localSamples,
  onAttachLocalSamples,
  clonedSamples,
  onAttachClonedSamples,
  onAddSceneFromVoice,
  onRelinkApsaraStyle,
}) => {
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | "Khmer" | "English">("all");
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">("all");
  const [ageFilter, setAgeFilter] = useState<"all" | "child" | "teen" | "adult" | "senior" | "singer">("all");
  const [activePreset, setActivePreset] = useState<PresetKey>("storyteller");
  const [cloneMode, setCloneMode] = useState<
    "continuation" | "zeroshot" | "style_only" | "gguf"
  >("continuation");
  const [modelId, setModelId] = useState<"ravuthz/VoxCPM2-khmer" | "openbmb/VoxCPM2">(
    "ravuthz/VoxCPM2-khmer"
  );
  const [device, setDevice] = useState<"auto" | "cuda" | "cpu">("auto");
  const [conversationalMode, setConversationalMode] = useState(true);
  const [activeEmotion, setActiveEmotion] = useState<EmotionKey>("natural");
  const [breathLevel, setBreathLevel] = useState<BreathLevel>("natural");
  const [testText, setTestText] = useState(
    "អូ៎ សួស្តីអ្នកទាំងអស់គ្នា! <breath> ថ្ងៃនេះយើងមកសាកល្បងសំឡេងគំរូ Apsara, ក្មេង ៥–១៨ ឆ្នាំ និងមនុស្សចាស់ ៦០–១០០ ឆ្នាំ ដែលមានទឹកដម និងខ្យល់ដង្ហើមដូចមនុស្សពិតៗណា៎!"
  );
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [generatingVoiceId, setGeneratingVoiceId] = useState<string | null>(null);
  const [batchGenerating, setBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [batchCloning, setBatchCloning] = useState(false);
  const [cloneProgress, setCloneProgress] = useState<{ done: number; total: number } | null>(null);
  const [cloneScriptSource, setCloneScriptSource] = useState<"custom" | "conversational">("custom");
  const [playingClonedId, setPlayingClonedId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [cloningActiveVoice, setCloningActiveVoice] = useState(false);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("");
  const [previewDownloadName, setPreviewDownloadName] = useState("preview.wav");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const singleFileRef = useRef<HTMLInputElement | null>(null);
  const batchFilesRef = useRef<HTMLInputElement | null>(null);
  const cloneCancelRef = useRef(false);

  const getSampleUrl = (voice: ApsaraVoice) =>
    localSamples[voice.name] || voice.sampleUrl;

  const filteredVoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return voices.filter((v) => {
      if (langFilter !== "all" && v.language !== langFilter) return false;
      if (genderFilter !== "all" && v.gender !== genderFilter) return false;
      const vAge = v.ageGroup ?? "adult";
      if (ageFilter !== "all" && vAge !== ageFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.id.includes(q) ||
        v.khmerRole.toLowerCase().includes(q) ||
        (v.ageLabel && v.ageLabel.toLowerCase().includes(q)) ||
        v.refText.toLowerCase().includes(q)
      );
    });
  }, [voices, search, langFilter, genderFilter, ageFilter]);

  const activeVoice = useMemo(
    () => voices.find((v) => v.id === selectedVoiceId) ?? voices[0],
    [voices, selectedVoiceId]
  );

  const readySamplesCount = useMemo(
    () => voices.filter((v) => Boolean(localSamples[v.name] || v.sampleUrl)).length,
    [voices, localSamples]
  );

  const youthVoicesCount = useMemo(
    () => voices.filter((v) => v.ageGroup === "child" || v.ageGroup === "teen").length,
    [voices]
  );

  const seniorVoicesCount = useMemo(
    () => voices.filter((v) => v.ageGroup === "senior").length,
    [voices]
  );

  const singerVoicesCount = useMemo(
    () => voices.filter((v) => v.ageGroup === "singer").length,
    [voices]
  );

  const missingSampleVoices = useMemo(
    () => voices.filter((v) => !(localSamples[v.name] || v.sampleUrl)),
    [voices, localSamples]
  );

  const missingYouthSamples = useMemo(
    () =>
      voices.filter(
        (v) =>
          (v.ageGroup === "child" || v.ageGroup === "teen") &&
          !(localSamples[v.name] || v.sampleUrl)
      ),
    [voices, localSamples]
  );

  const apsara23Voices = useMemo(
    () => voices.filter((v) => !v.origin || v.origin === "apsara"),
    [voices]
  );

  const clonedApsaraCount = useMemo(
    () => apsara23Voices.filter((v) => Boolean(clonedSamples[v.name])).length,
    [apsara23Voices, clonedSamples]
  );

  const formatSampleError = (err: unknown, contextLabel?: string): string =>
    formatTtsErrorMessage(err, contextLabel);

  const handleVoicePick = (voice: ApsaraVoice) => {
    onSelectVoice(voice.id);
    setActivePreset(voice.recommendedPreset);
    if (voice.ageGroup === "singer") {
      setActiveEmotion("singing_sweet");
      setBreathLevel("expressive");
      setTestText(voice.conversationalSample || voice.refText);
    } else if (activeEmotion === "singing_sweet") {
      setActiveEmotion("natural");
      setBreathLevel("natural");
    }
    setAudioNotice(null);
  };

  const presetObj = VOICE_PRESETS[activePreset];

  const cliCommand = useMemo(() => {
    if (!activeVoice) return "";
    const safeText = testText.replace(/"/g, '\\"');
    const safeRef = (activeVoice.referenceRefText || activeVoice.refText).replace(/"/g, '\\"');
    const refFile = activeVoice.referenceFilePath || activeVoice.filePath;
    const emotionObj = EMOTION_MODES[activeEmotion];
    const convFlag = conversationalMode ? " \\\n  --conversational" : "";
    const emotionFlags = ` \\\n  --emotion "${activeEmotion}" \\\n  --breath-level "${breathLevel}"`;
    const combinedStyle = conversationalMode
      ? `${emotionObj.voxcpmTag}, ${activeVoice.conversationalPersona}. ${presetObj.style}`
      : `${emotionObj.voxcpmTag}, ${presetObj.style}`;

    if (cloneMode === "gguf") {
      return [
        `# Low-VRAM 4 GB GPU / CPU mode via llama.cpp-omni (Zero API Key)`,
        `.\\build\\bin\\Release\\voxcpm2-cli \\`,
        `  --baselm .\\models\\voxcpm2-gguf\\VoxCPM2-BaseLM-Q8_0.gguf \\`,
        `  --acoustic .\\models\\voxcpm2-gguf\\VoxCPM2-Acoustic-F16.gguf \\`,
        `  --prompt "(${combinedStyle}) ${safeText}" \\`,
        `  --output "gguf_${activeVoice.name.toLowerCase()}_${activeEmotion}.wav"`,
      ].join("\n");
    }

    if (cloneMode === "style_only") {
      return [
        `python scripts/khmer_tts.py \\`,
        `  --voice "${activeVoice.name}" \\`,
        `  --clone-mode style_only \\`,
        `  --preset "${activePreset}"${emotionFlags}${convFlag} \\`,
        `  --model "${modelId}" \\`,
        `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
        `  --text "${safeText}" \\`,
        `  --output "style_${activeVoice.name.toLowerCase()}_${activeEmotion}.wav"`,
      ].join("\n");
    }

    if (cloneMode === "zeroshot") {
      return [
        `python scripts/khmer_tts.py \\`,
        `  --voice "${activeVoice.name}" \\`,
        `  --clone-mode zeroshot \\`,
        `  --preset "${activePreset}"${emotionFlags}${convFlag} \\`,
        `  --model "${modelId}" \\`,
        `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
        `  --reference-wav "voices/${refFile}" \\`,
        `  --text "${safeText}" \\`,
        `  --output "cloned_${activeVoice.name.toLowerCase()}_${activeEmotion}.wav"`,
      ].join("\n");
    }

    return [
      `python scripts/khmer_tts.py \\`,
      `  --voice "${activeVoice.name}" \\`,
      `  --clone-mode continuation \\`,
      `  --preset "${activePreset}"${emotionFlags}${convFlag} \\`,
      `  --model "${modelId}" \\`,
      `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
      `  --prompt-wav "voices/${refFile}" \\`,
      `  --prompt-text "${safeRef}" \\`,
      `  --text "${safeText}" \\`,
      `  --output "cloned_${activeVoice.name.toLowerCase()}_${activeEmotion}.wav"`,
    ].join("\n");
  }, [activeVoice, cloneMode, modelId, device, presetObj, activePreset, activeEmotion, breathLevel, testText, conversationalMode]);

  const handleCopyCommand = async () => {
    await navigator.clipboard.writeText(cliCommand);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleCopyRefText = async () => {
    if (!activeVoice) return;
    await navigator.clipboard.writeText(activeVoice.refText);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 1800);
  };

  const stopQuickAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingVoiceId(null);
    setPlayingClonedId(null);
  };

  const playVoiceSample = async (
    voice: ApsaraVoice,
    overrideUrl?: string,
    isCloned = false
  ) => {
    const url = overrideUrl || getSampleUrl(voice);
    if (!audioRef.current || !url) return;
    setAudioNotice(null);
    try {
      audioRef.current.pause();
      audioRef.current.src = url;
      audioRef.current.load();
      await audioRef.current.play();
      if (isCloned) {
        setPlayingVoiceId(null);
        setPlayingClonedId(voice.id);
      } else {
        setPlayingClonedId(null);
        setPlayingVoiceId(voice.id);
      }
    } catch (err) {
      setPlayingVoiceId(null);
      setPlayingClonedId(null);
      setAudioNotice(
        err instanceof Error
          ? `Audio playback failed: ${err.message}`
          : "Unable to play this voice file in the browser."
      );
    }
  };

  const ensureAndPlayVoiceSample = async (voice: ApsaraVoice) => {
    const existingUrl = getSampleUrl(voice);
    if (existingUrl) {
      await playVoiceSample(voice, existingUrl);
      return;
    }
    setGeneratingVoiceId(voice.id);
    setAudioNotice(`កំពុងបង្កើតឯកសារសំឡេងគំរូសម្រាប់ ${voice.name}...`);
    try {
      const res = await generateVoiceSampleWav(voice);
      onAttachLocalSamples({ [voice.name]: res.sampleUrl });
      setAudioNotice(`បានបង្កើត និងរក្សាទុកសំឡេងគំរូ ${voice.filePath} រួចរាល់!`);
      await playVoiceSample(voice, res.sampleUrl);
    } catch (err) {
      setAudioNotice(formatSampleError(err, voice.name));
    } finally {
      setGeneratingVoiceId(null);
    }
  };

  const handleToggleQuickPlay = async (voice: ApsaraVoice) => {
    if (playingVoiceId === voice.id) {
      stopQuickAudio();
      return;
    }
    await ensureAndPlayVoiceSample(voice);
  };

  const handleForceRegenerateSample = async (voice: ApsaraVoice) => {
    if (generatingVoiceId) return;
    stopQuickAudio();
    setGeneratingVoiceId(voice.id);
    setAudioNotice(
      `កំពុងបង្កើតសំឡេងគំរូ ${voice.name} តាមស្ទីល ${voice.referenceVoiceName || "ApsaraVox"} ឡើងវិញ...`
    );
    try {
      const res = await generateVoiceSampleWav(voice, true);
      onAttachLocalSamples({ [voice.name]: res.sampleUrl });
      setAudioNotice(
        `បានបង្កើតសំឡេងគំរូ ${voice.filePath} តាមស្ទីល ${voice.referenceVoiceName || "ApsaraVox"} រួចរាល់!`
      );
      await playVoiceSample(voice, res.sampleUrl);
    } catch (err) {
      setAudioNotice(formatSampleError(err, voice.name));
    } finally {
      setGeneratingVoiceId(null);
    }
  };

  const handleGenerateSamplesList = async (targetVoices: ApsaraVoice[]) => {
    if (batchGenerating || targetVoices.length === 0) return;
    setBatchGenerating(true);
    setAudioNotice(null);
    const total = targetVoices.length;
    setBatchProgress({ done: 0, total });
    let created = 0;

    for (let i = 0; i < total; i++) {
      const v = targetVoices[i];
      setGeneratingVoiceId(v.id);
      try {
        const res = await generateVoiceSampleWav(v);
        onAttachLocalSamples({ [v.name]: res.sampleUrl });
        created++;
      } catch (err) {
        setAudioNotice(formatSampleError(err, `ឈប់ត្រឹម ${v.name}`));
        break;
      } finally {
        setBatchProgress({ done: i + 1, total });
      }
    }

    setGeneratingVoiceId(null);
    setBatchGenerating(false);
    if (created > 0) {
      setAudioNotice(
        `បានបង្កើត និងរក្សាទុកសំឡេងគំរូថ្មីចំនួន ${created} ឯកសារ (.wav) រួចរាល់ — អាចស្តាប់ និង Export ZIP បានភ្លាម!`
      );
    }
  };

  const handleToggleClonedPlay = async (voice: ApsaraVoice) => {
    const url = clonedSamples[voice.name];
    if (!url) return;
    if (playingClonedId === voice.id) {
      stopQuickAudio();
      return;
    }
    await playVoiceSample(voice, url, true);
  };

  const handleCloneSingleVoice = async (voice: ApsaraVoice, rawScript: string) => {
    const clean = normalizeKhmerText(rawScript).trim();
    if (!clean) return;
    stopQuickAudio();
    setCloningActiveVoice(true);
    setGeneratingVoiceId(voice.id);
    setAudioNotice(`កំពុង Clone សំឡេង ${voice.name} តាម ApsaraVox + VoxCPM2...`);
    try {
      const res = await cloneApsaraVoice({
        voice,
        text: clean,
        preset: activePreset,
        emotion: activeEmotion,
        breathLevel,
        conversationalMode,
      });
      onAttachClonedSamples({ [voice.name]: res.clonedUrl });
      if (previewAudioUrl && previewAudioUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewAudioUrl);
      }
      setPreviewAudioUrl(res.clonedUrl);
      setPreviewTitle(`${voice.name} · Cloned VoxCPM2 (48 kHz)`);
      setPreviewDownloadName(`cloned_${res.clonedFileName}`);
      setAudioNotice(`បាន Clone & រក្សាទុកសំឡេង ${voice.name} (${res.clonedFileName}) រួចរាល់!`);
    } catch (err) {
      setAudioNotice(formatSampleError(err, voice.name));
    } finally {
      setCloningActiveVoice(false);
      setGeneratingVoiceId(null);
    }
  };

  const handleAutoCloneApsara23 = async () => {
    if (batchCloning) {
      cloneCancelRef.current = true;
      return;
    }
    if (apsara23Voices.length === 0) return;
    cloneCancelRef.current = false;
    setBatchCloning(true);
    setAudioNotice(null);
    const total = apsara23Voices.length;
    setCloneProgress({ done: 0, total });
    let clonedCount = 0;

    for (let i = 0; i < total; i++) {
      if (cloneCancelRef.current) break;
      const v = apsara23Voices[i];
      setGeneratingVoiceId(v.id);
      const sourceText =
        cloneScriptSource === "conversational"
          ? v.conversationalSample || v.refText
          : testText.trim() || v.conversationalSample || v.refText;
      const clean = normalizeKhmerText(sourceText).trim();
      try {
        const res = await cloneApsaraVoice({
          voice: v,
          text: clean,
          preset: activePreset,
          emotion: activeEmotion,
          breathLevel,
          conversationalMode,
        });
        onAttachClonedSamples({ [v.name]: res.clonedUrl });
        clonedCount++;
      } catch (err) {
        setAudioNotice(formatSampleError(err, `ឈប់ត្រឹម ${v.name}`));
        break;
      } finally {
        setCloneProgress({ done: i + 1, total });
      }
    }

    setGeneratingVoiceId(null);
    setBatchCloning(false);
    if (cloneCancelRef.current) {
      setAudioNotice(
        `បានបញ្ឈប់ការ Clone (បានរក្សាទុក ${clonedCount}/${total} សំឡេង Apsara រួចរាល់)`
      );
    } else if (clonedCount > 0) {
      setAudioNotice(
        `បាន Clone សំឡេង Apsara TTS ចំនួន ${clonedCount}/${total} ដោយស្វ័យប្រវត្តិតាម VoxCPM2 រួចរាល់ — ចុច Clone ▶ ដើម្បីស្តាប់ ឬ Export ZIP!`
      );
    }
  };

  const handleOpenOriginalInPlayer = async (voice: ApsaraVoice) => {
    let url = getSampleUrl(voice);
    if (!url) {
      setGeneratingVoiceId(voice.id);
      setAudioNotice(`កំពុងបង្កើតសំឡេងគំរូ ${voice.filePath}...`);
      try {
        const res = await generateVoiceSampleWav(voice);
        url = res.sampleUrl;
        onAttachLocalSamples({ [voice.name]: url });
      } catch (err) {
        setAudioNotice(formatSampleError(err, voice.name));
        return;
      } finally {
        setGeneratingVoiceId(null);
      }
    }
    stopQuickAudio();
    setAudioNotice(null);
    if (previewAudioUrl && previewAudioUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewAudioUrl);
    }
    setPreviewAudioUrl(url);
    setPreviewTitle(`${voice.name} · សំឡេងគំរូ (${voice.filePath})`);
    setPreviewDownloadName(voice.filePath);
  };

  const handleUploadSingleSample = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeVoice) return;
    if (file.size === 0) {
      setAudioNotice("The selected audio file is empty.");
      e.target.value = "";
      return;
    }
    setAudioNotice(null);
    onAttachLocalSamples({ [activeVoice.name]: URL.createObjectURL(file) });
    e.target.value = "";
  };

  const handleBatchUploadSamples = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const updates: Record<string, string> = {};
    let matched = 0;

    for (const file of files) {
      if (file.size === 0) continue;
      const lower = file.name.toLowerCase();
      const baseName = lower.replace(/\.[^.]+$/, "");
      const match = voices.find(
        (v) =>
          v.filePath.toLowerCase() === lower || v.name.toLowerCase() === baseName
      );
      if (match) {
        updates[match.name] = URL.createObjectURL(file);
        matched++;
      }
    }

    if (matched > 0) {
      onAttachLocalSamples(updates);
      setAudioNotice(
        `Replaced ${matched} voice sample${matched > 1 ? "s" : ""} from local files.`
      );
    } else {
      setAudioNotice(
        "No filenames matched Apsara voice names (e.g. Maly.mp3, Sophon.wav)."
      );
    }
    e.target.value = "";
  };

  const handleListenKhmer = async (inputText: string, label: string) => {
    const clean = normalizeKhmerText(inputText).trim();
    if (!clean || !activeVoice) return;
    stopQuickAudio();
    setPreviewLoading(true);
    setAudioNotice(null);
    try {
      const { url } = await synthesizeKhmerPreview({
        text: clean,
        voice: activeVoice,
        preset: activePreset,
        emotion: activeEmotion,
        breathLevel,
        conversationalMode,
      });
      if (previewAudioUrl && previewAudioUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewAudioUrl);
      }
      setPreviewAudioUrl(url);
      setPreviewTitle(`${activeVoice.name} · ${EMOTION_MODES[activeEmotion].khmerLabel} · ${label}`);
      setPreviewDownloadName(`preview_${activeVoice.name.toLowerCase()}_${activeEmotion}.wav`);
    } catch (err) {
      setAudioNotice(formatSampleError(err, activeVoice.name));
    } finally {
      setPreviewLoading(false);
    }
  };

  const activeSampleUrl = activeVoice ? getSampleUrl(activeVoice) : "";
  const isPlayingActive = Boolean(activeVoice && playingVoiceId === activeVoice.id);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <audio
        ref={audioRef}
        onEnded={() => {
          setPlayingVoiceId(null);
          setPlayingClonedId(null);
        }}
        onPause={() => {
          setPlayingVoiceId(null);
          setPlayingClonedId(null);
        }}
        onError={() => {
          setPlayingVoiceId(null);
          if (audioRef.current?.getAttribute("src")) {
            setAudioNotice("Unsupported or unreadable audio file in this browser.");
          }
        }}
        className="hidden"
      />
      <input
        ref={singleFileRef}
        type="file"
        accept="audio/*"
        onChange={handleUploadSingleSample}
        className="hidden"
      />
      <input
        ref={batchFilesRef}
        type="file"
        accept="audio/*"
        multiple
        onChange={handleBatchUploadSamples}
        className="hidden"
      />

      {/* Left Column: 23-Voice Apsara Catalog */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Voice Profiles ({filteredVoices.length}/{voices.length})
              </h2>
              <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                {voices.length - youthVoicesCount - seniorVoicesCount - singerVoicesCount} Adult · {youthVoicesCount} Youth (5–18y) · {seniorVoicesCount} Senior (60–100y) · {singerVoicesCount} Singing · {readySamplesCount}/{voices.length} ready · {clonedApsaraCount}/23 cloned
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={batchGenerating}
                onClick={() => void handleAutoCloneApsara23()}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  batchCloning
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "bg-blue-700 text-white hover:bg-blue-800"
                }`}
                style={{ fontFamily: "var(--font-khmer)" }}
              >
                {batchCloning ? (
                  <Square className="w-3 h-3" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {batchCloning && cloneProgress
                  ? `បញ្ឈប់ (${cloneProgress.done}/${cloneProgress.total})`
                  : `Clone 23 Apsara (${clonedApsaraCount}/23)`}
              </button>
              {missingYouthSamples.length > 0 && (
                <button
                  type="button"
                  disabled={batchGenerating || batchCloning}
                  onClick={() => void handleGenerateSamplesList(missingYouthSamples)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  style={{ fontFamily: "var(--font-khmer)" }}
                >
                  {batchGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {batchGenerating && batchProgress
                    ? `កំពុងបង្កើត ${batchProgress.done}/${batchProgress.total}`
                    : `គំរូក្មេង ៥–១៨ (${missingYouthSamples.length})`}
                </button>
              )}
              {missingSampleVoices.length > missingYouthSamples.length && (
                <button
                  type="button"
                  disabled={batchGenerating || batchCloning}
                  onClick={() => void handleGenerateSamplesList(missingSampleVoices)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  style={{ fontFamily: "var(--font-khmer)" }}
                >
                  {batchGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {batchGenerating && batchProgress
                    ? `កំពុងបង្កើត ${batchProgress.done}/${batchProgress.total}`
                    : `បង្កើតគំរូ (${missingSampleVoices.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => batchFilesRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Override Files
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ស្វែងរកឈ្មោះ អាយុ 5–18 / 60–100 ឆ្នាំ ឬ Khmer text..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              style={{ fontFamily: "var(--font-khmer)" }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: "all", label: "គ្រប់វ័យ" },
                { id: "child", label: "កុមារ ៥–១២" },
                { id: "teen", label: "យុវវ័យ ១៣–១៨" },
                { id: "adult", label: "ពេញវ័យ" },
                { id: "senior", label: "ចាស់ ៦០–១០០" },
                { id: "singer", label: "ច្រៀង ពិរោះៗ" },
              ] as const
            ).map((ag) => (
              <button
                key={ag.id}
                type="button"
                onClick={() => setAgeFilter(ag.id)}
                className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  ageFilter === ag.id
                    ? "bg-white text-blue-800 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                style={{ fontFamily: "var(--font-khmer)" }}
              >
                {ag.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(["all", "Khmer", "English"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLangFilter(lang)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    langFilter === lang
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {lang === "all" ? "All Languages" : lang}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(["all", "female", "male"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenderFilter(g)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    genderFilter === g
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {g === "all" ? "All" : g === "female" ? "ស្រី / Girl" : "ប្រុស / Boy"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
          {filteredVoices.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No voices match your current filters.
            </div>
          ) : (
            filteredVoices.map((voice) => {
              const isSelected = activeVoice?.id === voice.id;
              const isRowPlaying = playingVoiceId === voice.id;
              const sampleUrl = getSampleUrl(voice);
              return (
                <div
                  key={voice.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleVoicePick(voice)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleVoicePick(voice);
                    }
                  }}
                  className={`w-full text-left px-4 py-3 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                    isSelected ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={generatingVoiceId === voice.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleVoicePick(voice);
                        void handleToggleQuickPlay(voice);
                      }}
                      aria-label={
                        generatingVoiceId === voice.id
                          ? `Generating ${voice.name}`
                          : isRowPlaying
                          ? `Stop ${voice.name}`
                          : `Play ${voice.name}`
                      }
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                        isRowPlaying
                          ? "bg-emerald-600 text-white"
                          : generatingVoiceId === voice.id
                          ? "bg-blue-100 text-blue-700"
                          : "bg-slate-100 text-slate-700 hover:bg-blue-100 hover:text-blue-700"
                      }`}
                    >
                      {generatingVoiceId === voice.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isRowPlaying ? (
                        <Square className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-sm font-semibold ${
                            isSelected ? "text-blue-700" : "text-slate-900"
                          }`}
                        >
                          {voice.name}
                        </span>
                        <span className="text-xs text-slate-400 font-mono tabular-nums">
                          #{voice.id}
                        </span>
                        {voice.ageGroup === "singer" ? (
                          <span
                            className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-100 text-rose-800"
                            style={{ fontFamily: "var(--font-khmer)" }}
                          >
                            ច្រៀងពិរោះ
                          </span>
                        ) : (
                          voice.ageYears && (
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                voice.ageGroup === "child"
                                  ? "bg-amber-100 text-amber-800"
                                  : voice.ageGroup === "senior"
                                  ? "bg-violet-100 text-violet-800"
                                  : "bg-sky-100 text-sky-800"
                              }`}
                              style={{ fontFamily: "var(--font-khmer)" }}
                            >
                              {voice.ageYears} ឆ្នាំ
                            </span>
                          )
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 truncate" style={{ fontFamily: "var(--font-khmer)" }}>
                        {voice.khmerRole} · {voice.format.toUpperCase()}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {clonedSamples[voice.name] && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleVoicePick(voice);
                          void handleToggleClonedPlay(voice);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded transition-colors ${
                          playingClonedId === voice.id
                            ? "bg-blue-700 text-white"
                            : "bg-blue-50 text-blue-800 hover:bg-blue-100"
                        }`}
                      >
                        {playingClonedId === voice.id ? (
                          <Square className="w-2.5 h-2.5" />
                        ) : (
                          <Play className="w-2.5 h-2.5" />
                        )}
                        Clone
                      </button>
                    )}
                    {sampleUrl ? (
                      <FileAudio className="w-3.5 h-3.5 text-emerald-600" aria-label="Sample ready" />
                    ) : (
                      <span className="text-[10px] text-amber-700">Click ▶ to gen</span>
                    )}
                    <span className="text-xs font-mono text-slate-400 tabular-nums">
                      {voice.filePath}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Zero-API-Key VoxCPM2 Voice Cloning Bridge */}
      {activeVoice && (
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs text-slate-500 tabular-nums">
                Zero API Cost · ID #{activeVoice.id} · {activeVoice.language} ·{" "}
                {activeVoice.gender === "female" ? "Female / ស្រី" : "Male / ប្រុស"}
                {activeVoice.ageYears ? ` · អាយុ ${activeVoice.ageYears} ឆ្នាំ` : ""} ·{" "}
                voices/{activeVoice.filePath}
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5 mt-1">
                <h2 className="text-xl font-bold text-slate-900">
                  {activeVoice.name}
                </h2>
                <span className="text-xs font-medium text-blue-800" style={{ fontFamily: "var(--font-khmer)" }}>
                  {activeVoice.khmerRole}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {activeVoice.conversationalPersona}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generatingVoiceId === activeVoice.id}
                onClick={() => handleToggleQuickPlay(activeVoice)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {generatingVoiceId === activeVoice.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isPlayingActive ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {generatingVoiceId === activeVoice.id
                  ? "កំពុងបង្កើតគំរូ..."
                  : isPlayingActive
                  ? "ឈប់ស្តាប់"
                  : activeSampleUrl
                  ? "ស្តាប់សំឡេងគំរូ"
                  : "បង្កើត & ស្តាប់គំរូ"}
              </button>
              <button
                type="button"
                onClick={() => singleFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Replace File
              </button>
              <button
                type="button"
                onClick={() => onAddSceneFromVoice(activeVoice, activePreset, testText)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add to Storyboard
              </button>
            </div>
          </div>

          {/* Automatic ApsaraVox 23 Style-Link Panel for Youth, Senior & Singing Voices */}
          {(activeVoice.ageGroup === "child" ||
            activeVoice.ageGroup === "teen" ||
            activeVoice.ageGroup === "senior" ||
            activeVoice.ageGroup === "singer") && (
            <div className="px-6 py-4 bg-blue-50/60 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div
                  className="text-xs font-semibold text-blue-900"
                  style={{ fontFamily: "var(--font-khmer)" }}
                >
                  ភ្ជាប់ជាមួយ ApsaraVox ដោយស្វ័យប្រវត្តិ (២៣ សំឡេង)
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Reference: voices/{activeVoice.referenceFilePath || activeVoice.filePath} · Auto Preset:{" "}
                  {VOICE_PRESETS[activeVoice.recommendedPreset].label}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="ភ្ជាប់ស្ទីលតាមសំឡេង ApsaraVox"
                  value={activeVoice.referenceVoiceName || "Sophon"}
                  onChange={(e) => {
                    const nextApsaraName = e.target.value;
                    onRelinkApsaraStyle?.(activeVoice.id, nextApsaraName);
                    const matched = apsara23Voices.find(
                      (a) => a.name === nextApsaraName
                    );
                    if (activeVoice.ageGroup === "singer") {
                      setActivePreset("singing");
                    } else if (matched) {
                      setActivePreset(matched.recommendedPreset);
                    }
                    setAudioNotice(
                      `បានភ្ជាប់ ${activeVoice.name} យកស្ទីលតាម ${nextApsaraName} ដោយស្វ័យប្រវត្តិ!`
                    );
                  }}
                  className="px-2.5 py-1.5 text-xs bg-white border border-blue-200 rounded-lg text-slate-800"
                  style={{ fontFamily: "var(--font-khmer)" }}
                >
                  {apsara23Voices.map((a) => (
                    <option key={a.id} value={a.name}>
                      ស្ទីលតាម {a.name} ({a.gender === "female" ? "ស្រី" : "ប្រុស"} · {a.language})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={generatingVoiceId === activeVoice.id}
                  onClick={() => void handleForceRegenerateSample(activeVoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  style={{ fontFamily: "var(--font-khmer)" }}
                >
                  {generatingVoiceId === activeVoice.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  បង្កើតគំរូថ្មី
                </button>
              </div>
            </div>
          )}

          {/* Apsara Reference Transcript */}
          <div className="p-6 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Reference Transcript (Auto-paired to VoxCPM2 --prompt-text)
              </h3>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={generatingVoiceId === activeVoice.id}
                  onClick={() => void handleOpenOriginalInPlayer(activeVoice)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  {activeSampleUrl
                    ? `ស្តាប់ឯកសារគំរូ (${activeVoice.filePath})`
                    : `បង្កើត & ស្តាប់ (${activeVoice.filePath})`}
                </button>
                <button
                  type="button"
                  onClick={handleCopyRefText}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  {copiedRef ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedRef ? "Copied" : "Copy refText"}
                </button>
              </div>
            </div>
            <p
              className="text-sm leading-relaxed text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5"
              style={{ fontFamily: "var(--font-khmer)" }}
            >
              {activeVoice.refText}
            </p>
          </div>

          {/* VoxCPM2 Style Preset & Local Cloning Controls */}
          <div className="p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  VoxCPM2 Conversational Preset (5 Presets)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(Object.keys(VOICE_PRESETS) as PresetKey[]).map((key) => {
                    const p = VOICE_PRESETS[key];
                    const active = activePreset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActivePreset(key)}
                        className={`px-3 py-2 text-left rounded-lg border text-xs transition-colors ${
                          active
                            ? "border-blue-600 bg-blue-50/70 text-blue-900 font-semibold"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className="truncate" style={{ fontFamily: "var(--font-khmer)" }}>
                          {p.khmerLabel}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                          {p.label} · CFG {p.cfg_value.toFixed(2)} · {p.inference_timesteps} steps
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Local VoxCPM2 Synthesis Mode (0 API Key)
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: "continuation", label: "Clone + RefText" },
                        { id: "zeroshot", label: "Zero-Shot WAV" },
                        { id: "style_only", label: "Style Only" },
                        { id: "gguf", label: "4GB GGUF Q8" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCloneMode(m.id)}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          cloneMode === m.id
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {cloneMode !== "gguf" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Checkpoint
                      </label>
                      <select
                        value={modelId}
                        onChange={(e) =>
                          setModelId(
                            e.target.value as "ravuthz/VoxCPM2-khmer" | "openbmb/VoxCPM2"
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value="ravuthz/VoxCPM2-khmer">VoxCPM2-khmer</option>
                        <option value="openbmb/VoxCPM2">openbmb/VoxCPM2</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Compute Device
                      </label>
                      <select
                        value={device}
                        onChange={(e) =>
                          setDevice(e.target.value as "auto" | "cuda" | "cpu")
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value="auto">Auto (8GB+ VRAM)</option>
                        <option value="cuda">CUDA GPU</option>
                        <option value="cpu">CPU / 4GB Fallback</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Emotion (អារម្មណ៍សម្តែង)
                    </label>
                    <select
                      value={activeEmotion}
                      onChange={(e) => setActiveEmotion(e.target.value as EmotionKey)}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      style={{ fontFamily: "var(--font-khmer)" }}
                    >
                      {(Object.keys(EMOTION_MODES) as EmotionKey[]).map((ek) => (
                        <option key={ek} value={ek}>
                          {EMOTION_MODES[ek].khmerLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Breathiness (ខ្យល់ដង្ហើម)
                    </label>
                    <select
                      value={breathLevel}
                      onChange={(e) => setBreathLevel(e.target.value as BreathLevel)}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      style={{ fontFamily: "var(--font-khmer)" }}
                    >
                      <option value="subtle">តិចៗ (Subtle)</option>
                      <option value="natural">ធម្មជាតិ (Natural)</option>
                      <option value="expressive">ច្បាស់មានអារម្មណ៍ (Expressive)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Test Script Input + Instant Conversational Khmer Audio Preview */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">
                  Target Khmer / English Synthesis Text
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={cloneScriptSource}
                    onChange={(e) =>
                      setCloneScriptSource(
                        e.target.value as "custom" | "conversational"
                      )
                    }
                    className="px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                    style={{ fontFamily: "var(--font-khmer)" }}
                  >
                    <option value="custom">Clone 23: ប្រើអត្ថបទនេះ</option>
                    <option value="conversational">Clone 23: ប្រើឃ្លាគំរូតាមសំឡេង</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setTestText(activeVoice.conversationalSample);
                      if (activeVoice.ageGroup === "singer") {
                        setActivePreset("singing");
                        setActiveEmotion("singing_sweet");
                        setBreathLevel("expressive");
                      }
                    }}
                    className="text-xs font-medium text-blue-700 hover:underline"
                    style={{ fontFamily: "var(--font-khmer)" }}
                  >
                    {activeVoice.ageGroup === "singer"
                      ? `Load ទំនុកច្រៀង ${activeVoice.name}`
                      : `Load ឃ្លាសន្ទនា ${activeVoice.name}`}
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={conversationalMode}
                      onChange={(e) => setConversationalMode(e.target.checked)}
                      className="accent-blue-700"
                    />
                    ទឹកដមសន្ទនា
                  </label>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {testText.length} chars
                  </span>
                </div>
              </div>
              <textarea
                rows={3}
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                style={{ fontFamily: "var(--font-khmer)" }}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={previewLoading || !testText.trim()}
                    onClick={() => handleListenKhmer(testText, presetObj.label)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {previewLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {previewLoading ? "កំពុងបង្កើតសំឡេង..." : "ស្តាប់អត្ថបទថ្មី (VoxCPM2 48 kHz)"}
                  </button>
                  <button
                    type="button"
                    disabled={cloningActiveVoice || !testText.trim()}
                    onClick={() => void handleCloneSingleVoice(activeVoice, testText)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    style={{ fontFamily: "var(--font-khmer)" }}
                  >
                    {cloningActiveVoice ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {cloningActiveVoice ? "កំពុង Clone..." : `Clone & រក្សាទុក ${activeVoice.name}`}
                  </button>
                  <button
                    type="button"
                    disabled={generatingVoiceId === activeVoice.id}
                    onClick={() => void handleOpenOriginalInPlayer(activeVoice)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {activeSampleUrl
                      ? `ស្តាប់គំរូ ${activeVoice.name}`
                      : `បង្កើតគំរូ ${activeVoice.name}`}
                  </button>
                </div>
                <span className="text-xs text-slate-500">
                  {activeSampleUrl
                    ? `Auto-bridged ApsaraVox + VoxCPM2 (48 kHz) via voices/${activeVoice.filePath}`
                    : `Auto-bridged VoxCPM2 Voice Design (48 kHz · គ្មាន Gemini)`}
                </span>
              </div>

              {previewAudioUrl && (
                <KhmerAudioPlayer
                  src={previewAudioUrl}
                  title={previewTitle}
                  downloadName={previewDownloadName}
                  autoPlay
                  onError={(msg) => setAudioNotice(msg)}
                />
              )}

              {audioNotice && (
                <div className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">
                  {audioNotice}
                </div>
              )}
            </div>
          </div>

          {/* Generated Local Command */}
          <div className="p-6 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Local VoxCPM2 Command (Zero API Key)
              </h3>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedCmd ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedCmd ? "Copied" : "Copy Command"}
              </button>
            </div>
            <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
              {cliCommand}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
