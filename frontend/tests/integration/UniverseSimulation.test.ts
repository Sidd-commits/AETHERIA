import { describe, it, expect, beforeEach } from 'vitest';
import { UniverseEngine } from '../../src/universe/UniverseEngine';

describe('UniverseEngine Multi-Tick Integration Tests', () => {
  let engine: UniverseEngine;

  beforeEach(() => {
    engine = new UniverseEngine();
  });

  it('should initialize default solar system with central star and orbiting planets', () => {
    const snapshot = engine.getSnapshot();

    expect(snapshot.entities.length).toBeGreaterThanOrEqual(5);
    const star = snapshot.entities.find((e) => e.type === 'STAR');
    expect(star).toBeDefined();
    expect(star?.mass).toBeGreaterThan(50);

    const planets = snapshot.entities.filter((e) => e.type === 'PLANET');
    expect(planets.length).toBeGreaterThanOrEqual(4);
  });

  it('should deterministically advance celestial positions and particle states over 60 ticks', () => {
    const initialSnapshot = engine.getSnapshot();
    const initialPlanetPos = { ...initialSnapshot.entities[1].position };

    // Advance 1.0 second in real time
    for (let i = 0; i < 60; i++) {
      engine.step(1 / 60);
    }

    const advancedSnapshot = engine.getSnapshot();
    const updatedPlanetPos = advancedSnapshot.entities[1].position;

    // Body should have orbited and changed position
    const movedDistance = Math.hypot(
      updatedPlanetPos.x - initialPlanetPos.x,
      updatedPlanetPos.y - initialPlanetPos.y,
      updatedPlanetPos.z - initialPlanetPos.z
    );

    expect(movedDistance).toBeGreaterThan(0.01);
    expect(advancedSnapshot.tickCount).toBeGreaterThanOrEqual(59);
    expect(advancedSnapshot.time).toBeGreaterThan(0.9);
  });

  it('should simulate ecosystem metabolism and organism population dynamics', () => {
    const initialStats = engine.getEcosystemStats();
    expect(initialStats).toBeDefined();
    expect(initialStats.population).toBeGreaterThanOrEqual(0);

    // Step simulation
    for (let i = 0; i < 30; i++) {
      engine.step(1 / 60);
    }

    const updatedStats = engine.getEcosystemStats();
    expect(updatedStats.averageAge).toBeGreaterThanOrEqual(0);
    expect(updatedStats.averageEnergy).toBeGreaterThanOrEqual(0);
  });

  it('should cleanly apply black hole spawn and gravitational restructuring', () => {
    const initialEntitiesCount = engine.getSnapshot().entities.length;

    engine.spawnBlackHole({ position: { x: 0, y: 0, z: 0 }, mass: 200, radius: 2.5 });

    const snapshot = engine.getSnapshot();
    const blackHoles = snapshot.entities.filter((e) => e.type === 'BLACK_HOLE');

    expect(blackHoles.length).toBe(1);
    expect(snapshot.entities.length).toBe(initialEntitiesCount + 1);
    expect(blackHoles[0].mass).toBe(200);
  });

  it('should align orbits around center on command', () => {
    engine.alignOrbits({ x: 0, y: 0, z: 0 }, 1.0);

    // After orbit alignment, all planets should have non-zero tangential velocity
    const snapshot = engine.getSnapshot();
    const planets = snapshot.entities.filter((e) => e.type === 'PLANET');

    for (const p of planets) {
      const speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
      expect(speed).toBeGreaterThan(0);
    }
  });

  it('should trigger supernova and disperse high energy particles', () => {
    engine.triggerSupernova(2.0, { x: 0, y: 0, z: 0 });

    // Step physics to simulate explosion shockwave
    engine.step(1 / 60);

    const snapshot = engine.getSnapshot();
    const buffer = snapshot.particles;
    // Verify some particles gained high outward velocities
    let maxSpeed = 0;
    for (let i = 0; i < 100; i++) {
      const vx = buffer.velocities[i * 3];
      const vy = buffer.velocities[i * 3 + 1];
      const vz = buffer.velocities[i * 3 + 2];
      const speed = Math.hypot(vx, vy, vz);
      if (speed > maxSpeed) maxSpeed = speed;
    }

    expect(maxSpeed).toBeGreaterThan(0.5);
  });

  it('should create AI planets in stable non-zero orbits and apply cosmic palettes dynamically', () => {
    const planet = engine.createPlanet({ name: 'Kepler-Nova', orbitalRadius: 5.0 });
    const speed = Math.hypot(planet.velocity.x, planet.velocity.y, planet.velocity.z);
    const dist = Math.hypot(planet.position.x, planet.position.z);

    expect(dist).toBeCloseTo(5.0, 1);
    expect(speed).toBeGreaterThan(1.0);

    // Recolor substrate particles with Void Ultraviolet palette (index 0: '#6b11ff')
    engine.applyPalette(0);
    const buffer = engine.getSnapshot().particles;
    let foundMatterRecolor = false;
    for (let i = 0; i < buffer.count; i++) {
      if (buffer.types[i] === 0) {
        // Violet has dominant blue channel (~1.0) and non-zero red
        expect(buffer.colors[i * 3 + 2]).toBeGreaterThan(0.3);
        foundMatterRecolor = true;
        break;
      }
    }
    expect(foundMatterRecolor).toBe(true);
  });

  it('resets gravitational constant back to 1.0 equilibrium on default preset reset', () => {
    engine.setGravity(3.2);
    expect(engine.getConfig().gravityConstant).toBe(3.2);

    engine.reset();
    expect(engine.getConfig().gravityConstant).toBe(1.0);
  });

  it('scales cleanly to 20,000 active particles across multi-tick simulation without NaNs', () => {
    engine.setActiveParticleCount(20000);
    engine.reset();
    expect(engine.getSnapshot().particles.count).toBe(20000);

    for (let i = 0; i < 10; i++) {
      engine.step(1 / 60);
    }

    const buffer = engine.getSnapshot().particles;
    expect(buffer.count).toBe(20000);
    for (let i = 0; i < buffer.count * 3; i++) {
      expect(Number.isFinite(buffer.positions[i])).toBe(true);
      expect(Number.isFinite(buffer.velocities[i])).toBe(true);
    }
  }, 15000);

  it('restores default gravity on loadPreset after high-gravity custom generation and scales resetEcosystem proportionally', () => {
    engine.generateFromConfig({
      theme: 'chaotic',
      colorPalette: 'fire',
      stars: 2,
      planets: 3,
      blackHoles: 1,
      gravity: 2.8,
      energyDensity: 0.9,
      formationRate: 0.8,
      seedOrganisms: true
    });
    expect(engine.getConfig().gravityConstant).toBe(2.8);

    engine.loadPreset('SOLAR_SYSTEM');
    expect(engine.getConfig().gravityConstant).toBe(1.0);

    engine.setActiveParticleCount(12000);
    engine.resetEcosystem();
    expect(engine.getEcosystemStats().population).toBe(Math.round(12000 * 0.08));
  });

  it('scopes destroyEntity cleanly to ALL_PLANETS or ASTEROID without wiping stars or black holes', () => {
    engine.spawnBlackHole({ position: { x: 3, y: 0, z: 3 } });
    const initialAsteroids = engine.getEntities().filter((e) => !e.isDead && e.type === 'ASTEROID').length;
    const initialPlanets = engine.getEntities().filter((e) => !e.isDead && e.type === 'PLANET').length;

    expect(initialAsteroids).toBeGreaterThan(0);
    expect(initialPlanets).toBeGreaterThan(0);

    // Destroying one asteroid must not kill planets
    const destroyedAst = engine.destroyEntity({ targetType: 'ASTEROID' });
    expect(destroyedAst).toBe(1);
    expect(engine.getEntities().filter((e) => !e.isDead && e.type === 'PLANET').length).toBe(initialPlanets);

    // ALL_PLANETS even with all: true must leave Black Holes and Stars untouched
    engine.destroyEntity({ targetType: 'ALL_PLANETS', all: true });
    expect(engine.getEntities().filter((e) => !e.isDead && e.type === 'PLANET').length).toBe(0);
    expect(engine.getEntities().filter((e) => !e.isDead && e.type === 'BLACK_HOLE').length).toBe(1);
    expect(engine.getEntities().filter((e) => !e.isDead && e.type === 'STAR').length).toBe(1);
  });

  it('initializes expanded particle buffer slots without zero-origin singularity blobs and freezes scrubbed ChronoWarp frames', () => {
    engine.setActiveParticleCount(16000);
    const snap = engine.getSnapshot();
    const lastIdx = 15999;
    expect(snap.particles.sizes[lastIdx]).toBeGreaterThan(0);
    expect(
      snap.particles.positions[lastIdx * 3] !== 0 || snap.particles.positions[lastIdx * 3 + 2] !== 0
    ).toBe(true);

    // Preset load should not synthesize a phantom event bookmark
    expect(engine.getChronoState().markersCount).toBe(0);

    for (let i = 0; i < 10; i++) {
      engine.step(1 / 60);
    }
    engine.scrubSimulationTimeline(0.2);
    const scrubbedTime = engine.getSnapshot().time;
    expect(engine.getChronoState().mode).toBe('SCRUBBING');

    // Subsequent live steps while SCRUBBING must hold the scrubbed historical frame frozen
    engine.step(1 / 60);
    expect(engine.getSnapshot().time).toBe(scrubbedTime);

    engine.resumeLiveSimulation();
    engine.step(1 / 60);
    expect(engine.getSnapshot().time).toBeGreaterThan(scrubbedTime);
  });
});
