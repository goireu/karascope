from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

from support import run_cli, sine_samples, write_wav

from karascope_chart.audio import inspect_wav
from karascope_chart.errors import BackendError, VoiceStemError
from karascope_chart.logging_utils import Progress
from karascope_chart.separation import (
    cache_key_for,
    purge_cache,
    select_device,
    separate_voice,
)


class _CaptureStream:
    def __init__(self) -> None:
        self.lines: list[str] = []

    def write(self, text: str) -> int:
        self.lines.append(text)
        return len(text)

    def flush(self) -> None:
        pass


class SeparationTests(unittest.TestCase):
    def test_simulated_produces_voice_stem_and_reuses_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.6))
            cache = root / "cache"
            out = root / "out"
            first = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=cache,
                use_cache=True,
                segment_seconds=0.25,
                output_dir=out,
            )
            self.assertFalse(first.cache_hit)
            self.assertEqual(first.engine, "simulated")
            self.assertTrue(first.stem_path.is_file())
            self.assertGreater(first.voice_rms, 0.1)
            self.assertTrue(str(first.stem_path).startswith(str(cache / "voice")))
            info = inspect_wav(first.stem_path)
            self.assertAlmostEqual(info.duration, 0.6, places=2)

            mtime_before = first.stem_path.stat().st_mtime_ns
            second = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=cache,
                use_cache=True,
                segment_seconds=0.25,
                output_dir=out,
            )
            self.assertTrue(second.cache_hit)
            self.assertEqual(second.stem_path, first.stem_path)
            self.assertEqual(second.stem_path.stat().st_mtime_ns, mtime_before)

    def test_cache_is_invalidated_when_file_or_options_change(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4, amplitude=0.4))
            cache = root / "cache"
            out = root / "out"
            kwargs = dict(
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=cache,
                use_cache=True,
                segment_seconds=0.2,
                output_dir=out,
            )
            first = separate_voice(audio, **kwargs)
            self.assertFalse(first.cache_hit)
            # Changement d'option : la clé et le chemin changent.
            changed_option = separate_voice(audio, **{**kwargs, "segment_seconds": 0.3})
            self.assertFalse(changed_option.cache_hit)
            self.assertNotEqual(changed_option.cache_key, first.cache_key)
            # Changement du contenu du fichier : nouvelle clé.
            write_wav(audio, sine_samples(440, 0.4, amplitude=0.45))
            changed_file = separate_voice(audio, **kwargs)
            self.assertFalse(changed_file.cache_hit)
            self.assertNotEqual(changed_file.cache_key, first.cache_key)
            self.assertNotEqual(changed_file.stem_path, first.stem_path)

    def test_cache_key_changes_with_separation_options(self) -> None:
        base = cache_key_for("abc", engine="simulated", model="htdemucs", device_requested="cpu", segment_seconds=10)
        self.assertNotEqual(
            base,
            cache_key_for("abc", engine="simulated", model="htdemucs", device_requested="gpu", segment_seconds=10),
        )
        self.assertNotEqual(
            base,
            cache_key_for("abc", engine="simulated", model="htdemucs", device_requested="cpu", segment_seconds=5),
        )

    def test_purge_cache_removes_entries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            cache = root / "cache"
            out = root / "out"
            result = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=cache,
                use_cache=True,
                segment_seconds=0.2,
                output_dir=out,
            )
            self.assertTrue(result.stem_path.exists())
            freed = purge_cache(cache)
            # voix + instrumental + métadonnées JSON
            self.assertEqual(freed["files"], 3)
            self.assertFalse(result.stem_path.exists())
            self.assertIsNotNone(result.instrumental_path)
            self.assertFalse(Path(result.instrumental_path).exists())

    def test_gpu_used_when_available(self) -> None:
        device, warnings, message = select_device("gpu", gpu_probe=lambda: True)
        self.assertEqual(device, "gpu")
        self.assertEqual(warnings, [])
        self.assertIsNone(message)
        device, warnings, message = select_device("auto", gpu_probe=lambda: True)
        self.assertEqual(device, "gpu")

    def test_gpu_falls_back_to_cpu_with_explanation_without_crash(self) -> None:
        device, warnings, message = select_device("gpu", gpu_probe=lambda: False)
        self.assertEqual(device, "cpu")
        self.assertTrue(any("repli sur le CPU" in w for w in warnings))
        self.assertIn("repli sur le CPU", message)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            result = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="gpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
                gpu_probe=lambda: False,
            )
            self.assertEqual(result.device_used, "cpu")
            self.assertTrue(any("repli sur le CPU" in w for w in result.warnings))
            self.assertTrue(result.stem_path.is_file())

    def test_gpu_is_recorded_when_probe_reports_available(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            result = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="gpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
                gpu_probe=lambda: True,
            )
            self.assertEqual(result.device_used, "gpu")
            self.assertEqual(result.device_requested, "gpu")
            meta = json.loads((root / "out" / "voice_stem.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["deviceUsed"], "gpu")

    def test_long_file_progress_by_segments_without_loading_everything(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "long.wav"
            write_wav(audio, sine_samples(330, 2.0, sample_rate=8000), sample_rate=8000)
            stream = _CaptureStream()
            progress = Progress(total=1, stream=stream)
            result = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.5,
                output_dir=root / "out",
                progress=progress,
            )
            text = "".join(stream.lines)
            self.assertEqual(result.segments, 4)
            self.assertEqual(text.count("Séparation segment"), 4)
            self.assertIn("Séparation segment 1/4", text)
            self.assertIn("Séparation segment 4/4", text)
            metadata = result.metadata
            self.assertLessEqual(metadata["maxSegmentSamples"], 0.5 * 8000 + 1)

    def test_silent_or_negligible_stem_raises_explicit_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for label, amplitude in (("silence", 0.0), ("faible", 0.0005)):
                with self.subTest(label=label):
                    audio = root / f"{label}.wav"
                    write_wav(audio, sine_samples(440, 0.4, amplitude=amplitude))
                    with self.assertRaises(VoiceStemError) as context:
                        separate_voice(
                            audio,
                            mode="simulated",
                            model="htdemucs",
                            device="cpu",
                            stem_path=None,
                            cache_dir=root / "cache",
                            use_cache=False,
                            segment_seconds=0.2,
                            output_dir=root / f"out-{label}",
                        )
                    message = str(context.exception)
                    self.assertIn("absent ou négligeable", message)
                    self.assertIn("autre enregistrement", message)

    def test_provided_stem_and_none_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            stem = root / "voix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            write_wav(stem, sine_samples(440, 0.3, amplitude=0.4))
            provided = separate_voice(
                audio,
                mode="provided",
                model="htdemucs",
                device="auto",
                stem_path=stem,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.2,
                output_dir=root / "out",
            )
            self.assertEqual(provided.engine, "provided")
            self.assertEqual(provided.stem_path, stem)
            none = separate_voice(
                audio,
                mode="none",
                model="htdemucs",
                device="auto",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.2,
                output_dir=root / "out2",
            )
            self.assertEqual(none.engine, "none")
            self.assertEqual(none.stem_path, audio)

    def test_explicit_demucs_without_installation_fails_explicitly(self) -> None:
        if __import__("importlib").util.find_spec("demucs") is not None:
            self.skipTest("Demucs est installé dans cet environnement")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.2))
            with self.assertRaises(BackendError) as context:
                separate_voice(
                    audio,
                    mode="demucs",
                    model="htdemucs",
                    device="cpu",
                    stem_path=None,
                    cache_dir=root / "cache",
                    use_cache=False,
                    segment_seconds=0.2,
                    output_dir=root / "out",
                )
            self.assertIn("Demucs n'est pas installé", str(context.exception))


    def _fake_demucs_runner(self, calls: list[dict], *, silent_voice: bool = False, omit_vocals: bool = False, fail: bool = False):
        def runner(audio_path, *, model, device, stems_dir, progress=None):
            calls.append({"audio": str(audio_path), "model": model, "device": device, "stemsDir": str(stems_dir), "progress": progress})
            if fail:
                raise RuntimeError("poids htdemucs introuvables hors ligne")
            stems_dir.mkdir(parents=True, exist_ok=True)
            produced = {}
            if not omit_vocals:
                vocals = stems_dir / "vocals.wav"
                write_wav(vocals, sine_samples(440, 0.4, amplitude=0.0 if silent_voice else 0.45))
                produced["vocals"] = vocals
            for index, name in enumerate(("drums", "bass", "other")):
                stem = stems_dir / f"{name}.wav"
                write_wav(stem, sine_samples(110 + index * 37, 0.4, amplitude=0.1))
                produced[name] = stem
            return produced
        return runner

    def test_real_demucs_adapter_writes_all_stems_and_uses_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            calls: list[dict] = []
            runner = self._fake_demucs_runner(calls)
            kwargs = dict(
                mode="demucs",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.25,
                output_dir=root / "out",
                demucs_probe=lambda: True,
                demucs_runner=runner,
            )
            first = separate_voice(audio, **kwargs)
            self.assertEqual(first.engine, "demucs")
            self.assertFalse(first.cache_hit)
            self.assertFalse(first.fallback)
            self.assertIsNone(first.fallback_reason)
            self.assertTrue(first.stem_path.is_file())
            self.assertEqual(set(first.stems), {"vocals", "drums", "bass", "other", "instrumental"})
            for path in first.stems.values():
                self.assertTrue(Path(path).is_file(), path)
            self.assertIsNotNone(first.stems_dir)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0]["model"], "htdemucs")
            self.assertEqual(calls[0]["device"], "cpu")
            meta = json.loads((root / "cache" / "voice" / f"{first.cache_key}.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["engine"], "demucs")
            self.assertEqual(meta["stemFiles"]["vocals"], "vocals.wav")

            second = separate_voice(audio, **kwargs)
            self.assertTrue(second.cache_hit)
            self.assertEqual(len(calls), 1)
            self.assertEqual(set(second.stems), {"vocals", "drums", "bass", "other", "instrumental"})
            # Invalidation si les options changent (device demandé).
            third = separate_voice(audio, **{**kwargs, "device": "gpu"})
            self.assertFalse(third.cache_hit)
            self.assertEqual(len(calls), 2)

    def test_auto_mode_uses_real_demucs_when_available_and_simulated_fallback_is_explicit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            calls: list[dict] = []
            real = separate_voice(
                audio,
                mode="auto",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache-real",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out-real",
                demucs_probe=lambda: True,
                demucs_runner=self._fake_demucs_runner(calls),
            )
            self.assertEqual(real.engine, "demucs")
            self.assertFalse(real.fallback)
            self.assertEqual(len(calls), 1)

            stream = _CaptureStream()
            progress = Progress(total=1, stream=stream)
            fallback = separate_voice(
                audio,
                mode="auto",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache-sim",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out-sim",
                progress=progress,
                demucs_probe=lambda: False,
            )
            self.assertEqual(fallback.engine, "simulated")
            self.assertTrue(fallback.fallback)
            self.assertIn("simulé", fallback.fallback_reason or "")
            self.assertTrue(any("pas de séparation neuronale" in warning for warning in fallback.warnings))
            self.assertIn("backend simulé", "".join(stream.lines))
            meta = json.loads((root / "out-sim" / "voice_stem.json").read_text(encoding="utf-8"))
            self.assertTrue(meta["fallback"])
            self.assertEqual(meta["engine"], "simulated")

    def test_mps_device_detection_and_fallback_cpu_are_logged(self) -> None:
        device, warnings, _ = select_device("mps", gpu_probe=lambda: False, mps_probe=lambda: True)
        self.assertEqual(device, "mps")
        self.assertEqual(warnings, [])
        auto_device, _, _ = select_device("auto", gpu_probe=lambda: False, mps_probe=lambda: True)
        self.assertEqual(auto_device, "mps")
        fallen, warnings, message = select_device("mps", gpu_probe=lambda: False, mps_probe=lambda: False)
        self.assertEqual(fallen, "cpu")
        self.assertTrue(any("repli sur le CPU" in warning for warning in warnings))
        self.assertIn("MPS", message)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            calls: list[dict] = []
            result = separate_voice(
                audio,
                mode="demucs",
                model="htdemucs",
                device="mps",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
                demucs_probe=lambda: True,
                demucs_runner=self._fake_demucs_runner(calls),
                gpu_probe=lambda: False,
                mps_probe=lambda: True,
            )
            self.assertEqual(result.device_used, "mps")
            self.assertEqual(calls[0]["device"], "mps")
            meta = json.loads((root / "out" / "voice_stem.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["deviceUsed"], "mps")

    def test_real_demucs_failures_are_explicit_french_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            base = dict(
                mode="demucs",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                demucs_probe=lambda: True,
            )
            calls: list[dict] = []
            with self.subTest(case="silent"):
                with self.assertRaises(VoiceStemError) as context:
                    separate_voice(
                        audio,
                        output_dir=root / "out-silent",
                        demucs_runner=self._fake_demucs_runner(calls, silent_voice=True),
                        **base,
                    )
                self.assertIn("absent ou négligeable", str(context.exception))
            with self.subTest(case="missing-vocals"):
                with self.assertRaises(BackendError) as context:
                    separate_voice(
                        audio,
                        output_dir=root / "out-missing",
                        demucs_runner=self._fake_demucs_runner(calls, omit_vocals=True),
                        **base,
                    )
                self.assertIn("aucun stem voix", str(context.exception))
            with self.subTest(case="weights-or-crash"):
                with self.assertRaises(BackendError) as context:
                    separate_voice(
                        audio,
                        output_dir=root / "out-fail",
                        demucs_runner=self._fake_demucs_runner(calls, fail=True),
                        **base,
                    )
                message = str(context.exception)
                self.assertIn("Échec de Demucs", message)
                self.assertIn("poids", message)
                self.assertIn("htdemucs", message)

    def test_real_demucs_without_cache_writes_stems_directory_and_purge_removes_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.3))
            calls: list[dict] = []
            result = separate_voice(
                audio,
                mode="demucs",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
                demucs_probe=lambda: True,
                demucs_runner=self._fake_demucs_runner(calls),
            )
            self.assertEqual(result.stem_path, root / "out" / "voice_stem.wav")
            self.assertEqual(result.stems_dir, root / "out" / "stems")
            self.assertTrue((root / "out" / "stems" / "drums.wav").is_file())
            cached = separate_voice(
                audio,
                mode="demucs",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.2,
                output_dir=root / "out2",
                demucs_probe=lambda: True,
                demucs_runner=self._fake_demucs_runner(calls),
            )
            freed = purge_cache(root / "cache")
            self.assertGreaterEqual(freed["files"], 5)
            self.assertFalse(cached.stem_path.exists())
            self.assertFalse(Path(cached.stems["drums"]).exists())

    def test_cli_separation_and_auto_fallback_logged(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            cache = root / "cache"
            out = root / "sortie"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "simulated",
                    "--device",
                    "gpu",
                    "--cache-dir",
                    str(cache),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("repli sur le CPU", result.stderr)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["steps"][0]["status"], "completed")
            self.assertEqual(manifest["separation"]["engine"], "simulated")
            self.assertEqual(manifest["separation"]["device_used"], "cpu")

    def test_cli_auto_separation_manifest_documents_simulated_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            out = root / "sortie"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "auto",
                    "--device",
                    "cpu",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("backend simulé", result.stderr.lower())
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            separation = manifest["separation"]
            self.assertEqual(separation["engine"], "simulated")
            self.assertTrue(separation["fallback"])
            self.assertIn("Demucs", separation["fallback_reason"] or "")
            self.assertEqual(manifest["steps"][0]["details"]["engine"], "simulated")
            self.assertTrue(manifest["steps"][0]["details"]["fallback"])
            self.assertTrue(any("simulé" in warning.lower() for warning in separation["warnings"]))



if __name__ == "__main__":
    unittest.main()
