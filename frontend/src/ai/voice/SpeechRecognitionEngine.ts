/**
 * Browser Speech Recognition Engine
 * Interfaces with Web Speech API (webkitSpeechRecognition / SpeechRecognition)
 * Provides audio activity detection for waveform animations, multi-subscriber callbacks,
 * and automatic lifecycle resilience.
 */

export interface SpeechRecognitionCallbacks {
  onStart?: () => void;
  onInterim?: (transcript: string) => void;
  onFinal?: (transcript: string) => void;
  onError?: (errorMsg: string) => void;
  onEnd?: () => void;
  onAudioLevel?: (level: number) => void; // 0.0 - 1.0
}

export class SpeechRecognitionEngine {
  private recognition: any = null;
  private isListening: boolean = false;
  private isSupported: boolean = false;
  private listeners: Set<SpeechRecognitionCallbacks> = new Set();
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private microphoneStream: MediaStream | null = null;
  private animFrameId: number | null = null;
  private shouldRestart: boolean = false;
  private isStartingAudio: boolean = false;
  private consecutiveRestarts: number = 0;
  private lastStartTimestamp: number = 0;
  private restartTimerId: number | null = null;

  constructor() {
    this.initRecognition();
  }

  private initRecognition(): void {
    const SpeechRecognitionClass =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognitionClass) {
      this.isSupported = true;
      try {
        this.recognition = new SpeechRecognitionClass();
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.lang = 'en-US';
        this.recognition.maxAlternatives = 1;

        this.recognition.onstart = () => {
          if (!this.isListening) {
            this.isListening = true;
            this.notifyAll((cb) => cb.onStart?.());
            this.startAudioAnalysis();
          }
        };

        this.recognition.onresult = (event: any) => {
          let interimTranscript = '';
          let finalTranscript = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const item = event.results[i];
            const transcript = item[0]?.transcript || '';
            if (item.isFinal) {
              finalTranscript += transcript;
            } else {
              interimTranscript += transcript;
            }
          }

          if (interimTranscript) {
            this.notifyAll((cb) => cb.onInterim?.(interimTranscript));
          }

          if (finalTranscript && finalTranscript.trim().length > 0) {
            const cleanFinal = finalTranscript.trim();
            this.notifyAll((cb) => cb.onFinal?.(cleanFinal));
          }
        };

        this.recognition.onerror = (event: any) => {
          let msg = 'Speech recognition error.';
          if (event.error === 'not-allowed') {
            msg =
              'Microphone permission denied. Click the lock/settings icon in your browser URL bar to allow microphone access.';
            this.shouldRestart = false;
          } else if (event.error === 'no-speech') {
            msg = 'Listening for speech...';
            // Do not treat silence as fatal error
            return;
          } else if (event.error === 'audio-capture') {
            msg = 'No microphone device found.';
            this.shouldRestart = false;
          } else if (event.error === 'network' || event.error === 'service-not-allowed') {
            msg = 'Speech recognition network or service unavailable. Use text prompt fallback.';
            this.shouldRestart = false;
          }

          this.notifyAll((cb) => cb.onError?.(msg));
        };

        this.recognition.onend = () => {
          if (this.shouldRestart && this.isListening) {
            const elapsed = Date.now() - this.lastStartTimestamp;
            this.consecutiveRestarts = elapsed < 1500 ? this.consecutiveRestarts + 1 : 0;
            if (this.consecutiveRestarts <= 3) {
              const delayMs = this.consecutiveRestarts === 0 ? 150 : this.consecutiveRestarts * 400;
              this.restartTimerId = window.setTimeout(() => {
                this.restartTimerId = null;
                if (!this.shouldRestart || !this.isListening) return;
                try {
                  this.lastStartTimestamp = Date.now();
                  this.recognition.start();
                } catch {
                  this.isListening = false;
                  this.stopAudioAnalysis();
                  this.notifyAll((cb) => cb.onEnd?.());
                }
              }, delayMs);
              return;
            }
            this.shouldRestart = false;
          }
          this.isListening = false;
          this.stopAudioAnalysis();
          this.notifyAll((cb) => cb.onEnd?.());
        };
      } catch (err) {
        this.isSupported = false;
        console.warn('SpeechRecognition initialization failed:', err);
      }
    } else {
      this.isSupported = false;
      console.warn(
        'Web Speech API (webkitSpeechRecognition) is not supported in this browser. Use text prompt fallback.'
      );
    }
  }

  /**
   * Subscribe to speech events (supports multiple subscribers without overwriting)
   */
  public addCallbacks(callbacks: SpeechRecognitionCallbacks): () => void {
    this.listeners.add(callbacks);
    return () => {
      this.listeners.delete(callbacks);
    };
  }

  public isVoiceSupported(): boolean {
    return this.isSupported;
  }

  public getIsSupported(): boolean {
    return this.isSupported;
  }

  public getIsListening(): boolean {
    return this.isListening;
  }

  private notifyAll(fn: (l: SpeechRecognitionCallbacks) => void): void {
    this.listeners.forEach((l) => {
      try {
        fn(l);
      } catch (err) {
        console.warn('Error in SpeechRecognition listener:', err);
      }
    });
  }

  public async start(): Promise<boolean> {
    if (!this.isSupported || !this.recognition) {
      this.notifyAll((cb) =>
        cb.onError?.('Speech recognition is not supported in this browser environment.')
      );
      return false;
    }

    if (this.isListening) return true;

    try {
      this.shouldRestart = true;
      this.consecutiveRestarts = 0;
      this.lastStartTimestamp = Date.now();
      this.recognition.start();
      this.isListening = true;
      this.startAudioAnalysis();
      this.notifyAll((cb) => cb.onStart?.());
      return true;
    } catch (err: any) {
      console.warn('Failed to start speech recognition:', err);
      this.isListening = false;
      this.notifyAll((cb) => cb.onError?.(err?.message || 'Failed to start microphone input.'));
      return false;
    }
  }

  public stop(): void {
    const wasListening = this.isListening;
    this.shouldRestart = false;
    this.isListening = false;
    if (this.restartTimerId !== null) {
      clearTimeout(this.restartTimerId);
      this.restartTimerId = null;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
    }
    this.stopAudioAnalysis();
    if (wasListening) {
      this.notifyAll((cb) => cb.onEnd?.());
    }
  }

  public toggle(): Promise<boolean> {
    if (this.isListening) {
      this.stop();
      return Promise.resolve(false);
    } else {
      return this.start();
    }
  }

  /**
   * Initialize audio analyser for dynamic HUD waveform visualization
   */
  private async startAudioAnalysis(): Promise<void> {
    if (this.isStartingAudio || this.analyser || this.audioContext) return; // Prevent duplicate audio pipelines
    this.isStartingAudio = true;
    let capturedStream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false
      });
      capturedStream = stream;

      // Guard against stop() called while awaiting microphone permission prompt
      if (!this.isListening) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.microphoneStream = stream;
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtxClass) {
        stream.getTracks().forEach((t) => t.stop());
        this.microphoneStream = null;
        return;
      }

      this.audioContext = new AudioCtxClass();
      const source = this.audioContext.createMediaStreamSource(this.microphoneStream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 64;
      source.connect(this.analyser);

      const bufferLength = this.analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const sampleLoop = () => {
        if (!this.isListening || !this.analyser) return;

        this.analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const avg = sum / (bufferLength * 255.0);
        this.notifyAll((cb) => cb.onAudioLevel?.(Math.min(1.0, avg * 2.2)));

        this.animFrameId = requestAnimationFrame(sampleLoop);
      };

      sampleLoop();
    } catch {
      // Release captured stream if AudioContext setup threw
      if (capturedStream) {
        capturedStream.getTracks().forEach((t) => t.stop());
        if (this.microphoneStream === capturedStream) {
          this.microphoneStream = null;
        }
      }
    } finally {
      this.isStartingAudio = false;
    }
  }

  private stopAudioAnalysis(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.microphoneStream) {
      this.microphoneStream.getTracks().forEach((t) => t.stop());
      this.microphoneStream = null;
    }
    if (this.audioContext && this.audioContext.state !== 'closed') {
      try {
        void this.audioContext.close().catch(() => {});
      } catch {
        // ignore
      }
      this.audioContext = null;
    }
    this.analyser = null;
    this.notifyAll((cb) => cb.onAudioLevel?.(0));
  }
}
