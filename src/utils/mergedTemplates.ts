import JSZip from "jszip";
import {
  EMOTION_MODES,
  VOICE_PRESETS,
  type ApsaraVoice,
  type StoryboardProject,
  type VoicePreset,
} from "../data/unifiedCatalog";
import { buildSrtFromScenes } from "./khmerUtils";

export function generateUnifiedManifestJson(
  voices: ApsaraVoice[],
  presets: Record<string, VoicePreset> = VOICE_PRESETS
): string {
  const payload = {
    name: "ApsaraVox Zero-API Emotional & Conversational Khmer Manifest",
    mode: "local-voxcpm2-conversational-cloning",
    apiKeyRequired: false,
    voxcpm2DefaultModel: "ravuthz/VoxCPM2-khmer",
    voxcpm2BaseModel: "openbmb/VoxCPM2",
    sampleRateHz: 48000,
    totalVoices: voices.length,
    presets,
    emotions: EMOTION_MODES,
    voices: voices.map((v) => ({
      id: v.id,
      name: v.name,
      language: v.language,
      gender: v.gender,
      category: v.category,
      format: v.format,
      filePath: v.filePath,
      refText: v.refText,
      recommendedPreset: v.recommendedPreset,
      khmerRole: v.khmerRole,
      ageGroup: v.ageGroup ?? "adult",
      ageYears: v.ageYears ?? null,
      ageLabel: v.ageLabel ?? "មនុស្សពេញវ័យ",
      conversationalPersona: v.conversationalPersona,
      conversationalSample: v.conversationalSample,
      ...(v.referenceVoiceName ? { referenceVoiceName: v.referenceVoiceName } : {}),
      ...(v.referenceFilePath ? { referenceFilePath: v.referenceFilePath } : {}),
      ...(v.referenceRefText ? { referenceRefText: v.referenceRefText } : {}),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function generateUnifiedVoicesCsv(voices: ApsaraVoice[]): string {
  const header = [
    "id",
    "name",
    "language",
    "gender",
    "age_group",
    "age_years",
    "category",
    "format",
    "filename",
    "recommended_preset",
    "khmer_role",
    "conversational_persona",
    "ref_text",
  ];
  const rows = voices.map((v) =>
    [
      v.id,
      v.name,
      v.language,
      v.gender,
      v.ageGroup ?? "adult",
      v.ageYears ? String(v.ageYears) : "",
      v.category,
      v.format,
      v.filePath,
      v.recommendedPreset,
      v.khmerRole.replace(/"/g, '""'),
      v.conversationalPersona.replace(/"/g, '""'),
      v.refText.replace(/"/g, '""'),
    ]
      .map((cell) => `"${cell}"`)
      .join(",")
  );
  return "\uFEFF" + [header.map((h) => `"${h}"`).join(","), ...rows].join("\r\n") + "\r\n";
}

export function generateUnifiedKhmerTtsPy(): string {
  return `"""Zero-API-Key Emotional & Conversational Khmer TTS Engine (VoxCPM2 48 kHz + 23 Apsara Voices)."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

ROOT_DIR = Path(__file__).resolve().parent.parent
MANIFEST_PATH = ROOT_DIR / "resources" / "unified_voices.json"
DEFAULT_MODEL = "ravuthz/VoxCPM2-khmer"

BREATH_HINTS = {
    "subtle": "light subtle natural breathing between clauses",
    "natural": "clearly audible natural human breathing, soft inhales before phrases",
    "expressive": "vivid audible breathing, emotional sighs, airy vocal breathiness and lifelike pauses",
}


def load_unified_manifest(path: Path = MANIFEST_PATH) -> dict[str, Any]:
    if not path.exists():
        return {"presets": {}, "emotions": {}, "voices": []}
    return json.loads(path.read_text(encoding="utf-8"))


def find_voice_entry(manifest: dict[str, Any], voice_name: str | None) -> dict[str, Any] | None:
    if not voice_name:
        return None
    target = voice_name.strip().lower()
    for voice in manifest.get("voices", []):
        if voice.get("name", "").lower() == target or str(voice.get("id", "")) == target:
            return voice
    return None


def prepare_conversational_khmer(text: str) -> str:
    """Translate inline breath/emotion tags into natural prosody pauses for VoxCPM2."""
    cleaned = re.sub(r"<(?:breath|sigh|cry|sob)>", " ... ", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"<(?:laugh|gasp)>", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\\|[^|]+\\|", "", cleaned)
    return re.sub(r"\\s{2,}", " ", cleaned).strip()


def split_khmer_sentences(text: str, max_chars: int = 160) -> list[str]:
    """Split Khmer/multilingual text into natural conversational breath clauses."""
    cleaned = re.sub(r"\\r\\n?", "\\n", text).strip()
    if not cleaned:
        return []

    raw_parts = re.split(r"(?:\\.{3,}|(?<=[។៕?!;\\n]))\\s*", cleaned)
    chunks: list[str] = []
    buffer = ""

    for part in raw_parts:
        part = part.strip()
        if not part:
            continue
        if len(part) > max_chars:
            if buffer:
                chunks.append(buffer)
                buffer = ""
            words = re.split(r"([\\s\\u200b]+)", part)
            sub = ""
            for token in words:
                if len(sub) + len(token) <= max_chars:
                    sub += token
                else:
                    if sub.strip():
                        chunks.append(sub.strip())
                    sub = token.strip()
                    while len(sub) > max_chars:
                        chunks.append(sub[:max_chars])
                        sub = sub[max_chars:]
            if sub.strip():
                chunks.append(sub.strip())
            continue

        candidate = f"{buffer} {part}".strip() if buffer else part
        if len(candidate) <= max_chars:
            buffer = candidate
        else:
            if buffer:
                chunks.append(buffer)
            buffer = part

    if buffer:
        chunks.append(buffer)
    return chunks


def trim_silence(audio: np.ndarray, sample_rate: int, threshold: float = 0.004, pad_ms: int = 75) -> np.ndarray:
    """Keep generous 75 ms breath tails so natural inhales and exhales are preserved."""
    if audio.size == 0:
        return audio
    mask = np.abs(audio) > threshold
    if not np.any(mask):
        return audio
    indices = np.where(mask)[0]
    pad = int(sample_rate * (pad_ms / 1000.0))
    return audio[max(0, int(indices[0]) - pad) : min(audio.shape[0], int(indices[-1]) + pad + 1)]


def apply_edge_fade(audio: np.ndarray, sample_rate: int, fade_ms: int = 8) -> np.ndarray:
    fade_samples = min(int(sample_rate * (fade_ms / 1000.0)), audio.shape[0] // 4)
    if fade_samples <= 1:
        return audio
    out = audio.copy()
    ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade_samples, dtype=np.float32)))
    out[:fade_samples] *= ramp
    out[-fade_samples:] *= ramp[::-1]
    return out


def load_voxcpm_model(
    model_id: str,
    device: str,
    optimize: bool,
    lora_path: str | None = None,
    lora_r: int = 32,
    lora_alpha: int = 16,
    fallback_cpu: bool = True,
):
    import torch
    from voxcpm import VoxCPM

    chosen_device = device
    if chosen_device == "auto" and torch.cuda.is_available():
        _free, total_bytes = torch.cuda.mem_get_info(0)
        total_gb = total_bytes / (1024**3)
        if total_gb < 7.2:
            print(
                f"[Notice] GPU VRAM is {total_gb:.1f} GB (< ~8 GB). Attempting load; use --device cpu --no-optimize or GGUF Q8_0 if OOM occurs.",
                file=sys.stderr,
            )

    kwargs: dict[str, Any] = {
        "load_denoiser": False,
        "device": chosen_device,
        "optimize": optimize,
    }
    if lora_path:
        from voxcpm.model.voxcpm import LoRAConfig
        kwargs["lora_config"] = LoRAConfig(enable_lm=True, enable_dit=True, r=lora_r, alpha=lora_alpha)
        kwargs["lora_weights_path"] = lora_path

    try:
        return VoxCPM.from_pretrained(model_id, **kwargs)
    except RuntimeError as exc:
        if fallback_cpu and "out of memory" in str(exc).lower() and chosen_device != "cpu":
            print("[Fallback] CUDA OOM. Reloading on CPU...", file=sys.stderr)
            torch.cuda.empty_cache()
            kwargs["device"] = "cpu"
            kwargs["optimize"] = False
            return VoxCPM.from_pretrained(model_id, **kwargs)
        raise


def synthesize_voxcpm_text(
    model: Any,
    text: str,
    style: str | None = None,
    reference_wav: str | None = None,
    prompt_wav: str | None = None,
    prompt_text: str | None = None,
    cfg_value: float = 1.85,
    inference_timesteps: int = 15,
    max_chars: int = 160,
    sentence_pause_ms: int = 135,
    do_trim: bool = True,
) -> tuple[np.ndarray, int]:
    sample_rate = getattr(getattr(model, "tts_model", None), "sample_rate", 48000)
    spoken_text = prepare_conversational_khmer(text)
    chunks = split_khmer_sentences(spoken_text, max_chars=max_chars)
    if not chunks:
        return np.zeros(int(sample_rate * 0.15), dtype=np.float32), sample_rate

    silence = np.zeros(int(sample_rate * (sentence_pause_ms / 1000.0)), dtype=np.float32)
    segments: list[np.ndarray] = []

    for idx, chunk in enumerate(chunks):
        rendered_text = f"({style.strip()}) {chunk}" if style and not chunk.lstrip().startswith("(") else chunk
        gen_kwargs: dict[str, Any] = {
            "text": rendered_text,
            "cfg_value": cfg_value,
            "inference_timesteps": inference_timesteps,
        }
        if reference_wav:
            gen_kwargs["reference_wav_path"] = reference_wav
        if prompt_wav and prompt_text:
            gen_kwargs["prompt_wav_path"] = prompt_wav
            gen_kwargs["prompt_text"] = prompt_text

        wav = np.asarray(model.generate(**gen_kwargs), dtype=np.float32).squeeze()
        if do_trim:
            wav = trim_silence(wav, sample_rate)
        wav = apply_edge_fade(wav, sample_rate)
        segments.append(wav)
        if idx < len(chunks) - 1 and silence.size > 0:
            segments.append(silence)

    return np.concatenate(segments), sample_rate


def resolve_voice_and_style(
    item: dict[str, Any],
    manifest: dict[str, Any],
    ref_dir: Path,
    default_preset: str | None,
    default_voice: str | None,
    default_emotion: str = "natural",
    default_breath: str = "natural",
    conversational: bool = True,
    cli_ref_wav: str | None = None,
    cli_prompt_wav: str | None = None,
    cli_prompt_text: str | None = None,
) -> dict[str, Any]:
    presets = manifest.get("presets", {})
    emotions = manifest.get("emotions", {})
    voice_name = item.get("voice") or default_voice
    voice_entry = find_voice_entry(manifest, voice_name)

    preset_key = item.get("preset") or (voice_entry.get("recommendedPreset") if voice_entry else None) or default_preset
    preset = presets.get(preset_key or "", {})

    emotion_key = item.get("emotion") or default_emotion
    emotion = emotions.get(emotion_key, {})
    breath_key = item.get("breath_level") or default_breath
    breath_hint = BREATH_HINTS.get(breath_key, BREATH_HINTS["natural"])

    base_style = item.get("style") if "style" in item else preset.get("style", "")
    persona = voice_entry.get("conversationalPersona", "") if voice_entry else ""
    emotion_tag = emotion.get("voxcpmTag", "")

    style_parts = [p for p in (emotion_tag, breath_hint, persona if conversational else "", base_style) if p]
    style = ", ".join(style_parts) if style_parts else None

    cfg_base = float(item.get("cfg_value") or preset.get("cfg_value", 1.85))
    cfg_value = round(cfg_base + float(emotion.get("cfgDelta", 0.0)), 2)
    steps = int(item.get("inference_timesteps") or preset.get("inference_timesteps", 15))
    pause_ms = int(item.get("pause_ms") or preset.get("sentence_pause_ms", 135))

    clone_mode = item.get("clone_mode", "continuation")
    prompt_wav = item.get("prompt_wav") or cli_prompt_wav
    prompt_text = item.get("prompt_text") or cli_prompt_text
    reference_wav = item.get("reference_wav") or cli_ref_wav

    if clone_mode != "style_only" and voice_entry and not (prompt_wav or reference_wav):
        ref_file = voice_entry.get("referenceFilePath") or voice_entry["filePath"]
        ref_text = voice_entry.get("referenceRefText") or voice_entry["refText"]
        candidate = ref_dir / ref_file
        if not candidate.exists() and ref_file != voice_entry["filePath"]:
            candidate = ref_dir / voice_entry["filePath"]
            ref_text = voice_entry["refText"]
        if candidate.exists():
            if clone_mode == "zeroshot":
                reference_wav = str(candidate)
            else:
                prompt_wav = str(candidate)
                prompt_text = ref_text
        else:
            print(
                f"[Style Fallback] Sample '{candidate}' not found locally; synthesizing with emotional preset '{preset_key}' + '{emotion_key}'.",
                file=sys.stderr,
            )

    return {
        "voice_name": voice_entry["name"] if voice_entry else (voice_name or "Custom"),
        "style": style,
        "cfg_value": cfg_value,
        "inference_timesteps": steps,
        "pause_ms": pause_ms,
        "prompt_wav": prompt_wav,
        "prompt_text": prompt_text,
        "reference_wav": reference_wav,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="ApsaraVox Zero-API Emotional Khmer TTS (VoxCPM2 + 23 Apsara Voices)")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--text", help="Khmer/multilingual text to speak")
    source.add_argument("--text-file", help="Path to UTF-8 text file")
    source.add_argument("--batch-json", help="Batch JSON file (scenes or lines)")
    source.add_argument("--dialogue-json", help="2-person dialogue JSON array [{voice, preset, emotion, text}, ...] merged into one WAV")
    source.add_argument("--generate-all-samples", action="store_true", help="Generate offline .wav samples into --reference-dir for all voices missing local files (5-18y & 60-100y)")
    source.add_argument("--clone-all-apsara", action="store_true", help="Auto-clone all 23 Apsara voices into --output-dir using each voice reference + refText")

    parser.add_argument("--text-override", default=None, help="Optional Khmer text to clone across all 23 Apsara voices with --clone-all-apsara")
    parser.add_argument("--voice", default="Sophon", help="Apsara voice profile name (e.g. Sophon, Sota, Maly)")
    parser.add_argument("--clone-mode", default="continuation", choices=["continuation", "zeroshot", "style_only"])
    parser.add_argument("--preset", default=None, help="VoxCPM2 preset (news_anchor, storyteller, short_reel, teacher, singing)")
    parser.add_argument("--emotion", default="natural", help="Emotion mode (natural, happy_laugh, sad_tearful, crying_sobbing, angry_intense, surprised_gasp, whisper_secret, empathetic_comfort, singing_sweet)")
    parser.add_argument("--breath-level", default="natural", choices=["subtle", "natural", "expressive"], help="Audible breathing intensity")
    parser.add_argument("--style", default=None, help="Explicit VoxCPM2 style description")
    parser.add_argument("--conversational", action="store_true", default=True, help="Enable natural conversational persona & emotional nuance")
    parser.add_argument("--reference-wav", default=None, help="Override zero-shot reference WAV/MP3")
    parser.add_argument("--prompt-wav", default=None, help="Override continuation prompt WAV/MP3")
    parser.add_argument("--prompt-text", default=None, help="Override transcript of --prompt-wav")

    parser.add_argument("--manifest", default=str(MANIFEST_PATH), help="Unified voices JSON manifest")
    parser.add_argument("--reference-dir", default="voices", help="Folder holding local Apsara .mp3/.wav samples")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Hugging Face model ID or local folder")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--no-optimize", action="store_true")
    parser.add_argument("--lora-path", default=None)
    parser.add_argument("--output", default="output.wav")
    parser.add_argument("--output-dir", default="tts_out")
    parser.add_argument("--max-chars", type=int, default=160)
    parser.add_argument("--sentence-pause-ms", type=int, default=135)
    parser.add_argument("--no-trim", action="store_true")
    args = parser.parse_args()

    manifest = load_unified_manifest(Path(args.manifest))
    ref_dir = Path(args.reference_dir)
    vox_model = load_voxcpm_model(args.model, args.device, not args.no_optimize, args.lora_path)

    if args.generate_all_samples:
        ref_dir.mkdir(parents=True, exist_ok=True)
        presets = manifest.get("presets", {})
        voices = manifest.get("voices", [])
        generated_count = 0
        for idx, v in enumerate(voices):
            out_file = ref_dir / v["filePath"]
            if out_file.exists() and out_file.stat().st_size > 0:
                continue
            preset = presets.get(v.get("recommendedPreset", "storyteller"), {})
            persona = v.get("conversationalPersona", "")
            style_parts = [p for p in (BREATH_HINTS["natural"], persona, preset.get("style", "")) if p]
            sample_text = v.get("refText") or v.get("conversationalSample") or ""
            ref_override = v.get("referenceFilePath")
            ref_candidate = (ref_dir / ref_override) if ref_override else None
            has_ref = bool(ref_candidate and ref_candidate.exists())
            wav, sr = synthesize_voxcpm_text(
                vox_model,
                sample_text,
                style=", ".join(style_parts) if style_parts else None,
                prompt_wav=str(ref_candidate) if has_ref else None,
                prompt_text=(v.get("referenceRefText") or sample_text) if has_ref else None,
                cfg_value=float(preset.get("cfg_value", 1.85)),
                inference_timesteps=int(preset.get("inference_timesteps", 15)),
                max_chars=args.max_chars,
                sentence_pause_ms=int(preset.get("sentence_pause_ms", 135)),
                do_trim=not args.no_trim,
            )
            out_file.parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(out_file), wav, sr)
            generated_count += 1
            print(f"[{idx + 1}/{len(voices)}] Generated {out_file} ({wav.shape[0] / sr:.2f}s @ {sr} Hz)")
        print(f"Offline sample generation complete: {generated_count} new file(s) written to {ref_dir}")
        return

    if args.clone_all_apsara:
        out_dir = Path(args.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        apsara_voices = [v for v in manifest.get("voices", []) if not v.get("ageGroup") or v.get("ageGroup") == "adult"]
        for idx, v in enumerate(apsara_voices):
            resolved = resolve_voice_and_style(
                {"voice": v["name"], "clone_mode": args.clone_mode},
                manifest,
                ref_dir,
                args.preset,
                v["name"],
                args.emotion,
                args.breath_level,
                args.conversational,
            )
            target_text = args.text_override or v.get("conversationalSample") or v.get("refText") or ""
            wav, sr = synthesize_voxcpm_text(
                vox_model,
                target_text,
                style=resolved["style"],
                reference_wav=resolved["reference_wav"],
                prompt_wav=resolved["prompt_wav"],
                prompt_text=resolved["prompt_text"],
                cfg_value=resolved["cfg_value"],
                inference_timesteps=resolved["inference_timesteps"],
                max_chars=args.max_chars,
                sentence_pause_ms=resolved["pause_ms"],
                do_trim=not args.no_trim,
            )
            out_wav = out_dir / f"cloned_{v['name']}.wav"
            sf.write(str(out_wav), wav, sr)
            print(f"[{idx + 1}/{len(apsara_voices)}] Cloned {out_wav.name} ({wav.shape[0] / sr:.2f}s @ {sr} Hz)")
        print(f"Auto-cloning complete: {len(apsara_voices)} Apsara voice WAVs written to {out_dir}")
        return

    if args.dialogue_json:
        turns = json.loads(Path(args.dialogue_json).read_text(encoding="utf-8"))
        sr = getattr(getattr(vox_model, "tts_model", None), "sample_rate", 48000)
        turn_gap = np.zeros(int(sr * 0.14), dtype=np.float32)
        segments: list[np.ndarray] = []
        for idx, turn in enumerate(turns):
            resolved = resolve_voice_and_style(
                turn, manifest, ref_dir, args.preset, args.voice, args.emotion, args.breath_level, args.conversational
            )
            wav, sr = synthesize_voxcpm_text(
                vox_model,
                turn["text"],
                style=resolved["style"],
                reference_wav=resolved["reference_wav"],
                prompt_wav=resolved["prompt_wav"],
                prompt_text=resolved["prompt_text"],
                cfg_value=resolved["cfg_value"],
                inference_timesteps=resolved["inference_timesteps"],
                max_chars=args.max_chars,
                sentence_pause_ms=resolved["pause_ms"],
                do_trim=not args.no_trim,
            )
            segments.append(wav)
            if idx < len(turns) - 1:
                segments.append(turn_gap)
        merged = np.concatenate(segments) if segments else np.zeros(int(sr * 0.2), dtype=np.float32)
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(out_path), merged, sr)
        print(f"Saved dialogue {out_path} ({merged.shape[0] / sr:.2f}s @ {sr} Hz)")
        return

    if args.batch_json:
        items = json.loads(Path(args.batch_json).read_text(encoding="utf-8"))
        out_dir = Path(args.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        results = []

        for idx, item in enumerate(items):
            item_id = item.get("id") or f"line_{idx + 1:03d}"
            if "clone_mode" not in item:
                item["clone_mode"] = args.clone_mode
            resolved = resolve_voice_and_style(
                item, manifest, ref_dir, args.preset, args.voice, args.emotion, args.breath_level, args.conversational, args.reference_wav, args.prompt_wav, args.prompt_text
            )
            out_wav = out_dir / f"{item_id}.wav"
            wav, sr = synthesize_voxcpm_text(
                vox_model,
                item["text"],
                style=resolved["style"],
                reference_wav=resolved["reference_wav"],
                prompt_wav=resolved["prompt_wav"],
                prompt_text=resolved["prompt_text"],
                cfg_value=resolved["cfg_value"],
                inference_timesteps=resolved["inference_timesteps"],
                max_chars=args.max_chars,
                sentence_pause_ms=resolved["pause_ms"],
                do_trim=not args.no_trim,
            )
            sf.write(str(out_wav), wav, sr)
            dur = round(float(wav.shape[0]) / float(sr), 3)
            print(f"[{idx + 1}/{len(items)}] {out_wav.name} ({dur:.2f}s) | voice={resolved['voice_name']}")
            results.append({
                "id": item_id,
                "voice": resolved["voice_name"],
                "wav_path": str(out_wav),
                "sample_rate": sr,
                "duration_sec": dur,
                "text": item["text"],
            })

        (out_dir / "audio_manifest.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Batch complete: {len(results)} WAV files written to {out_dir}")
        return

    text = args.text if args.text is not None else Path(args.text_file).read_text(encoding="utf-8")
    resolved = resolve_voice_and_style(
        {"clone_mode": args.clone_mode, **({"style": args.style} if args.style else {})},
        manifest,
        ref_dir,
        args.preset,
        args.voice,
        args.emotion,
        args.breath_level,
        args.conversational,
        args.reference_wav,
        args.prompt_wav,
        args.prompt_text,
    )
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    wav, sr = synthesize_voxcpm_text(
        vox_model,
        text,
        style=resolved["style"],
        reference_wav=resolved["reference_wav"],
        prompt_wav=resolved["prompt_wav"],
        prompt_text=resolved["prompt_text"],
        cfg_value=resolved["cfg_value"],
        inference_timesteps=resolved["inference_timesteps"],
        max_chars=args.max_chars,
        sentence_pause_ms=args.sentence_pause_ms,
        do_trim=not args.no_trim,
    )
    sf.write(str(out_path), wav, sr)
    print(f"Saved {out_path} ({wav.shape[0] / sr:.2f}s @ {sr} Hz) using '{resolved['voice_name']}'")


if __name__ == "__main__":
    main()
`;
}

export function generateUnifiedVideoPipelinePy(): string {
  return `"""Zero-API-Key Emotional & Conversational Khmer Video Pipeline (VoxCPM2 + 23 Apsara Profiles + FFmpeg + SRT)."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
SCRIPT_DIR = Path(__file__).resolve().parent


def clean_subtitle_text(text: str) -> str:
    cleaned = re.sub(r"<(?:breath|laugh|gasp|sigh|cry|sob)>", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"\\|[^|]+\\|", "", cleaned)
    return re.sub(r"\\s{2,}", " ", cleaned).strip()


def run_cmd(cmd: list[str], dry_run: bool = False) -> None:
    if dry_run:
        print("[DRY-RUN]", " ".join(cmd))
        return
    result = subprocess.run(cmd, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"Command failed ({result.returncode}): {' '.join(cmd)}")


def format_srt_time(seconds: float) -> str:
    total_ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def parse_resolution(value: str) -> tuple[int, int]:
    parts = value.lower().split("x")
    if len(parts) != 2:
        raise ValueError(f"Invalid resolution '{value}'. Expected WxH.")
    return int(parts[0]), int(parts[1])


def generate_batch_audio(storyboard: dict[str, Any], storyboard_dir: Path, audio_dir: Path, args: argparse.Namespace) -> list[dict[str, Any]]:
    batch_items = []
    for idx, scene in enumerate(storyboard["scenes"]):
        scene_id = scene.get("id") or f"scene_{idx + 1:02d}"
        batch_items.append({
            "id": scene_id,
            "text": scene["text"],
            "voice": scene.get("voice") or storyboard.get("default_voice", "Sophon"),
            "preset": scene.get("preset") or storyboard.get("default_preset", "storyteller"),
            "emotion": scene.get("emotion", "natural"),
            "breath_level": scene.get("breath_level", "natural"),
            "clone_mode": scene.get("clone_mode", "continuation"),
            "pause_ms": scene.get("pause_ms", 150),
            **({"style": scene["customStyle"]} if scene.get("customStyle") else {}),
        })

    audio_dir.mkdir(parents=True, exist_ok=True)
    batch_json_path = audio_dir / "batch_tts.json"
    batch_json_path.write_text(json.dumps(batch_items, ensure_ascii=False, indent=2), encoding="utf-8")

    manifest_arg = storyboard.get("voices_manifest", "resources/unified_voices.json")
    manifest_path = Path(manifest_arg)
    if not manifest_path.is_absolute():
        manifest_path = (storyboard_dir.parent / manifest_path).resolve()

    ref_dir_arg = storyboard.get("reference_dir", "voices")
    ref_dir = Path(ref_dir_arg)
    if not ref_dir.is_absolute():
        ref_dir = (storyboard_dir.parent / ref_dir).resolve()

    device = args.device if args.device != "auto" else storyboard.get("device", "auto")

    cmd = [
        sys.executable,
        str(SCRIPT_DIR / "khmer_tts.py"),
        "--batch-json", str(batch_json_path),
        "--output-dir", str(audio_dir),
        "--manifest", str(manifest_path),
        "--reference-dir", str(ref_dir),
        "--model", args.model or storyboard.get("model", "ravuthz/VoxCPM2-khmer"),
        "--device", device,
        "--conversational",
    ]
    if args.no_optimize or device == "cpu":
        cmd.append("--no-optimize")

    run_cmd(cmd, dry_run=args.dry_run)
    if args.dry_run:
        return [{"id": x["id"], "wav_path": str(audio_dir / f"{x['id']}.wav"), "duration_sec": 3.0, "text": x["text"]} for x in batch_items]
    return json.loads((audio_dir / "audio_manifest.json").read_text(encoding="utf-8"))


def render_scene_clip(
    scene: dict[str, Any],
    wav_path: Path,
    audio_dur: float,
    out_clip: Path,
    storyboard_dir: Path,
    width: int,
    height: int,
    fps: int,
    dry_run: bool = False,
) -> float:
    pause_sec = float(scene.get("pause_ms", 180)) / 1000.0
    total_dur = round(audio_dur + pause_sec, 3)

    media_rel = scene.get("media", "")
    media_path = Path(media_rel)
    if media_rel and not media_path.is_absolute():
        media_path = (storyboard_dir / media_path).resolve()

    if media_path.suffix.lower() in IMAGE_EXTS:
        video_candidate = media_path.with_suffix(".mp4")
        if video_candidate.exists():
            media_path = video_candidate

    if not dry_run and (not media_rel or not media_path.exists()):
        raise FileNotFoundError(f"Scene '{scene.get('id', '?')}' media not found: {media_path}")

    scale_pad = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p"
    )

    cmd = ["ffmpeg", "-y"]
    ext = media_path.suffix.lower() if media_rel else ""

    if ext in IMAGE_EXTS or not ext:
        cmd.extend(["-loop", "1", "-t", f"{total_dur:.3f}", "-i", str(media_path)])
        if scene.get("ken_burns"):
            frames = max(1, int(round(total_dur * fps)))
            vf = (
                f"scale={int(width * 1.15)}:{int(height * 1.15)}:force_original_aspect_ratio=increase,"
                f"crop={int(width * 1.15)}:{int(height * 1.15)},"
                f"zoompan=z='min(zoom+0.0008,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
                f"d={frames}:s={width}x{height}:fps={fps},format=yuv420p"
            )
        else:
            vf = f"fps={fps},{scale_pad}"
    elif ext in VIDEO_EXTS:
        cmd.extend(["-stream_loop", "-1", "-t", f"{total_dur:.3f}", "-i", str(media_path)])
        vf = f"fps={fps},{scale_pad}"
    else:
        raise ValueError(f"Unsupported media extension '{ext}'")

    cmd.extend(["-i", str(wav_path)])
    af = f"apad=whole_dur={total_dur:.3f},aformat=sample_rates=48000:channel_layouts=stereo"
    cmd.extend([
        "-map", "0:v:0", "-map", "1:a:0",
        "-vf", vf, "-af", af,
        "-c:v", "libx264", "-preset", "medium", "-crf", "19",
        "-c:a", "aac", "-b:a", "192k", "-shortest", str(out_clip),
    ])
    run_cmd(cmd, dry_run=dry_run)
    return total_dur


def assemble_video(args: argparse.Namespace) -> None:
    if not args.dry_run:
        for binary in ("ffmpeg", "ffprobe"):
            if not shutil.which(binary):
                raise EnvironmentError(f"Required binary '{binary}' not found on PATH.")

    storyboard_path = Path(args.storyboard).resolve()
    storyboard = json.loads(storyboard_path.read_text(encoding="utf-8"))
    storyboard_dir = storyboard_path.parent
    out_dir = Path(args.output_dir).resolve()
    audio_dir = out_dir / "audio"
    clips_dir = out_dir / "clips"
    out_dir.mkdir(parents=True, exist_ok=True)
    clips_dir.mkdir(parents=True, exist_ok=True)

    width, height = parse_resolution(storyboard.get("resolution", "1920x1080"))
    fps = int(storyboard.get("fps", 30))
    manifest = generate_batch_audio(storyboard, storyboard_dir, audio_dir, args)

    clip_paths: list[Path] = []
    srt_entries: list[tuple[float, float, str]] = []
    cursor = 0.0

    for scene, audio_info in zip(storyboard["scenes"], manifest):
        scene_id = audio_info["id"]
        wav_path = Path(audio_info["wav_path"])
        audio_dur = float(audio_info["duration_sec"])
        clip_path = clips_dir / f"{scene_id}.mp4"
        scene_dur = render_scene_clip(scene, wav_path, audio_dur, clip_path, storyboard_dir, width, height, fps, args.dry_run)
        clip_paths.append(clip_path)
        srt_entries.append((cursor, cursor + audio_dur, clean_subtitle_text(scene["text"])))
        cursor += scene_dur

    srt_path = out_dir / "subtitles.srt"
    srt_blocks = [f"{i}\\n{format_srt_time(s)} --> {format_srt_time(e)}\\n{t.strip()}\\n" for i, (s, e, t) in enumerate(srt_entries, 1)]
    srt_path.write_text("\\n".join(srt_blocks), encoding="utf-8")

    concat_list_path = out_dir / "concat_list.txt"
    concat_list_path.write_text("\\n".join(f"file '{p.as_posix()}'" for p in clip_paths) + "\\n", encoding="utf-8")

    final_path = out_dir / "final_video.mp4"
    run_cmd(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list_path), "-c", "copy", str(final_path)], dry_run=args.dry_run)
    print(f"Done! Video: {final_path} | Subtitles: {srt_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ApsaraVox Zero-API Conversational Video Pipeline")
    parser.add_argument("--storyboard", required=True)
    parser.add_argument("--output-dir", default="build_video")
    parser.add_argument("--model", default=None)
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--no-optimize", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    assemble_video(parser.parse_args())
`;
}

export function generateLowVramGuideMd(): string {
  return `# Low-VRAM (4 GB GPU) & CPU Optimization Guide (Zero API Cost)

Standard PyTorch \`ravuthz/VoxCPM2-khmer\` / \`openbmb/VoxCPM2\` (2B parameters) typically uses ~8 GB VRAM.
If your GPU has **4 GB VRAM** (e.g., RTX 3050 Laptop) or no GPU:

## Option 1: CPU Mode in Python (\`voxcpm\`)
Pass \`--device cpu --no-optimize\` to \`scripts/khmer_tts.py\` or \`scripts/video_pipeline.py\`.
Uses system RAM (~6-8 GB RAM) with zero VRAM limits and zero API keys.

## Option 2: Quantized GGUF via \`llama.cpp-omni\` (Recommended for 4 GB VRAM)
Using GGUF \`Q8_0\` (~1.6 GB BaseLM) + \`F16\` Acoustic weights fits inside 4 GB VRAM:

\`\`\`powershell
git clone https://github.com/tc-mb/llama.cpp-omni.git
cd llama.cpp-omni
cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
cmake --build build --target voxcpm2-cli --config Release -j
huggingface-cli download ggml-org/VoxCPM2-GGUF --local-dir .\\models\\voxcpm2-gguf
.\\build\\bin\\Release\\voxcpm2-cli --baselm .\\models\\voxcpm2-gguf\\VoxCPM2-BaseLM-Q8_0.gguf --acoustic .\\models\\voxcpm2-gguf\\VoxCPM2-Acoustic-F16.gguf --prompt "(Warm conversational Cambodian voice, audible soft breaths) សួស្តី! ថ្ងៃនេះសុខសប្បាយជាទេ?" --output output.wav
\`\`\`
`;
}

export function generateUnifiedReadmeMd(): string {
  return `# ApsaraVox Zero-API Emotional & Conversational Khmer TTS Kit (VoxCPM2 + 47 Voices: 5y–100y + Singing)

កញ្ចប់បញ្ចូលគ្នាដោយ **មិនប្រើ API Key (0 API Cost ១០០%)** រវាង **VoxCPM2** (48 kHz Local TTS & FFmpeg Video Pipeline) និង **បញ្ជីសំឡេងសរុប ៤៧** (Apsara ២៣ + ក្មេង ៥–១៨ ឆ្នាំ ៨ + មនុស្សចាស់ ៦០–១០០ ឆ្នាំ ៨ + ច្រៀងចំរៀង ពិរោះ ស្រទន់ ផ្អែមល្ហែម ៨) ដែលអាចសម្តែងអារម្មណ៍ និងច្រៀងចំរៀងខ្មែរដូចមនុស្សពិតៗ៖ **សើចសប្បាយ សោកសៅ យំខ្សឹកខ្សួល ខឹង ភ្ញាក់ផ្អើល ខ្សឹប លួងលោម ច្រៀងផ្អែមល្ហែម** និង **មានសំឡេងខ្យល់ដង្ហើមធម្មជាតិ**។

## ១. រចនាសម្ព័ន្ធឯកសារបញ្ចូលគ្នា
- \`voices/\` — **ឯកសារសំឡេងគំរូ (\`.mp3\` / \`.wav\`)** រួមទាំងសំឡេងដើម Apsara ២៣ សំឡេងគំរូក្មេង ៥–១៨ ឆ្នាំ មនុស្សចាស់ ៦០–១០០ ឆ្នាំ និងសំឡេងច្រៀង ៨
- \`scripts/khmer_tts.py\` — បម្លែងអក្សរខ្មែរទៅជា WAV 48 kHz ជាមួយ \`--emotion\`, \`--breath-level\`, \`--conversational\` និង \`--dialogue-json\`
- \`scripts/video_pipeline.py\` — ផ្គុំរូបភាព/វីដេអូ + សំឡេង + Subtitle \`.srt\` ដោយស្វ័យប្រវត្តិជាមួយ FFmpeg
- \`resources/unified_voices.json\` — បញ្ជីសំឡេងទាំង ៤៧ (៥–១០០ ឆ្នាំ + ច្រៀង ៨) + Preset ទាំង ៥ + ទម្រង់អារម្មណ៍ទាំង ៩

## ២. ឧទាហរណ៍ការប្រើប្រាស់ (ឥតគិតថ្លៃ API ១០០%)
### A. សំឡេងសើចសប្បាយ សោកសៅ យំ ឬខឹង មានខ្យល់ដង្ហើម
\`\`\`bash
pip install voxcpm soundfile numpy torch
python scripts/khmer_tts.py --voice Sota --emotion crying_sobbing --breath-level expressive --text "ហ៊ឹម... ខ្ញុំពិតជាពិបាកចិត្តណាស់..." --output sota_cry.wav
\`\`\`

### B. បង្កើតការសន្ទនា ២ នាក់ឆ្លើយឆ្លងគ្នា (Dialogue Mode)
\`\`\`bash
python scripts/khmer_tts.py --dialogue-json examples/dialogue.json --breath-level natural --output conversation.wav
\`\`\`

### C. បង្កើតសំឡេងគំរូក្មេង ៥–១៨ ឆ្នាំ និងមនុស្សចាស់ ៦០–១០០ ឆ្នាំទាំងអស់ (Offline គ្មានកំណត់កូតា)
\`\`\`bash
python scripts/khmer_tts.py --generate-all-samples --reference-dir voices
\`\`\`

### D. Auto-Clone តាម Apsara TTS ២៣ សំឡេងដោយស្វ័យប្រវត្តិ
\`\`\`bash
python scripts/khmer_tts.py --clone-all-apsara --emotion natural --output-dir cloned_out
\`\`\`
`;
}

export async function buildMergedZipBlob(
  voices: ApsaraVoice[],
  storyboard: StoryboardProject,
  clonedSamples?: Record<string, string>
): Promise<Blob> {
  const zip = new JSZip();
  zip.file("README.md", generateUnifiedReadmeMd());
  zip.file("scripts/khmer_tts.py", generateUnifiedKhmerTtsPy());
  zip.file("scripts/video_pipeline.py", generateUnifiedVideoPipelinePy());
  zip.file("resources/unified_voices.json", generateUnifiedManifestJson(voices));
  zip.file("resources/voices.csv", generateUnifiedVoicesCsv(voices));
  zip.file("resources/voice_presets.json", JSON.stringify(VOICE_PRESETS, null, 2));
  zip.file("references/low_vram_gguf_guide.md", generateLowVramGuideMd());

  const cleanStoryboard = {
    ...storyboard,
    scenes: storyboard.scenes.map(
      ({
        localMediaUrl: _m,
        localMediaType: _t,
        localAudioUrl: _a,
        measuredDurationSec: _d,
        ...rest
      }) => rest
    ),
  };
  zip.file("examples/storyboard.json", JSON.stringify(cleanStoryboard, null, 2));
  zip.file("examples/subtitles.srt", buildSrtFromScenes(storyboard.scenes));
  zip.file(
    "examples/dialogue.json",
    JSON.stringify(
      [
        {
          voice: "Sota",
          preset: "storyteller",
          emotion: "sad_tearful",
          breath_level: "expressive",
          text: "ហ៊ឹម... បងសុផុន! <breath> ថ្ងៃនេះខ្ញុំហត់នឿយ ហើយពិបាកចិត្តខ្លាំងណាស់...",
        },
        {
          voice: "Sophon",
          preset: "teacher",
          emotion: "empathetic_comfort",
          breath_level: "natural",
          text: "កុំយំអីសុតា... <breath> បងនៅទីនេះស្តាប់អូនគ្រប់យ៉ាង តោះនិយាយប្រាប់បងមកណា៎។",
        },
        {
          voice: "Sota",
          preset: "short_reel",
          emotion: "happy_laugh",
          breath_level: "natural",
          text: "ចាស អរគុណបងសុផុន! <laugh> <breath> បានបងជួយលួងលោមអ៊ីចឹង ខ្ញុំធូរចិត្តច្រើនណាស់!",
        },
      ],
      null,
      2
    )
  );

  await Promise.all(
    voices.map(async (voice) => {
      if (!voice.sampleUrl) return;
      try {
        const res = await fetch(voice.sampleUrl);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) {
          zip.file(`voices/${voice.filePath}`, buf);
        }
      } catch {
        // Skip individual file fetch failures gracefully so the ZIP still exports
      }
    })
  );

  if (clonedSamples) {
    await Promise.all(
      Object.entries(clonedSamples).map(async ([voiceName, url]) => {
        if (!url) return;
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 0) {
            const safe = voiceName
              .replace(/\s*\([^)]*\)/g, "")
              .trim()
              .replace(/[^a-zA-Z0-9._-]/g, "_");
            zip.file(`cloned_samples/${safe}.wav`, buf);
          }
        } catch {
          // Skip individual cloned file failures gracefully
        }
      })
    );
  }

  return zip.generateAsync({ type: "blob" });
}
