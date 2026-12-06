import { useEffect, useState } from "react";
import {
  FileText,
  Film,
  FolderArchive,
  Mic2,
  PackageCheck,
  Volume2,
} from "lucide-react";
import {
  DEFAULT_STORYBOARD,
  APSARA_VOICES,
  applyApsaraStyleLink,
  type ApsaraVoice,
  type PresetKey,
  type StoryboardProject,
} from "./data/unifiedCatalog";
import { VoiceBridgeView } from "./components/VoiceBridgeView";
import { KhmerListeningView } from "./components/KhmerListeningView";
import { ScriptWorkbenchView } from "./components/ScriptWorkbenchView";
import { StoryboardBuilderView } from "./components/StoryboardBuilderView";
import { MergedKitView } from "./components/MergedKitView";
import { buildMergedZipBlob } from "./utils/mergedTemplates";

type StudioSection = "voices" | "listen" | "script" | "storyboard" | "kit";

const NAV_ITEMS: {
  id: StudioSection;
  label: string;
  sublabel: string;
  icon: typeof Mic2;
}[] = [
  {
    id: "voices",
    label: "Voice Bridge",
    sublabel: "Apsara 23 · 5–100y · Singing",
    icon: Mic2,
  },
  {
    id: "listen",
    label: "ស្តាប់ភាសាខ្មែរ",
    sublabel: "Khmer Listening Test",
    icon: Volume2,
  },
  {
    id: "script",
    label: "Script & Normalizer",
    sublabel: "Khmer Digits & Chunker",
    icon: FileText,
  },
  {
    id: "storyboard",
    label: "Video Storyboard",
    sublabel: "FFmpeg + SRT Pipeline",
    icon: Film,
  },
  {
    id: "kit",
    label: "Merged Kit",
    sublabel: "Offline Code & ZIP",
    icon: PackageCheck,
  },
];

export default function App() {
  const [section, setSection] = useState<StudioSection>("voices");
  const [voices, setVoices] = useState<ApsaraVoice[]>(APSARA_VOICES);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>("16993");
  const [localSamples, setLocalSamples] = useState<Record<string, string>>({});
  const [clonedSamples, setClonedSamples] = useState<Record<string, string>>({});
  const [project, setProject] = useState<StoryboardProject>(DEFAULT_STORYBOARD);
  const [zipLoading, setZipLoading] = useState(false);

  useEffect(() => {
    fetch("/api/catalog")
      .then((r) => r.json())
      .then((d) => {
        const rawVoices = d?.voicesManifest?.voices;
        if (Array.isArray(rawVoices) && rawVoices.length > 0) {
          setVoices((prev) => {
            const mappedRaw = rawVoices.map((rv: Partial<ApsaraVoice>) => {
              const existing = prev.find((p) => p.id === rv.id);
              return {
                id: rv.id || existing?.id || "",
                name: rv.name || existing?.name || "",
                language:
                  (rv.language as "Khmer" | "English") ||
                  existing?.language ||
                  "Khmer",
                gender:
                  (rv.gender as "female" | "male") ||
                  existing?.gender ||
                  "female",
                category: rv.category || existing?.category || "Standard",
                format:
                  (rv.format as "mp3" | "wav") || existing?.format || "mp3",
                filePath: rv.filePath || existing?.filePath || "",
                sampleUrl: existing?.sampleUrl ?? "",
                refText: rv.refText || existing?.refText || "",
                recommendedPreset: existing?.recommendedPreset || "storyteller",
                khmerRole: existing?.khmerRole || "សំឡេងសន្ទនាធម្មជាតិ",
                conversationalPersona:
                  existing?.conversationalPersona ||
                  "Warm, natural conversational Cambodian voice",
                conversationalSample:
                  existing?.conversationalSample || rv.refText || "",
                prebuiltVoice: existing?.prebuiltVoice || "Kore",
                ageGroup: existing?.ageGroup || "adult",
                ageYears: existing?.ageYears,
                ageLabel: existing?.ageLabel,
                origin: existing?.origin || "apsara",
                referenceVoiceName: existing?.referenceVoiceName,
                referenceFilePath: existing?.referenceFilePath,
                referenceRefText: existing?.referenceRefText,
              };
            });
            const rawIds = new Set(mappedRaw.map((v: ApsaraVoice) => v.id));
            const extraVoices = prev.filter((p) => !rawIds.has(p.id));
            const mergedList = [...mappedRaw, ...extraVoices];
            const generated = d?.generatedSamples as Record<string, string> | undefined;
            if (generated && typeof generated === "object") {
              const cachedMap: Record<string, string> = {};
              for (const v of mergedList) {
                if (!v.sampleUrl && generated[v.filePath]) {
                  cachedMap[v.name] = generated[v.filePath];
                }
              }
              if (Object.keys(cachedMap).length > 0) {
                setLocalSamples((ls) => ({ ...cachedMap, ...ls }));
              }
            }
            const cloned = d?.clonedSamples as Record<string, string> | undefined;
            if (cloned && typeof cloned === "object") {
              const clonedMap: Record<string, string> = {};
              for (const v of mergedList) {
                const base = v.name
                  .replace(/\s*\([^)]*\)/g, "")
                  .trim()
                  .replace(/[^a-zA-Z0-9._-]/g, "_");
                const fname = `${base}.wav`;
                if (cloned[fname]) {
                  clonedMap[v.name] = cloned[fname];
                }
              }
              if (Object.keys(clonedMap).length > 0) {
                setClonedSamples((cs) => ({ ...clonedMap, ...cs }));
              }
            }
            return mergedList;
          });
        }
      })
      .catch(() => {});
  }, []);

  const voicesWithSamples = voices.map((v) => ({
    ...v,
    sampleUrl: localSamples[v.name] || v.sampleUrl,
  }));

  const handleAttachLocalSamples = (updates: Record<string, string>) => {
    setLocalSamples((prev) => ({ ...prev, ...updates }));
  };

  const handleAttachClonedSamples = (updates: Record<string, string>) => {
    setClonedSamples((prev) => ({ ...prev, ...updates }));
  };

  const handleRelinkApsaraStyle = (voiceId: string, apsaraName: string) => {
    setVoices((prev) => {
      const source = prev.find(
        (v) => v.name === apsaraName && (!v.origin || v.origin === "apsara")
      );
      if (!source) return prev;
      return prev.map((v) =>
        v.id === voiceId ? applyApsaraStyleLink(v, source) : v
      );
    });
  };

  const handleAddSceneFromVoice = (
    voice: ApsaraVoice,
    preset: PresetKey,
    text: string
  ) => {
    const nextIdx = project.scenes.length + 1;
    setProject((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          id: `scene_${String(nextIdx).padStart(2, "0")}`,
          media: `assets/slide${nextIdx}.png`,
          text,
          voice: voice.name,
          preset,
          ...(voice.ageGroup === "singer" ? { emotion: "singing_sweet" as const } : {}),
          clone_mode: "continuation",
          pause_ms: 350,
          ken_burns: true,
        },
      ],
    }));
    setSection("storyboard");
  };

  const handleExportChunksToStoryboard = (
    chunks: string[],
    voiceName: string,
    preset: PresetKey
  ) => {
    setProject((prev) => ({
      ...prev,
      default_voice: voiceName,
      default_preset: preset,
      scenes: chunks.map((chunk, idx) => ({
        id: `scene_${String(idx + 1).padStart(2, "0")}`,
        media: `assets/slide${idx + 1}.png`,
        text: chunk,
        voice: voiceName,
        preset,
        clone_mode: "continuation",
        pause_ms: 350,
        ken_burns: true,
      })),
    }));
    setSection("storyboard");
  };

  const handleDownloadZip = async () => {
    setZipLoading(true);
    try {
      const blob = await buildMergedZipBlob(voicesWithSamples, project, clonedSamples);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "apsaravox-zero-api-kit.zip";
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setZipLoading(false);
    }
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === section)!;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      <aside className="lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 shrink-0 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap block"
          >
            ApsaraVox Studio
          </a>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-blue-50 text-blue-800 font-semibold"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-blue-700" : "text-slate-400"
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-sm leading-tight">{item.label}</div>
                  <div className="hidden lg:block text-[11px] font-normal text-slate-500 mt-0.5">
                    {item.sublabel}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-5 border-t border-slate-200 space-y-2 text-xs text-slate-500">
          <div className="font-medium text-slate-700">ApsaraVox + VoxCPM2</div>
          <div className="tabular-nums">
            {voices.length} Voices (5y–100y · Singing)
          </div>
          <div className="tabular-nums">
            {project.scenes.length} Scenes · 48 kHz WAV
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">ApsaraVox</span>
            <span className="text-slate-300">/</span>
            <h1 className="font-semibold text-slate-900 truncate">
              {activeNav.label}
            </h1>
          </div>

          <button
            type="button"
            disabled={zipLoading}
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            {zipLoading ? "Packaging..." : "Export Merged Kit"}
          </button>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {section === "voices" && (
            <VoiceBridgeView
              voices={voicesWithSamples}
              selectedVoiceId={selectedVoiceId}
              onSelectVoice={setSelectedVoiceId}
              localSamples={localSamples}
              onAttachLocalSamples={handleAttachLocalSamples}
              clonedSamples={clonedSamples}
              onAttachClonedSamples={handleAttachClonedSamples}
              onAddSceneFromVoice={handleAddSceneFromVoice}
              onRelinkApsaraStyle={handleRelinkApsaraStyle}
            />
          )}

          {section === "listen" && <KhmerListeningView voices={voicesWithSamples} />}

          {section === "script" && (
            <ScriptWorkbenchView
              voices={voicesWithSamples}
              onExportChunksToStoryboard={handleExportChunksToStoryboard}
            />
          )}

          {section === "storyboard" && (
            <StoryboardBuilderView
              project={project}
              onChangeProject={setProject}
              voices={voicesWithSamples}
            />
          )}

          {section === "kit" && (
            <MergedKitView
              voices={voicesWithSamples}
              project={project}
              onDownloadZip={handleDownloadZip}
              zipLoading={zipLoading}
            />
          )}
        </main>
      </div>
    </div>
  );
}
