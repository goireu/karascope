import { memo, useEffect, useRef } from 'react';
import type { SessionController } from '../../session/controller';
import {
  MAX_LANE_DPR,
  computeCanvasDimensions,
  computePitchRange,
  createLaneViewport,
} from '../../session/laneGeometry';
import { renderPitchLane } from '../../session/pitchLaneRenderer';
import type { PitchPoint, TargetNote } from '../../song/types';

export interface PitchLaneCanvasProps {
  controller: SessionController;
  notes: readonly TargetNote[];
  pitchCurve: readonly PitchPoint[];
  showOriginalPitchCurve: boolean;
  reducedMotion?: boolean;
  highContrast?: boolean;
  ariaLabel?: string;
}

function requestFrame(callback: FrameRequestCallback): number {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(callback);
  }
  return window.setTimeout(() => callback(performance.now()), 16) as unknown as number;
}

function cancelFrame(handle: number): void {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(handle);
  } else {
    window.clearTimeout(handle);
  }
}

/**
 * Couloir de hauteur dessiné en Canvas 2D hors du cycle React.
 * La boucle `requestAnimationFrame` lit directement le contrôleur de session :
 * aucun état React n’est mis à jour par frame. Les compteurs de test sont
 * exposés par attributs `data-*` sur le canvas.
 */
export const PitchLaneCanvas = memo(function PitchLaneCanvas({
  controller,
  notes,
  pitchCurve,
  showOriginalPitchCurve,
  reducedMotion = false,
  highContrast = false,
  ariaLabel = 'Couloir de hauteur',
}: PitchLaneCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    canvas.dataset.noteCount = String(notes.length);
    canvas.dataset.maxDpr = String(MAX_LANE_DPR);
    const range = computePitchRange(notes);
    canvas.dataset.pitchRange = `${range.minMidi}-${range.maxMidi}`;
    if (!ctx) {
      canvas.dataset.renderUnavailable = 'true';
      return;
    }

    let cssWidth = 800;
    let cssHeight = 240;
    let dpr = 1;

    const measure = (): void => {
      const rect = container?.getBoundingClientRect();
      const rectWidth = rect && rect.width > 0 ? rect.width : 0;
      const rectHeight = rect && rect.height > 0 ? rect.height : 0;
      const fallbackWidth = container?.clientWidth ?? 0;
      const fallbackHeight = container?.clientHeight ?? 0;
      const rawWidth = rectWidth || fallbackWidth || 800;
      const rawHeight = rectHeight || fallbackHeight || 240;
      const deviceDpr =
        typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
          ? window.devicePixelRatio
          : 1;
      const dims = computeCanvasDimensions(rawWidth, rawHeight, deviceDpr);
      cssWidth = dims.cssWidth > 0 ? dims.cssWidth : 800;
      cssHeight = dims.cssHeight > 0 ? dims.cssHeight : 240;
      dpr = dims.dpr;
      if (canvas.width !== dims.pixelWidth) canvas.width = dims.pixelWidth;
      if (canvas.height !== dims.pixelHeight) canvas.height = dims.pixelHeight;
      canvas.dataset.pitchDpr = String(dpr);
      canvas.dataset.pitchWidth = String(Math.round(cssWidth));
      canvas.dataset.pitchHeight = String(Math.round(cssHeight));
    };

    measure();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      resizeObserver = new ResizeObserver(() => measure());
      resizeObserver.observe(container);
    }
    window.addEventListener('resize', measure);

    let cancelled = false;
    let frameHandle = 0;
    let renderCount = 0;

    const draw = (): void => {
      if (cancelled || !ctx) return;
      const lane = controller.getLaneData();
      const viewport = createLaneViewport({
        width: cssWidth,
        height: cssHeight,
        dpr,
        position: lane.position,
        range,
      });
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const stats = renderPitchLane(ctx, {
        viewport,
        notes,
        pitchCurve,
        showOriginalPitchCurve,
        voiceSegments: lane.voiceSegments,
        voiceSample: lane.voiceSample,
        position: lane.position,
        reducedMotion,
        highContrast,
        activeIndex: lane.activeIndex,
        nextIndex: lane.nextIndex,
      });
      renderCount += 1;
      canvas.dataset.voicePoints = String(lane.voicePointCount);
      canvas.dataset.voicePointsDrawn = String(stats.voicePointsDrawn);
      canvas.dataset.voiceSegmentsDrawn = String(stats.voiceSegmentsDrawn);
      canvas.dataset.notesDrawn = String(stats.notesDrawn);
      canvas.dataset.originalCurveSegments = String(stats.originalCurveSegments);
      canvas.dataset.position = lane.position.toFixed(3);
      canvas.dataset.effectiveOctaveShift = String(lane.effectiveOctaveShift);
      canvas.dataset.renderCount = String(renderCount);
      canvas.dataset.laneState = controller.getSnapshot().status;
    };

    const loop = (): void => {
      if (cancelled) return;
      frameHandle = requestFrame(loop);
      draw();
    };
    frameHandle = requestFrame(loop);

    return () => {
      cancelled = true;
      cancelFrame(frameHandle);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [controller, notes, pitchCurve, showOriginalPitchCurve, reducedMotion, highContrast]);

  return (
    <div className="session-lane__canvas-wrap" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className="session-lane__canvas"
        data-testid="pitch-lane-canvas"
        data-pitch-dpr="1"
        data-voice-points="0"
        data-voice-points-drawn="0"
        role="img"
        aria-label={ariaLabel}
      />
    </div>
  );
});
