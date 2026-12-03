import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CommandBus } from '../../../src/core/CommandBus';
import { UniverseControls } from '../../../src/ui/UniverseControls';
import { ChronoScrubberHUD } from '../../../src/ui/ChronoScrubberHUD';
import { ShortcutsModal } from '../../../src/ui/ShortcutsModal';
import { UniverseSnapshot } from '../../../src/types/universe';

function makeSnapshot(overrides: Partial<UniverseSnapshot> = {}): UniverseSnapshot {
  return {
    time: 5.0,
    tickCount: 300,
    isPaused: false,
    timeScale: 1.0,
    activePreset: 'SOLAR_SYSTEM',
    entities: [],
    particles: {
      types: new Uint8Array(0),
      positions: new Float32Array(0),
      velocities: new Float32Array(0),
      colors: new Float32Array(0),
      targetColors: new Float32Array(0),
      sizes: new Float32Array(0),
      energies: new Float32Array(0),
      healths: new Float32Array(0),
      lifetimes: new Float32Array(0),
      ages: new Float32Array(0),
      reproductionThresholds: new Float32Array(0),
      energyConsumptionRates: new Float32Array(0),
      attractionPreferences: new Float32Array(0),
      count: 12000,
      maxCount: 20000
    },
    ecosystemStats: {
      population: 100,
      energyCount: 2000,
      matterCount: 9900,
      births: 10,
      deaths: 2,
      averageEnergy: 1.2,
      averageAge: 4.5,
      averageHealth: 0.95,
      populationGrowth: 0.5
    },
    dominantBodiesCount: 1,
    totalMass: 100,
    totalEnergy: 1000,
    integratorMode: 'VERLET',
    chrono: {
      mode: 'LIVE',
      isLive: true,
      currentSimTime: 5.0,
      oldestSimTime: 0.0,
      newestSimTime: 5.0,
      timeOffsetSec: 0,
      totalRecordedFrames: 150,
      currentFrameIndex: 149,
      bufferCapacity: 360,
      markersCount: 0
    },
    ...overrides
  };
}

describe('UI Controls & Modals Integration Tests', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    CommandBus.getInstance().clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    CommandBus.getInstance().clear();
  });

  it('syncs UniverseControls pause glow and resets gravity slider on preset switch', () => {
    const bus = CommandBus.getInstance();
    new UniverseControls(bus);

    const slider = document.getElementById('slider-uni-gravity') as HTMLInputElement;
    const gravityVal = document.getElementById('uni-gravity-val') as HTMLElement;
    const pauseBtn = document.getElementById('btn-uni-pause') as HTMLButtonElement;

    bus.dispatch('SET_GRAVITY', { gravityConstant: 2.5 }, 'UI');
    expect(slider.value).toBe('2.5');
    expect(gravityVal.textContent).toBe('2.5×');

    bus.dispatch('SET_UNIVERSE_PRESET', { preset: 'SOLAR_SYSTEM' }, 'UI');
    expect(slider.value).toBe('1.0');
    expect(gravityVal.textContent).toBe('1.0×');

    bus.dispatch('TOGGLE_PAUSE', { paused: true }, 'UI');
    expect(pauseBtn.classList.contains('active-glow')).toBe(true);
    bus.dispatch('TOGGLE_PAUSE', { paused: false }, 'UI');
    expect(pauseBtn.classList.contains('active-glow')).toBe(false);
  });

  it('updates ChronoScrubberHUD rewind button label even when mode changes at identical offset', () => {
    const bus = CommandBus.getInstance();
    const hud = new ChronoScrubberHUD(bus);
    const rewindText = document.getElementById('chrono-rewind-text') as HTMLElement;

    hud.update(
      makeSnapshot({
        chrono: {
          mode: 'REVERSE',
          isLive: false,
          currentSimTime: 3.0,
          oldestSimTime: 0,
          newestSimTime: 5.0,
          timeOffsetSec: -2.0,
          totalRecordedFrames: 150,
          currentFrameIndex: 90,
          bufferCapacity: 360,
          markersCount: 0
        }
      })
    );
    expect(rewindText.textContent).toBe('Pause ⏪');

    hud.update(
      makeSnapshot({
        chrono: {
          mode: 'SCRUBBING',
          isLive: false,
          currentSimTime: 3.0,
          oldestSimTime: 0,
          newestSimTime: 5.0,
          timeOffsetSec: -2.0,
          totalRecordedFrames: 150,
          currentFrameIndex: 90,
          bufferCapacity: 360,
          markersCount: 0
        }
      })
    );
    expect(rewindText.textContent).toBe('Rewind');
  });

  it('renders ShortcutsModal with self-contained stylesheet even without WorldGenStudio', () => {
    const modal = new ShortcutsModal();
    expect(document.getElementById('shortcuts-modal-styles')).not.toBeNull();
    expect(document.getElementById('shortcuts-guide-modal')).not.toBeNull();

    expect(modal.toggle()).toBe(true);
    expect(document.getElementById('shortcuts-guide-modal')!.style.display).toBe('flex');
    modal.hide();
    expect(document.getElementById('shortcuts-guide-modal')!.style.display).toBe('none');
  });
});
