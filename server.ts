import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === "production";

const VOXCPM_PRIMARY_URL =
  process.env.VOXCPM_BASE_URL?.replace(/\/+$/, "") ||
  "https://openbmb-voxcpm-demo.hf.space";
const VOXCPM_FALLBACK_URL = "https://hugging-apps-tcg-voxcpm2.hf.space";

interface ManifestVoice {
  id: string;
  name: string;
  language?: string;
  gender?: string;
  filePath?: string;
  refText?: string;
}

interface GradioFileData {
  path: string;
  meta: { _type: "gradio.FileData" };
}

const uploadedRefCache = new Map<string, GradioFileData>();

const EMOTION_DIRECTIONS: Record<string, string> = {
  natural:
    "Speak in a relaxed, genuine everyday conversational Cambodian tone with warm human presence and soft audible breaths between phrases",
  happy_laugh:
    "Speak with genuine joy, bright audible smile, cheerful upbeat warmth, and natural light laughter",
  sad_tearful:
    "Speak with deep sadness and heartache, low tender trembling tone, heavy audible sighs, and slow fragile pauses",
  crying_sobbing:
    "Speak with a breaking, tear-filled voice as if actively crying with quivering pitch, choked breath catches, and heartfelt grief",
  angry_intense:
    "Speak with sharp, intense genuine anger and frustration, forceful delivery, sharp audible exhales, and urgent emphasis",
  surprised_gasp:
    "Speak with sudden genuine astonishment, quick audible gasp, lifted expressive pitch, and spontaneous breathless reaction",
  whisper_secret:
    "Speak in a close-mic, airy, breathy whisper with delicate consonants, gentle audible breathiness, and hushed intimacy",
  empathetic_comfort:
    "Speak with deep tenderness, gentle compassion, and soothing reassurance with soft warm breaths",
  singing_sweet:
    "Sing softly and melodiously in a sweet, gentle, lyrical singing voice with smooth flowing pitch melody, delicate sustained vowel vibrato, tender poetic phrasing, and soft musical breaths",
};

const BREATH_DIRECTIONS: Record<string, string> = {
  subtle: "Include light subtle natural breathing between clauses",
  natural:
    "Include realistic audible human breathing, soft inhales before phrases, and lifelike conversational micro-pauses",
  expressive:
    "Make human breath sounds vivid and emotionally expressive with audible inhales, sighs, and airy vocal texture",
};

function sanitizeTextForVoxCpm(input: string): string {
  // Translate XML vocal cue tags into natural prosody pauses so literal English words inside <...> are never spoken aloud
  return input
    .replace(/<(?:breath|sigh|cry|sob)>/gi, " ... ")
    .replace(/<(?:laugh|gasp)>/gi, ", ")
    .replace(/\|[^|]+\|/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function buildAgeVoiceDirection(
  ageGroup?: string,
  ageYears?: number,
  gender?: string
): string | null {
  const isFemale = gender === "female";
  if (
    typeof ageYears === "number" &&
    Number.isFinite(ageYears) &&
    ageYears >= 5 &&
    ageYears <= 18
  ) {
    if (ageYears <= 7) {
      return isFemale
        ? `Authentic ${ageYears}-year-old Cambodian little girl child voice (not an adult woman), high bright pediatric pitch, sweet innocent playful kid tone, light airy childlike cadence`
        : `Authentic ${ageYears}-year-old Cambodian young boy child voice (not an adult man), bright pediatric schoolboy pitch, energetic playful boyish tone`;
    }
    if (ageYears <= 11) {
      return isFemale
        ? `${ageYears}-year-old Cambodian pre-teen girl voice, bright clear youthful treble pitch, lively schoolkid intonation`
        : `${ageYears}-year-old Cambodian boy voice, male child schoolboy timbre, lively boyish intonation`;
    }
    if (ageYears <= 13) {
      return isFemale
        ? `${ageYears}-year-old Cambodian early-teen girl voice, bright clear youthful treble pitch, lively natural intonation`
        : `${ageYears}-to-13-year-old Cambodian boy voice, clear pre-teen and early-teen boyish pitch lighter than an adult man, confident articulate youthful cadence`;
    }
    return `${ageYears}-year-old Cambodian ${isFemale ? "teenage girl" : "teenage boy"} voice, fresh vibrant adolescent timbre and natural teenage cadence`;
  }
  if (
    typeof ageYears === "number" &&
    Number.isFinite(ageYears) &&
    ageYears >= 60 &&
    ageYears <= 100
  ) {
    if (ageYears <= 69) {
      return isFemale
        ? `Warm mature ${ageYears}-year-old Cambodian woman voice, clear feminine auntie timbre, gentle warmth and calm breaths`
        : `Warm mature ${ageYears}-year-old Cambodian senior uncle voice, seasoned male depth and calm breaths`;
    }
    if (ageYears <= 79) {
      return isFemale
        ? `Authentic ${ageYears}-year-old Cambodian grandmother woman voice, feminine gentle aged vocal texture, unhurried storytelling rhythm`
        : `Authentic ${ageYears}-year-old Cambodian grandfather male voice, gentle aged vocal grain, unhurried storytelling rhythm`;
    }
    if (ageYears <= 89) {
      return isFemale
        ? `Very elderly ${ageYears}-year-old Cambodian great-grandmother woman voice, gentle feminine tremor, slower deliberate phrasing`
        : `Very elderly ${ageYears}-year-old Cambodian great-grandfather male voice, gentle age tremor, weathered tone, slower deliberate phrasing`;
    }
    return isFemale
      ? `Authentic frail ${ageYears}-year-old Cambodian great-great-grandmother elderly woman voice (not a young woman), very soft airy trembling aged timbre, slow gentle unhurried pacing with warm audible breath catches`
      : `Authentic frail ${ageYears}-year-old Cambodian great-grandfather elderly man voice (not a young man), very soft airy quivering aged timbre, slow gentle pacing with frequent audible breaths`;
  }
  if (ageGroup === "child") {
    return "High bright Cambodian child voice ages 5-12, innocent playful tone";
  }
  if (ageGroup === "teen") {
    return "Fresh vibrant Cambodian teenager voice ages 13-18, natural youth timbre";
  }
  if (ageGroup === "senior") {
    return "Authentic elderly Cambodian grandparent voice ages 60-100, gentle aged grain and unhurried cadence";
  }
  if (ageGroup === "singer") {
    return isFemale
      ? "Singing a cappella Cambodian female ballad voice, sweet gentle soprano singing timbre, sustained lyrical musical notes"
      : "Singing a cappella Cambodian male ballad voice, warm soulful singing timbre, sustained lyrical musical notes";
  }
  return null;
}

function isSingingRequest(params: {
  preset?: string;
  emotion?: string;
  ageGroup?: string;
}): boolean {
  return (
    params.emotion === "singing_sweet" ||
    params.preset === "singing" ||
    params.ageGroup === "singer"
  );
}

function buildVoxCpmControlInstruction(params: {
  style?: string;
  persona?: string;
  conversationalMode?: boolean;
  mood?: string;
  emotion?: string;
  breathLevel?: string;
  ageGroup?: string;
  ageYears?: number;
  gender?: string;
  preset?: string;
  referenceVoiceName?: string;
}): string {
  const parts: string[] = [];
  const singing = isSingingRequest(params);
  const ageDir = buildAgeVoiceDirection(
    params.ageGroup,
    params.ageYears,
    params.gender
  );
  if (ageDir) parts.push(ageDir);

  if (singing) {
    parts.push(EMOTION_DIRECTIONS.singing_sweet);
    if (params.referenceVoiceName?.trim()) {
      parts.push(
        `Singing vocal timbre inspired by Apsara voice ${params.referenceVoiceName.trim()}`
      );
    }
    if (params.persona?.trim()) parts.push(params.persona.trim());
    if (params.style?.trim()) parts.push(params.style.trim());
    if (params.mood?.trim() && !/podcast|conversation/i.test(params.mood)) {
      parts.push(params.mood.trim());
    }
    parts.push(
      "Slow expressive Cambodian Khmer singing melody, sustained vowels, gentle vibrato, soft musical breaths"
    );
    return parts.join(", ").slice(0, 650);
  }

  if (params.emotion && EMOTION_DIRECTIONS[params.emotion]) {
    parts.push(EMOTION_DIRECTIONS[params.emotion]);
  }
  if (params.breathLevel && BREATH_DIRECTIONS[params.breathLevel]) {
    parts.push(BREATH_DIRECTIONS[params.breathLevel]);
  } else if (params.conversationalMode !== false) {
    parts.push(BREATH_DIRECTIONS.natural);
  }
  if (params.persona?.trim()) parts.push(params.persona.trim());
  if (params.style?.trim()) parts.push(params.style.trim());
  if (params.mood?.trim()) parts.push(params.mood.trim());
  if (params.conversationalMode !== false) {
    parts.push(
      "Authentic spoken Cambodian Khmer with lifelike human intonation and natural cadence"
    );
  }
  return parts.join(", ").slice(0, 650);
}

function computeCfgValue(
  preset?: string,
  emotion?: string,
  ageGroup?: string
): number {
  const baseByPreset: Record<string, number> = {
    news_anchor: 2.0,
    storyteller: 1.85,
    short_reel: 1.95,
    teacher: 1.9,
    singing: 2.2,
  };
  const deltaByEmotion: Record<string, number> = {
    natural: 0,
    happy_laugh: 0.1,
    sad_tearful: -0.1,
    crying_sobbing: -0.15,
    angry_intense: 0.2,
    surprised_gasp: 0.15,
    whisper_secret: -0.2,
    empathetic_comfort: -0.05,
    singing_sweet: 0.15,
  };
  const ageDelta = ageGroup === "child" || ageGroup === "senior" ? 0.15 : 0;
  const base = baseByPreset[preset ?? ""] ?? 1.9;
  const delta = deltaByEmotion[emotion ?? ""] ?? 0;
  return Math.min(3.5, Math.max(1.2, Number((base + delta + ageDelta).toFixed(2))));
}

function loadApsaraManifestVoices(assetsDir: string): ManifestVoice[] {
  try {
    const manifestPath = path.join(assetsDir, "voices-manifest_0c1e0dff.json");
    const data = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    return Array.isArray(data?.voices) ? data.voices : [];
  } catch {
    return [];
  }
}

function resolveVoiceReferenceOnDisk(params: {
  assetsDir: string;
  samplesDir: string;
  voiceName?: string;
  filePath?: string;
  refText?: string;
  referenceVoiceName?: string;
  referenceFilePath?: string;
  referenceRefText?: string;
}): { absPath?: string; refText?: string } {
  const manifestVoices = loadApsaraManifestVoices(params.assetsDir);
  const lookupName = params.referenceVoiceName || params.voiceName;
  const byName = lookupName
    ? manifestVoices.find(
        (v) => v.name.toLowerCase() === lookupName.trim().toLowerCase()
      )
    : undefined;

  const candidateNames = [
    params.referenceFilePath ? path.basename(params.referenceFilePath) : "",
    byName?.filePath ? path.basename(byName.filePath) : "",
    params.filePath ? path.basename(params.filePath) : "",
  ].filter(Boolean);

  const effectiveRefText =
    params.referenceRefText || byName?.refText || params.refText;

  for (const fname of candidateNames) {
    // 1. Exact match in original Apsara studio assets
    const assetCandidate = path.join(params.assetsDir, fname);
    if (fs.existsSync(assetCandidate) && fs.statSync(assetCandidate).size > 44) {
      return {
        absPath: assetCandidate,
        refText: effectiveRefText,
      };
    }
    // 2. Hashed Apsara master filenames like Sota_ecba1938.wav or Maly_bc7fab0a.mp3
    const base = path.parse(fname).name.toLowerCase();
    const ext = path.parse(fname).ext.toLowerCase();
    if (fs.existsSync(params.assetsDir)) {
      const files = fs.readdirSync(params.assetsDir);
      const matched = files.find((f) => {
        const lower = f.toLowerCase();
        return (
          lower.startsWith(`${base}_`) &&
          (lower.endsWith(".wav") || lower.endsWith(".mp3")) &&
          (!ext || lower.endsWith(ext))
        );
      });
      if (matched) {
        return {
          absPath: path.join(params.assetsDir, matched),
          refText: effectiveRefText,
        };
      }
    }
    // 3. Generated youth/senior voice samples in public/assets/samples
    const sampleCandidate = path.join(params.samplesDir, fname);
    if (fs.existsSync(sampleCandidate) && fs.statSync(sampleCandidate).size > 44) {
      return {
        absPath: sampleCandidate,
        refText: effectiveRefText,
      };
    }
  }

  return { refText: effectiveRefText };
}

async function uploadAudioToGradioSpace(
  spaceUrl: string,
  absFilePath: string
): Promise<GradioFileData> {
  const cacheKey = `${spaceUrl}::${absFilePath}`;
  const cached = uploadedRefCache.get(cacheKey);
  if (cached) return cached;

  const bytes = fs.readFileSync(absFilePath);
  const ext = path.extname(absFilePath).toLowerCase();
  const mime = ext === ".mp3" ? "audio/mpeg" : "audio/wav";
  const form = new FormData();
  form.append(
    "files",
    new Blob([bytes], { type: mime }),
    path.basename(absFilePath)
  );

  const upRes = await fetch(`${spaceUrl}/gradio_api/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(25000),
  });
  if (!upRes.ok) {
    throw new Error(
      `Failed uploading reference voice to VoxCPM2 (${upRes.status})`
    );
  }
  const uploaded = (await upRes.json()) as string[];
  if (!Array.isArray(uploaded) || !uploaded[0]) {
    throw new Error("VoxCPM2 upload returned an empty file reference.");
  }
  const fileData: GradioFileData = {
    path: uploaded[0],
    meta: { _type: "gradio.FileData" },
  };
  uploadedRefCache.set(cacheKey, fileData);
  return fileData;
}

function parseGradioSseResult(sseText: string): { url?: string; path?: string } {
  const lines = sseText.split(/\r?\n/);
  let currentEvent = "";
  for (const line of lines) {
    if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (currentEvent === "error") {
        throw new Error(`VoxCPM2 synthesis error: ${payload}`);
      }
      if (currentEvent === "complete") {
        const parsed = JSON.parse(payload);
        const first = Array.isArray(parsed) ? parsed[0] : parsed;
        if (first && (first.url || first.path)) {
          return { url: first.url, path: first.path };
        }
      }
    }
  }
  throw new Error("VoxCPM2 stream ended without an audio output.");
}

async function convertAudioBufferTo48kWav(inputBuffer: Buffer, extHint: string): Promise<Buffer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "apsaravox-"));
  const inPath = path.join(tmpDir, `in${extHint}`);
  const outPath = path.join(tmpDir, "out.wav");
  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", inPath, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", outPath],
      { timeout: 25000 }
    );
    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function stitchWavsWithPause(wavBuffers: Buffer[], pauseMs = 150): Promise<Buffer> {
  if (wavBuffers.length === 1) return wavBuffers[0];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "apsaravox-dlg-"));
  try {
    const gapPath = path.join(tmpDir, "gap.wav");
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=mono",
        "-t",
        (pauseMs / 1000).toFixed(3),
        "-c:a",
        "pcm_s16le",
        gapPath,
      ],
      { timeout: 15000 }
    );

    const listLines: string[] = [];
    wavBuffers.forEach((buf, idx) => {
      const p = path.join(tmpDir, `turn_${idx}.wav`);
      fs.writeFileSync(p, buf);
      listLines.push(`file '${p.replace(/'/g, "'\\''")}'`);
      if (idx < wavBuffers.length - 1) {
        listLines.push(`file '${gapPath.replace(/'/g, "'\\''")}'`);
      }
    });

    const listPath = path.join(tmpDir, "concat.txt");
    const mergedPath = path.join(tmpDir, "merged.wav");
    fs.writeFileSync(listPath, listLines.join("\n"), "utf-8");

    await execFileAsync(
      "ffmpeg",
      ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", mergedPath],
      { timeout: 25000 }
    );
    return fs.readFileSync(mergedPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function callVoxCpm2Primary(params: {
  text: string;
  controlInstruction: string;
  refAbsPath?: string;
  refText?: string;
  cfgValue: number;
}): Promise<Buffer> {
  let fileData: GradioFileData | null = null;
  if (params.refAbsPath) {
    fileData = await uploadAudioToGradioSpace(VOXCPM_PRIMARY_URL, params.refAbsPath);
  }

  const usePromptText = Boolean(fileData && params.refText && params.refText.trim());
  const promptText = usePromptText ? params.refText!.trim() : "";

  const runPredict = async (refObj: GradioFileData | null) => {
    const callRes = await fetch(`${VOXCPM_PRIMARY_URL}/gradio_api/call/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        data: [
          params.text,
          params.controlInstruction,
          refObj,
          Boolean(refObj && promptText),
          promptText,
          params.cfgValue,
          false,
          false,
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!callRes.ok) {
      throw new Error(`VoxCPM2 primary request failed (${callRes.status})`);
    }
    const { event_id } = (await callRes.json()) as { event_id?: string };
    if (!event_id) {
      throw new Error("VoxCPM2 primary did not return an event_id.");
    }
    const sseRes = await fetch(
      `${VOXCPM_PRIMARY_URL}/gradio_api/call/generate/${event_id}`,
      { signal: AbortSignal.timeout(75000) }
    );
    if (!sseRes.ok) {
      throw new Error(`VoxCPM2 stream failed (${sseRes.status})`);
    }
    const sseText = await sseRes.text();
    return parseGradioSseResult(sseText);
  };

  let result: { url?: string; path?: string };
  try {
    result = await runPredict(fileData);
  } catch (err) {
    // If cached uploaded path expired on remote Gradio instance, invalidate and retry once
    if (fileData && params.refAbsPath) {
      uploadedRefCache.delete(`${VOXCPM_PRIMARY_URL}::${params.refAbsPath}`);
      fileData = await uploadAudioToGradioSpace(VOXCPM_PRIMARY_URL, params.refAbsPath);
      result = await runPredict(fileData);
    } else {
      throw err;
    }
  }

  const audioUrl =
    result.url ||
    (result.path ? `${VOXCPM_PRIMARY_URL}/gradio_api/file=${result.path}` : "");
  if (!audioUrl) {
    throw new Error("VoxCPM2 returned no downloadable audio URL.");
  }

  const audioRes = await fetch(audioUrl, { signal: AbortSignal.timeout(30000) });
  if (!audioRes.ok) {
    throw new Error(`Failed downloading VoxCPM2 audio (${audioRes.status})`);
  }
  const rawBuf = Buffer.from(await audioRes.arrayBuffer());
  if (rawBuf.length <= 44) {
    throw new Error("VoxCPM2 returned an empty audio file.");
  }
  const extHint = audioUrl.toLowerCase().includes(".mp3") ? ".mp3" : ".wav";
  return convertAudioBufferTo48kWav(rawBuf, extHint);
}

async function callVoxCpm2Fallback(params: {
  text: string;
  controlInstruction: string;
  cfgValue: number;
}): Promise<Buffer> {
  const prompt = params.controlInstruction
    ? `(${params.controlInstruction}) ${params.text}`
    : params.text;

  const callRes = await fetch(`${VOXCPM_FALLBACK_URL}/gradio_api/call/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      data: [prompt, 0, params.cfgValue, 12, 700],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!callRes.ok) {
    throw new Error(`VoxCPM2 fallback request failed (${callRes.status})`);
  }
  const { event_id } = (await callRes.json()) as { event_id?: string };
  if (!event_id) {
    throw new Error("VoxCPM2 fallback did not return an event_id.");
  }
  const sseRes = await fetch(
    `${VOXCPM_FALLBACK_URL}/gradio_api/call/generate/${event_id}`,
    { signal: AbortSignal.timeout(75000) }
  );
  if (!sseRes.ok) {
    throw new Error(`VoxCPM2 fallback stream failed (${sseRes.status})`);
  }
  const result = parseGradioSseResult(await sseRes.text());
  const audioUrl =
    result.url ||
    (result.path ? `${VOXCPM_FALLBACK_URL}/gradio_api/file=${result.path}` : "");
  if (!audioUrl) {
    throw new Error("VoxCPM2 fallback returned no audio URL.");
  }
  const audioRes = await fetch(audioUrl, { signal: AbortSignal.timeout(30000) });
  if (!audioRes.ok) {
    throw new Error(`Failed downloading VoxCPM2 fallback audio (${audioRes.status})`);
  }
  const rawBuf = Buffer.from(await audioRes.arrayBuffer());
  if (rawBuf.length <= 44) {
    throw new Error("VoxCPM2 fallback returned an empty audio file.");
  }
  const extHint = audioUrl.toLowerCase().includes(".mp3") ? ".mp3" : ".wav";
  return convertAudioBufferTo48kWav(rawBuf, extHint);
}

let voxCpmQueueTail: Promise<void> = Promise.resolve();

function enqueueVoxCpmTask<T>(fn: () => Promise<T>): Promise<T> {
  const run = voxCpmQueueTail.then(fn, fn);
  voxCpmQueueTail = run.then(
    () => new Promise<void>((r) => setTimeout(r, 400)),
    () => new Promise<void>((r) => setTimeout(r, 400))
  );
  return run;
}

async function synthesizeWithApsaraVoxCpm2(params: {
  assetsDir: string;
  samplesDir: string;
  text: string;
  voiceName?: string;
  filePath?: string;
  refText?: string;
  referenceVoiceName?: string;
  referenceFilePath?: string;
  referenceRefText?: string;
  gender?: string;
  preset?: string;
  style?: string;
  persona?: string;
  mood?: string;
  emotion?: string;
  breathLevel?: string;
  ageGroup?: string;
  ageYears?: number;
  conversationalMode?: boolean;
}): Promise<Buffer> {
  const cleanText = sanitizeTextForVoxCpm(params.text);
  if (!cleanText) {
    throw new Error("Text is empty after sanitization.");
  }
  const singing = isSingingRequest({
    preset: params.preset,
    emotion: params.emotion,
    ageGroup: params.ageGroup,
  });
  const controlInstruction = buildVoxCpmControlInstruction({
    style: params.style,
    persona: params.persona,
    conversationalMode: params.conversationalMode,
    mood: params.mood,
    emotion: params.emotion,
    breathLevel: params.breathLevel,
    ageGroup: params.ageGroup,
    ageYears: params.ageYears,
    gender: params.gender,
    preset: params.preset,
    referenceVoiceName: params.referenceVoiceName,
  });
  const cfgValue = computeCfgValue(
    params.preset,
    params.emotion,
    params.ageGroup
  );

  // Spoken Apsara reference audio forces VoxCPM2 into spoken prose cadence instead of singing;
  // for child (5-12y) and senior (60-100y) voices linked to adult Apsara refs, omit prompt_text
  // continuation so VoxCPM2 keeps Apsara timbre/accent while shifting vocal age & pitch naturally.
  const resolvedRef = singing
    ? { absPath: undefined, refText: undefined }
    : resolveVoiceReferenceOnDisk({
        assetsDir: params.assetsDir,
        samplesDir: params.samplesDir,
        voiceName: params.voiceName,
        filePath: params.filePath,
        refText: params.refText,
        referenceVoiceName: params.referenceVoiceName,
        referenceFilePath: params.referenceFilePath,
        referenceRefText: params.referenceRefText,
      });

  const isAgeTransformedFromAdultRef =
    (params.ageGroup === "child" || params.ageGroup === "senior") &&
    Boolean(resolvedRef.absPath?.startsWith(params.assetsDir));
  const ref = isAgeTransformedFromAdultRef
    ? { absPath: resolvedRef.absPath, refText: undefined }
    : resolvedRef;

  return enqueueVoxCpmTask(async () => {
    let lastPrimaryErr: unknown = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        return await callVoxCpm2Primary({
          text: cleanText,
          controlInstruction,
          refAbsPath: ref.absPath,
          refText: ref.refText,
          cfgValue,
        });
      } catch (err) {
        lastPrimaryErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const retryable = /busy|queue|timeout|aborted|502|503|429|fetch failed/i.test(
          msg
        );
        if (!retryable || attempt === 4) {
          break;
        }
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }

    const firstMsg =
      lastPrimaryErr instanceof Error
        ? lastPrimaryErr.message
        : String(lastPrimaryErr);
    try {
      return await callVoxCpm2Fallback({
        text: cleanText,
        controlInstruction,
        cfgValue,
      });
    } catch (fallbackErr) {
      const fMsg =
        fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      throw new Error(
        `VoxCPM2 synthesis failed (Primary: ${firstMsg}; Fallback: ${fMsg})`
      );
    }
  });
}

function localConversationalizeSingle(text: string, emotion: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const prefixMap: Record<string, string> = {
    happy_laugh: "អូហូ! <laugh> <breath> ",
    sad_tearful: "ហ៊ឹម... <breath> ",
    crying_sobbing: "ហ្អឺ... <breath> ",
    angry_intense: "បានហើយ! <breath> ",
    surprised_gasp: "អ្ហា៎! <gasp> <breath> ",
    whisper_secret: "ស៊ូ... <breath> ",
    empathetic_comfort: "កុំបារម្ភអីណា៎... <breath> ",
    singing_sweet: "ឱ... <breath> ",
    natural: "ចាស <breath> ",
  };
  const suffixMap: Record<string, string> = {
    happy_laugh: " ណា៎! <laugh>",
    sad_tearful: "...",
    crying_sobbing: "...",
    angry_intense: "!",
    surprised_gasp: "?!",
    whisper_secret: " ណា៎...",
    empathetic_comfort: " ណា៎។",
    singing_sweet: "...",
    natural: " ណា៎។",
  };
  let out = trimmed;
  if (!/^<(?:laugh|gasp|breath)>|^អូ|^ហ៊ឹម|^ចាស|^បាទ|^ស៊ូ/i.test(out)) {
    out = `${prefixMap[emotion] ?? "ចាស <breath> "}${out}`;
  }
  out = out.replace(/([។?!])\s+/g, "$1 <breath> ");
  if (!/[។?!.]$/.test(out)) {
    out = `${out}${suffixMap[emotion] ?? "។"}`;
  }
  return out;
}

function localConversationalizeDialogue(
  topic: string,
  speakerAName: string,
  speakerBName: string,
  emotion: string
) {
  const cleanTopic = topic.trim() || "រឿងប្រចាំថ្ងៃ";
  return [
    {
      speakerKey: "A" as const,
      emotion,
      text: `អេ ${speakerBName}! <breath> តោះនិយាយគ្នាបន្តិចអំពី «${cleanTopic}» បានទេ?`,
    },
    {
      speakerKey: "B" as const,
      emotion: emotion === "crying_sobbing" || emotion === "sad_tearful" ? "empathetic_comfort" : "natural",
      text: `បានតើ ${speakerAName}! <breath> ខ្ញុំកំពុងស្តាប់យ៉ាងយកចិត្តទុកដាក់ តើមានរឿងអ្វីខ្លះដែរ?`,
    },
    {
      speakerKey: "A" as const,
      emotion,
      text: `ចាស... <breath> គឺរឿង ${cleanTopic} នេះពិតជាសំខាន់សម្រាប់ពួកយើងណាស់ ហើយខ្ញុំចង់ដោះស្រាយឱ្យល្អបំផុត។`,
    },
    {
      speakerKey: "B" as const,
      emotion: "happy_laugh",
      text: `ហ្នឹងហើយ! <laugh> <breath> កុំបារម្ភអី យើងជួយគ្នាធ្វើឱ្យសម្រេចទាំងអស់គ្នាណា៎!`,
    },
  ];
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  const assetsDir = path.resolve(__dirname, "public", "assets", "aistudio");
  const samplesDir = path.resolve(__dirname, "public", "assets", "samples");
  const clonedDir = path.resolve(__dirname, "public", "assets", "cloned");
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(clonedDir, { recursive: true });
  app.use("/assets/samples", express.static(samplesDir));
  app.use("/assets/cloned", express.static(clonedDir));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      mode: "apsaravox-voxcpm2-auto",
      engine: "ApsaraVox Studio + VoxCPM2 (48 kHz)",
      geminiConnected: false,
      ttsPreviewReady: true,
    });
  });

  app.get("/api/catalog", (_req, res) => {
    try {
      const voicesManifest = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "voices-manifest_0c1e0dff.json"), "utf-8")
      );
      const voicePresets = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "voice_presets_d9d76a60.json"), "utf-8")
      );
      const sampleStoryboard = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "sample_storyboard_e156eaf0.json"), "utf-8")
      );

      const generatedSamples: Record<string, string> = {};
      if (fs.existsSync(samplesDir)) {
        for (const fname of fs.readdirSync(samplesDir)) {
          if (/\.(wav|mp3)$/i.test(fname)) {
            const fullPath = path.join(samplesDir, fname);
            const stat = fs.statSync(fullPath);
            if (stat.isFile() && stat.size > 44) {
              generatedSamples[fname] = `/assets/samples/${fname}`;
            }
          }
        }
      }

      const clonedSamples: Record<string, string> = {};
      if (fs.existsSync(clonedDir)) {
        for (const fname of fs.readdirSync(clonedDir)) {
          if (/\.(wav|mp3)$/i.test(fname)) {
            const fullPath = path.join(clonedDir, fname);
            const stat = fs.statSync(fullPath);
            if (stat.isFile() && stat.size > 44) {
              clonedSamples[fname] = `/assets/cloned/${fname}`;
            }
          }
        }
      }

      res.json({
        voicesManifest,
        voicePresets,
        sampleStoryboard,
        generatedSamples,
        clonedSamples,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load unified catalog.",
      });
    }
  });

  app.post("/api/tts/clone", async (req, res) => {
    const {
      id,
      voiceName,
      filePath,
      refText,
      referenceVoiceName,
      referenceFilePath,
      referenceRefText,
      text,
      gender,
      preset,
      style,
      persona,
      emotion = "natural",
      breathLevel = "natural",
      ageGroup,
      ageYears,
      conversationalMode = true,
    } = req.body ?? {};

    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Target text is required for voice cloning." });
      return;
    }

    const baseSafe = String(voiceName || id || "voice")
      .replace(/\s*\([^)]*\)/g, "")
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, "_");
    const clonedFileName = `${baseSafe || "voice"}.wav`;
    const destPath = path.join(clonedDir, clonedFileName);

    try {
      const wavBuffer = await synthesizeWithApsaraVoxCpm2({
        assetsDir,
        samplesDir,
        text: text.trim().slice(0, 1800),
        voiceName: typeof voiceName === "string" ? voiceName : undefined,
        filePath: typeof filePath === "string" ? filePath : undefined,
        refText: typeof refText === "string" ? refText : undefined,
        referenceVoiceName:
          typeof referenceVoiceName === "string" ? referenceVoiceName : undefined,
        referenceFilePath:
          typeof referenceFilePath === "string" ? referenceFilePath : undefined,
        referenceRefText:
          typeof referenceRefText === "string" ? referenceRefText : undefined,
        gender: typeof gender === "string" ? gender : undefined,
        preset: typeof preset === "string" ? preset : undefined,
        style: typeof style === "string" ? style : undefined,
        persona: typeof persona === "string" ? persona : undefined,
        emotion: typeof emotion === "string" ? emotion : "natural",
        breathLevel: typeof breathLevel === "string" ? breathLevel : "natural",
        ageGroup: typeof ageGroup === "string" ? ageGroup : undefined,
        ageYears: typeof ageYears === "number" ? ageYears : undefined,
        conversationalMode: Boolean(conversationalMode),
      });

      fs.writeFileSync(destPath, wavBuffer);
      res.json({
        clonedUrl: `/assets/cloned/${clonedFileName}?t=${Date.now()}`,
        clonedFileName,
        sizeBytes: wavBuffer.length,
        voiceName: voiceName || baseSafe,
        engine: "apsaravox-voxcpm2-clone",
      });
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Failed to clone Apsara voice via VoxCPM2.",
      });
    }
  });

  app.post("/api/tts/sample", async (req, res) => {
    const {
      id,
      name,
      filePath,
      referenceVoiceName,
      referenceFilePath,
      referenceRefText,
      text,
      gender,
      preset,
      persona,
      ageGroup,
      ageYears,
      force = false,
    } = req.body ?? {};

    const rawFileName =
      typeof filePath === "string" && filePath.trim()
        ? path.basename(filePath.trim())
        : `${String(id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "")}.wav`;
    const safeName = rawFileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const destPath = path.join(samplesDir, safeName);

    if (!force && fs.existsSync(destPath)) {
      const stat = fs.statSync(destPath);
      if (stat.size > 44) {
        res.json({
          sampleUrl: `/assets/samples/${safeName}`,
          cached: true,
          sizeBytes: stat.size,
          engine: "apsaravox-voxcpm2",
        });
        return;
      }
    }

    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Reference text is required to generate sample." });
      return;
    }

    try {
      const wavBuffer = await synthesizeWithApsaraVoxCpm2({
        assetsDir,
        samplesDir,
        text: text.trim().slice(0, 1200),
        voiceName: typeof name === "string" ? name : undefined,
        filePath: force ? undefined : safeName,
        referenceVoiceName:
          typeof referenceVoiceName === "string" ? referenceVoiceName : undefined,
        referenceFilePath:
          typeof referenceFilePath === "string" ? referenceFilePath : undefined,
        referenceRefText:
          typeof referenceRefText === "string" ? referenceRefText : undefined,
        gender: typeof gender === "string" ? gender : undefined,
        preset: typeof preset === "string" ? preset : undefined,
        persona: typeof persona === "string" ? persona : undefined,
        emotion: ageGroup === "singer" ? "singing_sweet" : "natural",
        breathLevel: ageGroup === "singer" ? "expressive" : "natural",
        ageGroup: typeof ageGroup === "string" ? ageGroup : undefined,
        ageYears: typeof ageYears === "number" ? ageYears : undefined,
        conversationalMode: true,
      });

      fs.writeFileSync(destPath, wavBuffer);
      uploadedRefCache.delete(`${VOXCPM_PRIMARY_URL}::${destPath}`);
      res.json({
        sampleUrl: `/assets/samples/${safeName}?t=${Date.now()}`,
        cached: false,
        sizeBytes: wavBuffer.length,
        engine: "apsaravox-voxcpm2",
      });
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Failed to synthesize VoxCPM2 voice sample.",
      });
    }
  });

  app.post("/api/tts/listen", async (req, res) => {
    const {
      text,
      voiceName,
      filePath,
      refText,
      referenceVoiceName,
      referenceFilePath,
      referenceRefText,
      gender,
      preset,
      style,
      persona,
      conversationalMode = true,
      emotion = "natural",
      breathLevel = "natural",
      ageGroup,
      ageYears,
    } = req.body ?? {};

    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Text is required for audio synthesis." });
      return;
    }

    try {
      const wavBuffer = await synthesizeWithApsaraVoxCpm2({
        assetsDir,
        samplesDir,
        text: text.trim().slice(0, 1800),
        voiceName: typeof voiceName === "string" ? voiceName : undefined,
        filePath: typeof filePath === "string" ? filePath : undefined,
        refText: typeof refText === "string" ? refText : undefined,
        referenceVoiceName:
          typeof referenceVoiceName === "string" ? referenceVoiceName : undefined,
        referenceFilePath:
          typeof referenceFilePath === "string" ? referenceFilePath : undefined,
        referenceRefText:
          typeof referenceRefText === "string" ? referenceRefText : undefined,
        gender: typeof gender === "string" ? gender : undefined,
        preset: typeof preset === "string" ? preset : undefined,
        style: typeof style === "string" ? style : undefined,
        persona: typeof persona === "string" ? persona : undefined,
        emotion: typeof emotion === "string" ? emotion : "natural",
        breathLevel: typeof breathLevel === "string" ? breathLevel : "natural",
        ageGroup: typeof ageGroup === "string" ? ageGroup : undefined,
        ageYears: typeof ageYears === "number" ? ageYears : undefined,
        conversationalMode: Boolean(conversationalMode),
      });

      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("X-TTS-Engine", "ApsaraVox-VoxCPM2");
      res.setHeader("Cache-Control", "no-store");
      res.send(wavBuffer);
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Failed to synthesize Khmer audio via VoxCPM2.",
      });
    }
  });

  app.post("/api/tts/dialogue", async (req, res) => {
    const { speakerA, speakerB, turns, mood, breathLevel = "natural" } = req.body ?? {};
    if (!Array.isArray(turns) || turns.length === 0) {
      res.status(400).json({ error: "At least one dialogue turn is required." });
      return;
    }

    const validTurns = turns
      .filter((t: { text?: unknown }) => typeof t?.text === "string" && t.text.trim())
      .slice(0, 12);

    if (validTurns.length === 0) {
      res.status(400).json({ error: "Dialogue turns must contain non-empty text." });
      return;
    }

    try {
      const turnBuffers: Buffer[] = [];
      for (const turn of validTurns) {
        const speakerObj = turn.speakerKey === "B" ? speakerB : speakerA;
        const wavBuf = await synthesizeWithApsaraVoxCpm2({
          assetsDir,
          samplesDir,
          text: String(turn.text).trim().slice(0, 500),
          voiceName: speakerObj?.name,
          filePath: speakerObj?.filePath,
          refText: speakerObj?.refText,
          referenceVoiceName: speakerObj?.referenceVoiceName,
          referenceFilePath: speakerObj?.referenceFilePath,
          referenceRefText: speakerObj?.referenceRefText,
          gender: speakerObj?.gender,
          preset: speakerObj?.preset,
          style: speakerObj?.style,
          persona: speakerObj?.persona,
          mood: typeof mood === "string" ? mood : undefined,
          emotion: typeof turn.emotion === "string" ? turn.emotion : "natural",
          breathLevel: typeof breathLevel === "string" ? breathLevel : "natural",
          ageGroup: speakerObj?.ageGroup,
          ageYears: speakerObj?.ageYears,
          conversationalMode: true,
        });
        turnBuffers.push(wavBuf);
      }

      const merged = await stitchWavsWithPause(turnBuffers, 150);
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("X-TTS-Engine", "ApsaraVox-VoxCPM2-Dialogue");
      res.setHeader("Cache-Control", "no-store");
      res.send(merged);
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Failed to synthesize 2-person dialogue via VoxCPM2.",
      });
    }
  });

  app.post("/api/khmer/conversationalize", (req, res) => {
    const {
      text,
      mode = "single",
      speakerAName = "Sota",
      speakerBName = "Sophon",
      emotion = "natural",
    } = req.body ?? {};
    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Input text is required." });
      return;
    }

    if (mode === "dialogue") {
      res.json({
        turns: localConversationalizeDialogue(
          text,
          String(speakerAName),
          String(speakerBName),
          String(emotion)
        ),
      });
      return;
    }

    res.json({ text: localConversationalizeSingle(text, String(emotion)) });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `ApsaraVox Studio (VoxCPM2 Auto-Bridge) running on http://0.0.0.0:${PORT}`
    );
  });
}

createApp();
