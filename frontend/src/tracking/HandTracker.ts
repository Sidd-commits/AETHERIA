import { HandLandmarks } from '../types/hand';
import { CommandBus } from '../core/CommandBus';

export type HandResultsCallback = (landmarksArray: HandLandmarks[], rawImage: any) => void;

declare global {
  interface Window {
    Hands?: any;
    Camera?: any;
  }
}

/**
 * Hand Tracker
 * Encapsulates MediaPipe Hands lifecycle, camera frame streaming, and PiP skeleton drawing
 */
export class HandTracker {
  private videoElement: HTMLVideoElement;
  private pipCanvas: HTMLCanvasElement;
  private pipCtx: CanvasRenderingContext2D;
  private commandBus: CommandBus;
  private onResultsCallback: HandResultsCallback | null = null;
  private handsInstance: any = null;
  private isTracking: boolean = false;
  private isProcessingFrame: boolean = false;
  private lastInferenceTime: number = 0;
  private visionProcessingTimeMs: number = 0;
  private lastLandmarks: HandLandmarks[] = [];
  private frameLoopId: number | null = null;
  private isInitializing: boolean = false;
  private sessionToken: number = 0;

  constructor(
    videoElement: HTMLVideoElement,
    pipCanvas: HTMLCanvasElement,
    commandBus: CommandBus = CommandBus.getInstance()
  ) {
    this.videoElement = videoElement;
    this.pipCanvas = pipCanvas;
    const ctx = pipCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to get 2D context from PiP canvas');
    }
    this.pipCtx = ctx;
    this.commandBus = commandBus;
  }

  public getVisionProcessingTimeMs(): number {
    return this.visionProcessingTimeMs;
  }

  public setOnResults(callback: HandResultsCallback): void {
    this.onResultsCallback = callback;
  }

  private loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === 'true') {
          resolve();
          return;
        }
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener(
          'error',
          () => reject(new Error(`Failed to load script: ${src}`)),
          { once: true }
        );
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        script.dataset.loaded = 'true';
        resolve();
      };
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
  }

  /**
   * Poll for window.Hands to be available
   */
  private async waitForMediaPipe(timeoutMs: number = 6000): Promise<boolean> {
    if (typeof window.Hands !== 'undefined') return true;

    try {
      await Promise.all([
        this.loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js'),
        this.loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js')
      ]);
    } catch {
      // Dynamic load failed, fall back to polling
    }

    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (typeof window.Hands !== 'undefined') {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return typeof window.Hands !== 'undefined';
  }

  public async initialize(): Promise<void> {
    if (this.isInitializing || this.isTracking) return;
    this.isInitializing = true;
    const token = ++this.sessionToken;
    let acquiredStream: MediaStream | null = null;

    try {
      this.commandBus.dispatch(
        'SET_TRACKING_STATUS',
        {
          active: false,
          message: 'INITIALIZING CAMERA...'
        },
        'SYSTEM'
      );

      // 1. Direct getUserMedia for immediate webcam video feed
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Webcam API (navigator.mediaDevices.getUserMedia) is not supported in this browser.'
        );
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user'
        },
        audio: false
      });
      acquiredStream = stream;

      if (token !== this.sessionToken) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.videoElement.srcObject = stream;
      await this.videoElement.play();

      if (token !== this.sessionToken) {
        stream.getTracks().forEach((t) => t.stop());
        this.videoElement.srcObject = null;
        return;
      }

      this.isTracking = true;

      this.commandBus.dispatch(
        'SET_TRACKING_STATUS',
        {
          active: false,
          message: 'CAMERA ONLINE'
        },
        'SYSTEM'
      );

      this.commandBus.dispatch(
        'SHOW_TOAST',
        {
          message: '📷 Camera connected. Initializing Hand AI...',
          icon: '📷'
        },
        'SYSTEM'
      );

      // 2. Initialize MediaPipe Hands
      const handsReady = await this.waitForMediaPipe();
      if (token !== this.sessionToken || !this.isTracking) return;

      if (handsReady && window.Hands) {
        this.handsInstance?.close?.();
        this.handsInstance = new window.Hands({
          locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
        });

        this.handsInstance.setOptions({
          maxNumHands: 2,
          modelComplexity: 1,
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.6
        });

        this.handsInstance.onResults(this.handleResults);

        this.commandBus.dispatch(
          'SHOW_TOAST',
          {
            message: '✨ Hand Tracking Vision AI Active!',
            icon: '✨'
          },
          'SYSTEM'
        );
      } else {
        console.warn(
          'MediaPipe Hands library could not be loaded. Operating in camera preview + mouse mode.'
        );
      }

      // 3. Start high-performance frame processing loop
      this.startFrameLoop();
    } catch (err: any) {
      if (acquiredStream) {
        acquiredStream.getTracks().forEach((t) => t.stop());
        this.videoElement.srcObject = null;
      }
      this.isTracking = false;
      console.warn('HandTracker initialization note (fallback to mouse):', err);
      const isPermissionDenied =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';

      this.drawCameraOfflineNotice(isPermissionDenied);

      this.commandBus.dispatch(
        'SET_TRACKING_STATUS',
        {
          active: false,
          message: 'MOUSE CONTROLS ACTIVE'
        },
        'SYSTEM'
      );

      this.commandBus.dispatch(
        'SHOW_TOAST',
        {
          message: isPermissionDenied
            ? '⚠️ Camera permission denied. Mouse controls active.'
            : '⚠️ Webcam unavailable. Mouse controls active.',
          icon: '⚠️'
        },
        'SYSTEM'
      );
    } finally {
      this.isInitializing = false;
    }
  }

  /**
   * Render intuitive fallback visual inside PiP canvas when camera is offline
   */
  public drawCameraOfflineNotice(permissionDenied: boolean = false): void {
    const w = this.pipCanvas.width || 320;
    const h = this.pipCanvas.height || 240;
    this.pipCtx.fillStyle = 'rgba(10, 14, 22, 0.95)';
    this.pipCtx.fillRect(0, 0, w, h);

    // #pip-canvas applies CSS transform: scaleX(-1); mirror drawing so fallback text reads left-to-right
    this.pipCtx.save();
    this.pipCtx.scale(-1, 1);
    this.pipCtx.fillStyle = '#64748b';
    this.pipCtx.font = '12px "Outfit", sans-serif';
    this.pipCtx.textAlign = 'center';
    this.pipCtx.textBaseline = 'middle';
    this.pipCtx.fillText(
      permissionDenied ? '🚫 Camera Blocked' : '📷 Camera Offline',
      -w / 2,
      h / 2 - 10
    );

    this.pipCtx.fillStyle = '#00f2fe';
    this.pipCtx.font = '11px "Outfit", sans-serif';
    this.pipCtx.fillText('🖱️ Mouse Control Active', -w / 2, h / 2 + 12);
    this.pipCtx.restore();
  }

  /**
   * Re-attempt camera initialization on user demand
   */
  public async retryCamera(): Promise<void> {
    if (this.isTracking) return;
    await this.initialize();
  }

  private startFrameLoop(): void {
    const processFrame = () => {
      if (!this.isTracking) return;
      this.frameLoopId = requestAnimationFrame(processFrame);

      if (this.videoElement.readyState >= 2) {
        const targetW = this.videoElement.videoWidth || 320;
        const targetH = this.videoElement.videoHeight || 240;
        if (this.pipCanvas.width !== targetW) this.pipCanvas.width = targetW;
        if (this.pipCanvas.height !== targetH) this.pipCanvas.height = targetH;

        this.pipCtx.drawImage(this.videoElement, 0, 0, this.pipCanvas.width, this.pipCanvas.height);
        if (this.lastLandmarks.length > 0) {
          this.drawHandPip(this.lastLandmarks);
        }

        // Non-blocking inference dispatch (~30 FPS) so PiP rendering never stalls behind WASM send()
        const now = performance.now();
        if (this.handsInstance && !this.isProcessingFrame && now - this.lastInferenceTime >= 33.0) {
          this.isProcessingFrame = true;
          this.lastInferenceTime = now;
          const t0 = performance.now();
          Promise.resolve(this.handsInstance.send({ image: this.videoElement }))
            .catch(() => {
              // Frame skip
            })
            .finally(() => {
              this.visionProcessingTimeMs = performance.now() - t0;
              this.isProcessingFrame = false;
            });
        }
      }
    };

    if (this.frameLoopId !== null) {
      cancelAnimationFrame(this.frameLoopId);
    }
    this.frameLoopId = requestAnimationFrame(processFrame);
  }

  private handleResults = (results: any): void => {
    const targetW = this.videoElement.videoWidth || 320;
    const targetH = this.videoElement.videoHeight || 240;
    if (this.pipCanvas.width !== targetW) this.pipCanvas.width = targetW;
    if (this.pipCanvas.height !== targetH) this.pipCanvas.height = targetH;

    // Clear and draw camera image to PiP
    this.pipCtx.clearRect(0, 0, this.pipCanvas.width, this.pipCanvas.height);
    if (results.image) {
      this.pipCtx.drawImage(results.image, 0, 0, this.pipCanvas.width, this.pipCanvas.height);
    }

    const multiHandLandmarks: HandLandmarks[] = results.multiHandLandmarks || [];
    this.lastLandmarks = multiHandLandmarks;

    // Draw skeletons
    if (multiHandLandmarks.length > 0) {
      this.drawHandPip(multiHandLandmarks);
    }

    if (this.onResultsCallback) {
      this.onResultsCallback(multiHandLandmarks, results.image);
    }
  };

  /**
   * Draw skeletal joint connections on the Picture-in-Picture monitor
   */
  private drawHandPip(allHands: HandLandmarks[]): void {
    this.pipCtx.lineWidth = 2;

    const connections: [number, number][] = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4], // Thumb
      [0, 5],
      [5, 6],
      [6, 7],
      [7, 8], // Index
      [0, 9],
      [9, 10],
      [10, 11],
      [11, 12], // Middle
      [0, 13],
      [13, 14],
      [14, 15],
      [15, 16], // Ring
      [0, 17],
      [17, 18],
      [18, 19],
      [19, 20], // Pinky
      [5, 9],
      [9, 13],
      [13, 17] // Palm bridge
    ];

    allHands.forEach((landmarks) => {
      // Connections
      this.pipCtx.strokeStyle = 'rgba(0, 242, 254, 0.6)';
      connections.forEach(([i, j]) => {
        const p1 = landmarks[i];
        const p2 = landmarks[j];
        if (p1 && p2) {
          this.pipCtx.beginPath();
          this.pipCtx.moveTo(p1.x * this.pipCanvas.width, p1.y * this.pipCanvas.height);
          this.pipCtx.lineTo(p2.x * this.pipCanvas.width, p2.y * this.pipCanvas.height);
          this.pipCtx.stroke();
        }
      });

      // Key Joints
      landmarks.forEach((p, idx) => {
        this.pipCtx.fillStyle = idx === 4 || idx === 8 ? '#ff0844' : '#00f5a0';
        this.pipCtx.beginPath();
        this.pipCtx.arc(
          p.x * this.pipCanvas.width,
          p.y * this.pipCanvas.height,
          idx === 4 || idx === 8 ? 4 : 2.5,
          0,
          Math.PI * 2
        );
        this.pipCtx.fill();
      });
    });
  }

  public isRunning(): boolean {
    return this.isTracking;
  }

  public stop(): void {
    this.sessionToken++;
    this.isTracking = false;
    this.isProcessingFrame = false;
    this.lastLandmarks = [];
    if (this.frameLoopId !== null) {
      cancelAnimationFrame(this.frameLoopId);
      this.frameLoopId = null;
    }
    try {
      this.handsInstance?.close?.();
    } catch {
      // ignore
    }
    this.handsInstance = null;
    const stream = this.videoElement.srcObject as MediaStream | null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      this.videoElement.srcObject = null;
    }
  }
}
