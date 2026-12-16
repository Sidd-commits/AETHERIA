import { SceneManager } from './SceneManager';
import { UniverseEngine } from '../universe/UniverseEngine';
import { UniverseRenderer } from './UniverseRenderer';
import { WorldState } from '../core/WorldState';
import { UIManager } from '../ui/UIManager';
import { UniverseStateSummarizer } from '../ai/guardian/UniverseStateSummarizer';

/**
 * Main Render and Animation Loop
 * Ticks deterministic procedural universe simulation,
 * synchronizes decoupled Three.js visualizer, and executes render passes.
 */
export class RenderLoop {
  private sceneManager: SceneManager;
  private universeEngine: UniverseEngine;
  private universeRenderer: UniverseRenderer;
  private worldState: WorldState;
  private uiManager: UIManager | null = null;
  private getVisionTimeFn: (() => number) | null = null;
  private isRunning: boolean = false;
  private animationFrameId: number | null = null;

  // Real-time FPS & Timing metrics (zero-allocation circular buffer)
  private lastFrameTimestamp: number = performance.now();
  private readonly frameSampleCapacity: number = 30;
  private frameTimes = new Float64Array(30);
  private frameTimeIndex: number = 0;
  private frameTimeCount: number = 0;
  private frameTimeSum: number = 0;
  private rollingFps: number = 60.0;
  private currentFrameTimeMs: number = 16.6;
  private physicsTimeMs: number = 0;
  private renderTimeMs: number = 0;

  constructor(
    sceneManager: SceneManager,
    universeEngine: UniverseEngine,
    universeRenderer: UniverseRenderer,
    worldState: WorldState,
    uiManager?: UIManager,
    getVisionTimeFn?: () => number
  ) {
    this.sceneManager = sceneManager;
    this.universeEngine = universeEngine;
    this.universeRenderer = universeRenderer;
    this.worldState = worldState;
    this.uiManager = uiManager || null;
    this.getVisionTimeFn = getVisionTimeFn || null;
  }

  public setUIManager(uiManager: UIManager): void {
    this.uiManager = uiManager;
  }

  public setVisionTimeGetter(fn: () => number): void {
    this.getVisionTimeFn = fn;
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastFrameTimestamp = performance.now();
    this.loop();
  }

  public stop(): void {
    this.isRunning = false;
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  private loop = (): void => {
    if (!this.isRunning) return;
    this.animationFrameId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const frameDeltaMs = Math.max(0.001, now - this.lastFrameTimestamp);
    this.lastFrameTimestamp = now;
    this.currentFrameTimeMs = frameDeltaMs;

    // Zero-GC rolling FPS calculation via fixed circular buffer
    if (this.frameTimeCount < this.frameSampleCapacity) {
      this.frameTimeCount++;
    } else {
      this.frameTimeSum -= this.frameTimes[this.frameTimeIndex];
    }
    this.frameTimes[this.frameTimeIndex] = frameDeltaMs;
    this.frameTimeSum += frameDeltaMs;
    this.frameTimeIndex = (this.frameTimeIndex + 1) % this.frameSampleCapacity;

    const avgFrameMs = this.frameTimeSum / this.frameTimeCount;
    this.rollingFps = avgFrameMs > 0 ? 1000 / avgFrameMs : 60.0;

    const delta = Math.min(0.1, frameDeltaMs / 1000);
    const state = this.worldState.getState();

    // 1. Advance charge timer
    this.worldState.updateChargeTick();

    // 2. Update Charge HUD ring
    if (this.uiManager) {
      this.uiManager.updateChargeHud(state);
    }

    // 3. Deterministic Universe Simulation Tick (Timed)
    const tPhysicsStart = performance.now();
    this.universeEngine.step(delta);
    this.physicsTimeMs = performance.now() - tPhysicsStart;

    // 4. Synchronize Decoupled Three.js Visualizer & Render Frame (Timed accurately)
    const tRenderStart = performance.now();
    const snapshot = this.universeEngine.getSnapshot();
    this.universeRenderer.renderSnapshot(snapshot);

    // 5. Update scene group transforms (lerping position, rotation, scale)
    this.sceneManager.updateTransforms(
      state.targetPosition,
      state.targetRotation,
      state.targetScale
    );

    // 6. Render Three.js frame
    this.sceneManager.render();
    this.renderTimeMs = performance.now() - tRenderStart;

    // 7. Update UI HUDs (skipped when heavy telemetry panels are closed)
    if (this.uiManager) {
      if (snapshot.ecosystemStats) {
        this.uiManager.getPopulationMonitor().update(snapshot.ecosystemStats);
      }

      const aiObs = this.uiManager.getAIObservationPanel();
      if (aiObs.getIsVisible()) {
        const telemetry = UniverseStateSummarizer.summarize(
          snapshot,
          this.universeEngine.getConfig()
        );
        aiObs.update(telemetry);
      }

      // Feed FPS into QualityScaler
      this.uiManager.getQualityScaler().updateFPS(this.rollingFps);

      // Query Memory where available
      let memoryMb: number | null = null;
      if (typeof window !== 'undefined' && (performance as any).memory) {
        memoryMb = (performance as any).memory.usedJSHeapSize / (1024 * 1024);
      }

      // Update Performance Monitor HUD
      const visionMs = this.getVisionTimeFn ? this.getVisionTimeFn() : 0;
      this.uiManager.getPerformanceMonitor().update({
        fps: this.rollingFps,
        frameTimeMs: this.currentFrameTimeMs,
        physicsTimeMs: this.physicsTimeMs,
        visionTimeMs: visionMs,
        renderTimeMs: this.renderTimeMs,
        activeParticles: snapshot.particles.count,
        maxParticles: snapshot.particles.maxCount,
        memoryUsageMb: memoryMb
      });

      // Update Celestial Dynamics Inspector
      this.uiManager.updateCelestialInspector(snapshot);
    }
  };
}
