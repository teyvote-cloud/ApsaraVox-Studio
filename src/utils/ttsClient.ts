import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type BreathLevel,
  type EmotionKey,
  type PresetKey,
} from "../data/unifiedCatalog";

export interface DialogueTurn {
  id: string;
  speakerKey: "A" | "B";
  emotion?: EmotionKey;
  text: string;
}

export function formatTtsErrorMessage(
  err: unknown,
  contextLabel?: string
): string {
  const raw =
    err instanceof Error
      ? err.message
      : "Failed to synthesize Khmer audio via VoxCPM2.";
  if (/timeout|aborted|502|fetch failed|econnrefused/i.test(raw)) {
    return `${contextLabel ? `${contextLabel}: ` : ""}ការតភ្ជាប់ទៅ VoxCPM2 Engine កំពុងមមាញឹក ឬយឺតបន្តិច — សូមសាកល្បងចុចម្តងទៀត ឬប្រើកញ្ចប់ Export ZIP ដើម្បីរត់ VoxCPM2 លើម៉ាស៊ីនផ្ទាល់ខ្លួន។`;
  }
  return contextLabel ? `${contextLabel}: ${raw}` : raw;
}

export async function synthesizeKhmerPreview(params: {
  text: string;
  voice?: ApsaraVoice;
  preset?: PresetKey;
  emotion?: EmotionKey;
  breathLevel?: BreathLevel;
  styleOverride?: string;
  conversationalMode?: boolean;
}): Promise<{ url: string; blob: Blob }> {
  const effectivePreset =
    params.preset ?? params.voice?.recommendedPreset ?? "storyteller";
  const presetObj = VOICE_PRESETS[effectivePreset];

  const res = await fetch("/api/tts/listen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: params.text,
      voiceName: params.voice?.name,
      filePath: params.voice?.filePath,
      refText: params.voice?.refText,
      gender: params.voice?.gender ?? "female",
      preset: effectivePreset,
      emotion: params.emotion ?? "natural",
      breathLevel: params.breathLevel ?? "natural",
      style: params.styleOverride ?? presetObj?.style,
      persona: params.voice?.conversationalPersona,
      ageGroup: params.voice?.ageGroup,
      ageYears: params.voice?.ageYears,
      referenceVoiceName: params.voice?.referenceVoiceName,
      referenceFilePath: params.voice?.referenceFilePath,
      referenceRefText: params.voice?.referenceRefText,
      conversationalMode: params.conversationalMode ?? true,
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(
      errBody.error || `VoxCPM2 speech preview failed (HTTP ${res.status})`
    );
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.startsWith("audio/")) {
    throw new Error("Unexpected response format from VoxCPM2 speech endpoint.");
  }

  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error("Received empty audio buffer from VoxCPM2.");
  }

  return {
    url: URL.createObjectURL(blob),
    blob,
  };
}

export async function synthesizeKhmerDialogue(params: {
  speakerA: ApsaraVoice;
  speakerB: ApsaraVoice;
  presetA?: PresetKey;
  presetB?: PresetKey;
  breathLevel?: BreathLevel;
  turns: DialogueTurn[];
  mood?: string;
}): Promise<{ url: string; blob: Blob }> {
  const pA = VOICE_PRESETS[params.presetA ?? params.speakerA.recommendedPreset];
  const pB = VOICE_PRESETS[params.presetB ?? params.speakerB.recommendedPreset];

  const res = await fetch("/api/tts/dialogue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      speakerA: {
        name: params.speakerA.name,
        filePath: params.speakerA.filePath,
        refText: params.speakerA.refText,
        gender: params.speakerA.gender,
        preset: pA.key,
        style: pA.style,
        persona: params.speakerA.conversationalPersona,
        ageGroup: params.speakerA.ageGroup,
        ageYears: params.speakerA.ageYears,
        referenceVoiceName: params.speakerA.referenceVoiceName,
        referenceFilePath: params.speakerA.referenceFilePath,
        referenceRefText: params.speakerA.referenceRefText,
      },
      speakerB: {
        name: params.speakerB.name,
        filePath: params.speakerB.filePath,
        refText: params.speakerB.refText,
        gender: params.speakerB.gender,
        preset: pB.key,
        style: pB.style,
        persona: params.speakerB.conversationalPersona,
        ageGroup: params.speakerB.ageGroup,
        ageYears: params.speakerB.ageYears,
        referenceVoiceName: params.speakerB.referenceVoiceName,
        referenceFilePath: params.speakerB.referenceFilePath,
        referenceRefText: params.speakerB.referenceRefText,
      },
      breathLevel: params.breathLevel ?? "natural",
      turns: params.turns.map((t) => ({
        speakerKey: t.speakerKey,
        emotion: t.emotion ?? "natural",
        text: t.text,
      })),
      mood: params.mood,
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(
      errBody.error || `VoxCPM2 dialogue synthesis failed (HTTP ${res.status})`
    );
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.startsWith("audio/")) {
    throw new Error("Unexpected response format from VoxCPM2 dialogue endpoint.");
  }

  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error("Received empty dialogue audio buffer from VoxCPM2.");
  }

  return {
    url: URL.createObjectURL(blob),
    blob,
  };
}

export async function conversationalizeKhmerText(params: {
  text: string;
  mode: "single" | "dialogue";
  speakerAName?: string;
  speakerBName?: string;
  emotion?: EmotionKey;
}): Promise<{
  text?: string;
  turns?: Array<{ speakerKey: "A" | "B"; emotion?: EmotionKey; text: string }>;
}> {
  const res = await fetch("/api/khmer/conversationalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(
      errBody.error || `Failed to conversationalize Khmer text (HTTP ${res.status})`
    );
  }

  return res.json();
}

export async function generateVoiceSampleWav(
  voice: ApsaraVoice,
  force = false
): Promise<{ sampleUrl: string; cached: boolean; sizeBytes?: number }> {
  const res = await fetch("/api/tts/sample", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: voice.id,
      name: voice.name,
      filePath: voice.filePath,
      text: voice.conversationalSample || voice.refText,
      gender: voice.gender,
      preset: voice.recommendedPreset,
      persona: voice.conversationalPersona,
      ageGroup: voice.ageGroup,
      ageYears: voice.ageYears,
      referenceVoiceName: voice.referenceVoiceName,
      referenceFilePath: voice.referenceFilePath,
      referenceRefText: voice.referenceRefText,
      force,
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(
      errBody.error || `Failed to generate VoxCPM2 sample audio (HTTP ${res.status})`
    );
  }

  return res.json();
}

export async function cloneApsaraVoice(params: {
  voice: ApsaraVoice;
  text: string;
  preset?: PresetKey;
  emotion?: EmotionKey;
  breathLevel?: BreathLevel;
  conversationalMode?: boolean;
}): Promise<{
  clonedUrl: string;
  clonedFileName: string;
  sizeBytes?: number;
  voiceName: string;
}> {
  const effectivePreset = params.preset ?? params.voice.recommendedPreset;
  const presetObj = VOICE_PRESETS[effectivePreset];
  const res = await fetch("/api/tts/clone", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: params.voice.id,
      voiceName: params.voice.name,
      filePath: params.voice.filePath,
      refText: params.voice.refText,
      text: params.text,
      gender: params.voice.gender,
      preset: effectivePreset,
      style: presetObj?.style,
      persona: params.voice.conversationalPersona,
      emotion: params.emotion ?? "natural",
      breathLevel: params.breathLevel ?? "natural",
      ageGroup: params.voice.ageGroup,
      ageYears: params.voice.ageYears,
      referenceVoiceName: params.voice.referenceVoiceName,
      referenceFilePath: params.voice.referenceFilePath,
      referenceRefText: params.voice.referenceRefText,
      conversationalMode: params.conversationalMode ?? true,
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(
      errBody.error || `Failed to clone voice via VoxCPM2 (HTTP ${res.status})`
    );
  }

  return res.json();
}

