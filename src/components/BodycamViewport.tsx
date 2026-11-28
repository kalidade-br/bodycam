import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, SceneInstrumentation } from '@babylonjs/core';
import { ProceduralAudio } from '../audio/proceduralAudio';
import { createBodycamPostProcess } from '../engine/bodycamShader';
import { createPlayerController, type PlayerControllerHandle } from '../engine/playerController';
import { buildTrenchWorld, type TrenchWorld } from '../engine/trenchWorld';
import type { OpticsConfig, TelemetryState } from '../types/bodycam';

interface BodycamViewportProps {
  optics: OpticsConfig;
  isLocked: boolean;
  onLockChange: (locked: boolean) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
  resetSignal: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  controllerRef: React.MutableRefObject<PlayerControllerHandle | null>;
}

export function BodycamViewport({
  optics,
  isLocked,
  onLockChange,
  onTelemetry,
  resetSignal,
  canvasRef,
  controllerRef,
}: BodycamViewportProps) {
  const [contextError, setContextError] = useState<string | null>(null);
  const opticsRef = useRef<OpticsConfig>(optics);
  const worldRef = useRef<TrenchWorld | null>(null);
  const playerRef = useRef<PlayerControllerHandle | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);

  // Sync active control state (pointer lock or drag-look fallback)
  useEffect(() => {
    if (playerRef.current) {
      playerRef.current.setPointerLocked(isLocked);
    }
    if (isLocked && audioRef.current) {
      audioRef.current.unlock();
    }
  }, [isLocked]);

  // Keep latest optics in ref for render loop
  useEffect(() => {
    opticsRef.current = optics;
    if (worldRef.current) {
      worldRef.current.applyLightingPreset(optics.lightingPreset);
    }
    if (engineRef.current) {
      engineRef.current.setHardwareScalingLevel(1 / optics.resolutionScale);
    }
    if (audioRef.current) {
      audioRef.current.setEnabled(optics.audioEnabled);
    }
  }, [optics]);

  // Reset player position when triggered
  useEffect(() => {
    if (resetSignal > 0 && playerRef.current) {
      playerRef.current.resetPosition();
    }
  }, [resetSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: Engine;
    try {
      engine = new Engine(canvas, true, {
        preserveDrawingBuffer: false,
        stencil: false,
        antialias: true,
        powerPreference: 'high-performance',
        doNotHandleContextLost: false,
      });
    } catch {
      setContextError('WebGL2 hardware acceleration is unavailable in this browser context.');
      return;
    }

    engineRef.current = engine;
    engine.setHardwareScalingLevel(1 / opticsRef.current.resolutionScale);

    const scene = new Scene(engine);
    scene.autoClear = true;
    scene.blockMaterialDirtyMechanism = false;

    const instrumentation = new SceneInstrumentation(scene);
    instrumentation.captureActiveMeshesEvaluationTime = false;
    instrumentation.captureRenderTargetsRenderTime = false;

    const audio = new ProceduralAudio();
    audio.setEnabled(opticsRef.current.audioEnabled);
    audioRef.current = audio;

    const world = buildTrenchWorld(scene);
    world.applyLightingPreset(opticsRef.current.lightingPreset);
    worldRef.current = world;

    const player = createPlayerController(scene, world, audio, opticsRef.current);
    playerRef.current = player;
    controllerRef.current = player;

    const postProcess = createBodycamPostProcess(player.camera, scene, opticsRef.current);

    // Pointer lock synchronization
    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      player.setPointerLocked(locked);
      onLockChange(locked);
      if (locked) {
        audio.unlock();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextError('WebGL rendering context lost. Attempting recovery...');
    };

    const handleContextRestored = () => {
      setContextError(null);
    };

    document.addEventListener('pointerlockchange', handlePointerLockChange);
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const handleResize = () => {
      engine.resize();
    };
    window.addEventListener('resize', handleResize);

    // Main render loop (full refresh rate) + throttled HUD telemetry (~15Hz)
    let lastTime = performance.now();
    let elapsedSec = 0;
    let lastHudUpdate = 0;

    engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      elapsedSec += Math.min(dt, 0.05);

      const { telemetry, impactBlur } = player.update(dt, elapsedSec, opticsRef.current);
      world.update(elapsedSec);
      postProcess.update(elapsedSec, impactBlur, opticsRef.current);

      scene.render();

      if (now - lastHudUpdate >= 66) {
        lastHudUpdate = now;
        telemetry.drawCalls = instrumentation.drawCallsCounter.current;
        onTelemetry(telemetry);
      }
    });

    return () => {
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      engine.stopRenderLoop();
      postProcess.dispose();
      player.dispose();
      world.dispose();
      audio.dispose();
      instrumentation.dispose();
      scene.dispose();
      engine.dispose();
      engineRef.current = null;
      worldRef.current = null;
      playerRef.current = null;
      controllerRef.current = null;
      audioRef.current = null;
    };
  }, [canvasRef, controllerRef, onLockChange, onTelemetry]);

  if (contextError) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-zinc-950 p-6">
        <div className="max-w-md border border-white/10 bg-zinc-900 p-6 text-zinc-200 rounded-lg">
          <h2 className="text-base font-semibold text-white mb-2">Renderer Interrupted</h2>
          <p className="text-sm text-zinc-400 leading-relaxed">{contextError}</p>
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Bodycam 3D Simulation Viewport"
      className="block w-full h-full outline-none cursor-crosshair touch-none"
    />
  );
}
