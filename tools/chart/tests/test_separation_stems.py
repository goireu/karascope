"""Tests #81 : stems voix + instrumental, poids locaux explicites, sans réseau."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from support import run_cli, sine_samples, write_wav

from karascope_chart.audio import inspect_wav, read_wav_mono
from karascope_chart.errors import AudioInputError, BackendError, VoiceStemError
from karascope_chart.separation import (
    _run_demucs_cli,
    cache_key_for,
    resolve_local_weights,
    separate_voice,
)


def _write_weights(path: Path, payload: bytes = b"fake-htdemucs-weights") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)
    return path


def _sum_abs_error(path_a: Path, path_b: Path) -> float:
    rate_a, samples_a = read_wav_mono(path_a)
    rate_b, samples_b = read_wav_mono(path_b)
    assert rate_a == rate_b
    count = min(len(samples_a), len(samples_b))
    return sum(abs(samples_a[i] - samples_b[i]) for i in range(count)) / max(1, count)


class SeparationStemsTests(unittest.TestCase):
    def _demucs_runner(self, calls: list[dict], *, include_no_vocals: bool = False, raw_audio: Path | None = None):
        """Runner injecté : stems d'accompagnement à niveaux distincts + vocals."""

        def runner(audio_path, *, model, device, stems_dir, progress=None):
            calls.append({"audio": str(audio_path), "model": model, "device": device, "stemsDir": str(stems_dir)})
            stems_dir.mkdir(parents=True, exist_ok=True)
            produced = {}
            vocals = stems_dir / "vocals.wav"
            write_wav(vocals, sine_samples(660, 0.4, amplitude=0.4))
            produced["vocals"] = vocals
            for frequency, name, amplitude in (
                (90, "drums", 0.12),
                (110, "bass", 0.14),
                (220, "other", 0.16),
            ):
                stem = stems_dir / f"{name}.wav"
                write_wav(stem, sine_samples(frequency, 0.4, amplitude=amplitude))
                produced[name] = stem
            if include_no_vocals:
                no_vocals = stems_dir / "no_vocals.wav"
                write_wav(no_vocals, sine_samples(300, 0.4, amplitude=0.2))
                produced["no_vocals"] = no_vocals
            return produced

        return runner

    def _sum_reference(self, root: Path) -> Path:
        """Somme de référence drums+bass+other calculée à partir de memes sinus."""

        reference = root / "reference-accomp.wav"
        rate = 16000
        count = int(round(0.4 * rate))
        import math

        samples = []
        for index in range(count):
            t = index / rate
            value = (
                0.12 * math.sin(2 * math.pi * 90 * t)
                + 0.14 * math.sin(2 * math.pi * 110 * t)
                + 0.16 * math.sin(2 * math.pi * 220 * t)
            )
            value = max(-1.0, min(1.0, value))
            samples.append(value)
        write_wav(reference, samples, rate)
        return reference

    def test_instrumental_is_sum_of_drums_bass_other(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            weights = _write_weights(root / "weights" / "htdemucs.th")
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
                weights=weights,
                demucs_probe=lambda: True,
                demucs_runner=self._demucs_runner(calls),
            )
            self.assertEqual(result.engine, "demucs")
            self.assertIsNotNone(result.instrumental_path)
            assert result.instrumental_path is not None
            self.assertEqual(result.instrumental_source, "sum-accompaniment")
            self.assertTrue(result.instrumental_path.is_file())
            reference = self._sum_reference(root)
            self.assertLess(_sum_abs_error(result.instrumental_path, reference), 0.01)
            # La voix seule ne doit pas contenir le contenu passe-bas.
            self.assertGreater(_sum_abs_error(result.instrumental_path, result.stem_path), 0.15)
            info = inspect_wav(result.instrumental_path)
            self.assertAlmostEqual(info.duration, 0.4, places=2)

    def test_no_vocals_stem_is_preferred_for_instrumental(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            weights = _write_weights(root / "htdemucs.th")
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
                weights=weights,
                demucs_probe=lambda: True,
                demucs_runner=self._demucs_runner(calls, include_no_vocals=True),
            )
            assert result.instrumental_path is not None
            self.assertEqual(result.instrumental_source, "no_vocals")
            # Le contenu est exactement le stem no_vocals (sinus 300 Hz, amplitude 0.2).
            assert result.stems_dir is not None
            self.assertLess(
                _sum_abs_error(result.instrumental_path, result.stems_dir / "no_vocals.wav"),
                0.0001,
            )

    def test_demucs_requires_explicit_local_weights(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            # Sans runner injecté, le vrai adaptateur exige des poids locaux explicites.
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
                    demucs_probe=lambda: True,
                )
            self.assertIn("--weights", str(context.exception))
            self.assertIn("aucun téléchargement", str(context.exception).lower())
            # Même via l'adaptateur CLI direct.
            with self.assertRaises(BackendError):
                _run_demucs_cli(
                    audio,
                    model="htdemucs",
                    device="cpu",
                    stems_dir=root / "stems",
                    weights=None,
                )

    def test_missing_weights_path_is_explicit_french_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(BackendError) as context:
                resolve_local_weights(root / "absent" / "htdemucs.th", "htdemucs")
            message = str(context.exception)
            self.assertIn("introuvables", message)
            self.assertIn("aucun téléchargement", message.lower())
            # Dossier sans htdemucs.th.
            empty = root / "vide"
            empty.mkdir()
            with self.assertRaises(BackendError) as context:
                resolve_local_weights(empty, "htdemucs")
            self.assertIn("sans fichier htdemucs.th", str(context.exception))
            found = _write_weights(root / "dossier" / "htdemucs.th")
            self.assertEqual(resolve_local_weights(root / "dossier", "htdemucs"), found)
            self.assertEqual(resolve_local_weights(found, "htdemucs"), found)

    def test_cache_key_changes_with_weights(self) -> None:
        base = dict(engine="demucs", model="htdemucs", device_requested="cpu", segment_seconds=10)
        self.assertNotEqual(
            cache_key_for("abc", weights_fingerprint="w1", **base),
            cache_key_for("abc", weights_fingerprint="w2", **base),
        )

    def test_offline_env_and_weights_copied_for_demucs_subprocess(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            weights = _write_weights(root / "weights" / "htdemucs.th")
            captured: dict = {}

            def fake_run(command, **kwargs):
                captured["command"] = command
                captured["env"] = kwargs.get("env", {})
                captured["timeout"] = kwargs.get("timeout")
                torch_home = Path(captured["env"].get("TORCH_HOME", ""))
                captured["weight_copied"] = (
                    torch_home / "hub" / "checkpoints" / "htdemucs.th"
                ).is_file()

                class Completed:
                    returncode = 1
                    stdout = ""
                    stderr = "poids introuvables hors ligne"

                return Completed()

            with mock.patch("karascope_chart.separation.subprocess.run", side_effect=fake_run), mock.patch(
                "karascope_chart.separation.demucs_cli_command", return_value=["demucs"]
            ):
                with self.assertRaises(BackendError) as context:
                    _run_demucs_cli(
                        audio,
                        model="htdemucs",
                        device="cpu",
                        stems_dir=root / "stems",
                        weights=weights,
                    )
            self.assertIn("Échec de Demucs", str(context.exception))
            env = captured["env"]
            self.assertEqual(env.get("HF_HUB_OFFLINE"), "1")
            self.assertEqual(env.get("TRANSFORMERS_OFFLINE"), "1")
            self.assertEqual(env.get("DEMUCS_OFFLINE"), "1")
            self.assertTrue(captured["weight_copied"])
            self.assertTrue(Path(env["TORCH_HOME"]).name)
            self.assertIn("--repo", captured["command"])
            self.assertIn(str(weights.parent), captured["command"])
            self.assertEqual(captured["command"][-1], str(audio))

    def test_auto_without_weights_falls_back_explicitly_without_network(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            result = separate_voice(
                audio,
                mode="auto",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
                demucs_probe=lambda: True,
            )
            self.assertEqual(result.engine, "simulated")
            self.assertTrue(result.fallback)
            self.assertIn("poids local explicite", result.fallback_reason or "")
            self.assertIsNotNone(result.instrumental_path)
            assert result.instrumental_path is not None
            self.assertEqual(result.instrumental_source, "complementary-filter")
            self.assertTrue(result.instrumental_path.is_file())

    def test_simulated_produces_complementary_instrumental(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            result = separate_voice(
                audio,
                mode="simulated",
                model="htdemucs",
                device="cpu",
                stem_path=None,
                cache_dir=root / "cache",
                use_cache=False,
                segment_seconds=0.2,
                output_dir=root / "out",
            )
            assert result.instrumental_path is not None
            self.assertEqual(result.instrumental_source, "complementary-filter")
            self.assertTrue(result.instrumental_path.is_file())
            self.assertGreater(result.instrumental_rms, 0.0)
            # La voix simulée reste le passe-haut deterministic attendu (RMS > 0,1).
            self.assertGreater(result.voice_rms, 0.1)

    def test_provided_with_instrumental_and_none_modes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            voice = root / "voix.wav"
            instrumental = root / "instrumental.wav"
            write_wav(audio, sine_samples(440, 0.3))
            write_wav(voice, sine_samples(440, 0.3, amplitude=0.4))
            write_wav(instrumental, sine_samples(220, 0.3, amplitude=0.2))
            provided = separate_voice(
                audio,
                mode="provided",
                model="htdemucs",
                device="auto",
                stem_path=voice,
                instrumental_stem_path=instrumental,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.2,
                output_dir=root / "out",
            )
            self.assertEqual(provided.engine, "provided")
            assert provided.instrumental_path is not None
            self.assertTrue(provided.instrumental_path.is_file())
            self.assertEqual(provided.instrumental_source, "source")
            self.assertIn("instrumental", provided.stems)
            # Mode provided sans instrumental : aucun instrumental inventé.
            alone = separate_voice(
                audio,
                mode="provided",
                model="htdemucs",
                device="auto",
                stem_path=voice,
                cache_dir=root / "cache",
                use_cache=True,
                segment_seconds=0.2,
                output_dir=root / "out-alone",
            )
            self.assertIsNone(alone.instrumental_path)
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
            self.assertEqual(none.instrumental_path, audio)
            self.assertEqual(none.instrumental_source, "source")

    def test_silent_vocal_stem_errors_without_instrumental_leak(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4, amplitude=0.0005))
            with self.assertRaises(VoiceStemError):
                separate_voice(
                    audio,
                    mode="simulated",
                    model="htdemucs",
                    device="cpu",
                    stem_path=None,
                    cache_dir=root / "cache",
                    use_cache=False,
                    segment_seconds=0.2,
                    output_dir=root / "out",
                )

    def test_unreadable_instrumental_source_is_explicit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            voice = root / "voix.wav"
            broken = root / "broken.wav"
            write_wav(audio, sine_samples(440, 0.3))
            write_wav(voice, sine_samples(440, 0.3, amplitude=0.4))
            broken.write_bytes(b"not a wav file")
            with self.assertRaises(AudioInputError) as context:
                separate_voice(
                    audio,
                    mode="provided",
                    model="htdemucs",
                    device="auto",
                    stem_path=voice,
                    instrumental_stem_path=broken,
                    cache_dir=root / "cache",
                    use_cache=False,
                    segment_seconds=0.2,
                    output_dir=root / "out",
                )
            self.assertIn("instrumental illisible", str(context.exception).lower())

    def test_separate_command_produces_importable_stems_and_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            out = root / "stems-out"
            result = run_cli(
                [
                    "separate",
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
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["command"], "separate")
            self.assertEqual(manifest["import"]["mode"], "fallback")
            self.assertTrue(manifest["import"]["fallback"])
            self.assertIn("repli simulé", manifest["separation"]["fallback_reason"])
            self.assertTrue(
                any("pas de séparation neuronale" in w for w in manifest["separation"]["warnings"])
            )
            vocals = Path(manifest["stems"]["vocals"])
            instrumental = Path(manifest["stems"]["instrumental"])
            self.assertTrue(vocals.is_file())
            self.assertTrue(instrumental.is_file())
            self.assertNotEqual(vocals.resolve(), instrumental.resolve())
            self.assertIn("Stems produits", result.stdout)
            # Les deux stems sont des WAV valides de même durée.
            self.assertAlmostEqual(inspect_wav(vocals).duration, 0.4, places=2)
            self.assertAlmostEqual(inspect_wav(instrumental).duration, 0.4, places=2)

    def test_separate_command_requires_weights_for_demucs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            result = run_cli(
                [
                    "separate",
                    str(audio),
                    "--out",
                    str(root / "out"),
                    "--separation",
                    "demucs",
                    "--device",
                    "cpu",
                ]
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("--weights", result.stderr)
            missing = run_cli(
                [
                    "separate",
                    str(audio),
                    "--out",
                    str(root / "out"),
                    "--separation",
                    "demucs",
                    "--weights",
                    str(root / "absent.th"),
                ]
            )
            self.assertEqual(missing.returncode, 2)
            self.assertIn("introuvables", missing.stderr)

    def test_stems_are_sent_to_voice_only_f0_and_chart(self) -> None:
        """La partition provient du stem voix seul : aucun note de l'accompagnement."""

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mix = root / "mix.wav"
            voice = root / "voix.wav"
            write_wav(mix, sine_samples(196, 0.4))  # 55 Hz / G2 dans le mix (accompagnement grave)
            write_wav(voice, sine_samples(440, 0.4))
            out = root / "out"
            result = run_cli(
                [
                    str(mix),
                    "--out",
                    str(out),
                    "--separation",
                    "provided",
                    "--stem",
                    str(voice),
                    "--device",
                    "cpu",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            midis = {note["midi"] for note in chart["notes"]}
            # La voix (La4 = MIDI 69) est extraite ; l'accompagnement grave du mix n'apparaît pas.
            self.assertIn(69, midis)
            self.assertNotIn(55, midis)
            self.assertNotIn(43, midis)

    def test_auto_chart_manifest_lists_instrumental_stem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "mix.wav"
            write_wav(audio, sine_samples(440, 0.4))
            out = root / "out"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "simulated",
                    "--device",
                    "cpu",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertIsNotNone(manifest["separation"]["instrumental_path"])
            self.assertEqual(manifest["separation"]["instrumental_source"], "complementary-filter")
            outputs = {entry["kind"] for entry in manifest["outputs"]}
            self.assertIn("instrumental-stem", outputs)
            self.assertIn("voice-stem", outputs)
            self.assertTrue(Path(manifest["separation"]["instrumental_path"]).is_file())


if __name__ == "__main__":
    unittest.main()
