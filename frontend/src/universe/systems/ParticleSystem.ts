import { CosmicParticleBuffer, UniverseEntity } from '../../types/entity';
import { UniverseConfig } from '../../types/universe';

/**
 * Particle System
 * Manages high-performance typed buffer arrays for cosmic dust,
 * accretion disk spiral flows, stellar winds, and debris particles.
 */
export class ParticleSystem {
  private buffer: CosmicParticleBuffer;
  private bhXPool = new Float64Array(64);
  private bhZPool = new Float64Array(64);
  private seededCount: number = 0;

  constructor(maxParticles: number = 20000) {
    this.buffer = {
      types: new Uint8Array(maxParticles),
      positions: new Float32Array(maxParticles * 3),
      velocities: new Float32Array(maxParticles * 3),
      colors: new Float32Array(maxParticles * 3),
      targetColors: new Float32Array(maxParticles * 3),
      sizes: new Float32Array(maxParticles),
      energies: new Float32Array(maxParticles),
      healths: new Float32Array(maxParticles),
      lifetimes: new Float32Array(maxParticles),
      ages: new Float32Array(maxParticles),
      reproductionThresholds: new Float32Array(maxParticles),
      energyConsumptionRates: new Float32Array(maxParticles),
      attractionPreferences: new Float32Array(maxParticles),
      count: 0,
      maxCount: maxParticles
    };
  }

  public getBuffer(): CosmicParticleBuffer {
    return this.buffer;
  }

  public getParticleCount(): number {
    return this.buffer.count;
  }

  public getMaxCapacity(): number {
    return this.buffer.maxCount;
  }

  public setActiveCount(count: number): void {
    const nextCount = Math.max(100, Math.min(this.buffer.maxCount, Math.round(count)));
    // Seed newly expanded particle slots cleanly so scaling up quality avoids (0,0,0) singularity blobs
    if (nextCount > this.seededCount) {
      for (let i = this.seededCount; i < nextCount; i++) {
        const i3 = i * 3;
        const r = 2.0 + Math.random() * 14.0;
        const theta = Math.random() * Math.PI * 2;
        const y = (Math.random() - 0.5) * 0.5;
        this.buffer.positions[i3] = Math.cos(theta) * r;
        this.buffer.positions[i3 + 1] = y;
        this.buffer.positions[i3 + 2] = Math.sin(theta) * r;

        const speed = Math.sqrt(60.0 / r);
        this.buffer.velocities[i3] = -Math.sin(theta) * speed;
        this.buffer.velocities[i3 + 1] = 0;
        this.buffer.velocities[i3 + 2] = Math.cos(theta) * speed;

        if (this.seededCount > 0) {
          const src = i % this.seededCount;
          const src3 = src * 3;
          this.buffer.colors[i3] = this.buffer.colors[src3];
          this.buffer.colors[i3 + 1] = this.buffer.colors[src3 + 1];
          this.buffer.colors[i3 + 2] = this.buffer.colors[src3 + 2];
        } else {
          this.buffer.colors[i3] = 0.0;
          this.buffer.colors[i3 + 1] = 0.9;
          this.buffer.colors[i3 + 2] = 1.0;
        }
        this.buffer.types[i] = 0;
        this.buffer.sizes[i] = 0.18 + Math.random() * 0.14;
        this.buffer.energies[i] = 1.0;
        this.buffer.healths[i] = 1.0;
        this.buffer.lifetimes[i] = Infinity;
        this.buffer.ages[i] = 0;
      }
      this.seededCount = nextCount;
    }
    this.buffer.count = nextCount;
  }

  public markSeeded(count: number): void {
    this.seededCount = Math.max(0, Math.min(this.buffer.maxCount, count));
  }

  /**
   * Apply a new color palette to cosmic substrate particles (preserving living organisms & radiant energy sparks)
   */
  public applyPalette(hexColors: string[]): void {
    if (!hexColors || hexColors.length === 0) return;
    const parsed = hexColors.map((hex) => {
      const clean = hex.replace('#', '');
      const num = parseInt(clean, 16);
      return {
        r: ((num >> 16) & 255) / 255,
        g: ((num >> 8) & 255) / 255,
        b: (num & 255) / 255
      };
    });

    const { count, types, colors, targetColors } = this.buffer;
    for (let i = 0; i < count; i++) {
      // Only recolor matter/cosmic dust substrate so bioluminescent organisms and energy retain telemetry contrast
      if (types[i] === 0) {
        const c = parsed[i % parsed.length];
        const i3 = i * 3;
        colors[i3] = c.r;
        colors[i3 + 1] = c.g;
        colors[i3 + 2] = c.b;
        targetColors[i3] = c.r;
        targetColors[i3 + 1] = c.g;
        targetColors[i3 + 2] = c.b;
      }
    }
  }

  /**
   * Reset and seed particle buffer with a specific distribution pattern
   */
  public seedAccretionDisk(
    center: { x: number; y: number; z: number },
    innerRadius: number,
    outerRadius: number,
    count: number,
    color: [number, number, number] = [0.0, 0.95, 1.0],
    centralMass: number = 60.0
  ): void {
    const num = Math.min(count, this.buffer.maxCount);
    this.buffer.count = num;
    this.seededCount = num;

    for (let i = 0; i < num; i++) {
      const i3 = i * 3;
      const r = innerRadius + Math.random() * (outerRadius - innerRadius);
      const theta = Math.random() * Math.PI * 2;
      const heightNoise = (Math.random() - 0.5) * 0.15 * (r / outerRadius);

      this.buffer.positions[i3] = center.x + Math.cos(theta) * r;
      this.buffer.positions[i3 + 1] = center.y + heightNoise;
      this.buffer.positions[i3 + 2] = center.z + Math.sin(theta) * r;

      // Keplerian orbital velocity scaled to central mass
      const speed = Math.sqrt(Math.max(0.1, centralMass) / Math.max(0.2, r));
      this.buffer.velocities[i3] = -Math.sin(theta) * speed;
      this.buffer.velocities[i3 + 1] = 0;
      this.buffer.velocities[i3 + 2] = Math.cos(theta) * speed;

      // Color gradient
      const t = (r - innerRadius) / (outerRadius - innerRadius);
      this.buffer.colors[i3] = color[0] * (1 - t) + 1.0 * t;
      this.buffer.colors[i3 + 1] = color[1] * (1 - t) + 0.3 * t;
      this.buffer.colors[i3 + 2] = color[2] * (1 - t) + 0.1 * t;

      this.buffer.sizes[i] = 0.18 + Math.random() * 0.16;
      this.buffer.energies[i] = 1.0;
      this.buffer.lifetimes[i] = Infinity;
      this.buffer.ages[i] = 0;
    }
  }

  /**
   * Seed Fibonacci spherical particle lattice
   */
  public seedSphericalLattice(
    center: { x: number; y: number; z: number },
    radius: number,
    count: number
  ): void {
    const num = Math.max(0, Math.min(count, this.buffer.maxCount));
    this.buffer.count = num;
    this.seededCount = num;
    if (num === 0) return;
    const phi = Math.PI * (3 - Math.sqrt(5)); // Golden angle

    for (let i = 0; i < num; i++) {
      const i3 = i * 3;
      const y = num === 1 ? 0 : 1 - (i / (num - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = phi * i;

      const rNoise = radius * (0.92 + Math.random() * 0.16);
      const x = center.x + Math.cos(theta) * radiusAtY * rNoise;
      const posY = center.y + y * rNoise;
      const z = center.z + Math.sin(theta) * radiusAtY * rNoise;

      this.buffer.positions[i3] = x;
      this.buffer.positions[i3 + 1] = posY;
      this.buffer.positions[i3 + 2] = z;

      this.buffer.velocities[i3] = 0;
      this.buffer.velocities[i3 + 1] = 0;
      this.buffer.velocities[i3 + 2] = 0;

      // Default hue
      this.buffer.colors[i3] = 0.0;
      this.buffer.colors[i3 + 1] = 0.95;
      this.buffer.colors[i3 + 2] = 1.0;

      this.buffer.sizes[i] = 0.22 + Math.random() * 0.14;
      this.buffer.energies[i] = 1.0;
      this.buffer.lifetimes[i] = Infinity;
      this.buffer.ages[i] = 0;
    }
  }

  /**
   * Update particle dynamics: velocity damping, vortex swirling around black holes, and boundary bounds
   * Highly optimized for 10,000 - 20,000+ particles with minimal branching.
   */
  public update(
    blackHoles: UniverseEntity[],
    config: UniverseConfig,
    dt: number,
    elapsedTime: number
  ): void {
    const { count, positions, velocities, energies } = this.buffer;
    const damping = Math.pow(config.collisionDamping, dt * 60);
    const bounds = config.universeBounds;
    const negBounds = -bounds;

    const numBH = blackHoles.length;
    let activeBHCount = 0;
    for (let b = 0; b < numBH && activeBHCount < 64; b++) {
      if (!blackHoles[b].isDead) {
        this.bhXPool[activeBHCount] = blackHoles[b].position.x;
        this.bhZPool[activeBHCount] = blackHoles[b].position.z;
        activeBHCount++;
      }
    }

    const waveTime = elapsedTime * 1.5;
    const waveStep = 0.08;
    const cosStep = Math.cos(waveStep);
    const sinStep = Math.sin(waveStep);
    let sinWave = 0;
    let cosWave = 1;

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;

      // Velocity Damping
      velocities[i3] *= damping;
      velocities[i3 + 1] *= damping;
      velocities[i3 + 2] *= damping;

      const px = positions[i3];
      const pz = positions[i3 + 2];

      // Swirling torque near black holes (check squared distance before sqrt)
      if (activeBHCount > 0) {
        for (let b = 0; b < activeBHCount; b++) {
          const dx = px - this.bhXPool[b];
          const dz = pz - this.bhZPool[b];
          const dist2DSq = dx * dx + dz * dz;

          if (dist2DSq < 64.0 && dist2DSq > 0.09) {
            const dist2D = Math.sqrt(dist2DSq);
            const swirlSpeed = (1.8 / dist2D) * dt;
            // Tangential swirl force (-z, x)
            velocities[i3] += (-dz / dist2D) * swirlSpeed;
            velocities[i3 + 2] += (dx / dist2D) * swirlSpeed;
          }
        }
      }

      // Trig-recurrence undulation wave (re-synced every 256 particles for precision with 99.6% fewer Math.sin calls)
      if ((i & 255) === 0) {
        const theta = waveTime + i * waveStep;
        sinWave = Math.sin(theta);
        cosWave = Math.cos(theta);
      } else {
        const nextSin = sinWave * cosStep + cosWave * sinStep;
        cosWave = cosWave * cosStep - sinWave * sinStep;
        sinWave = nextSin;
      }
      positions[i3 + 1] += sinWave * 0.002;

      // Boundary soft reflection
      if (px > bounds || px < negBounds) velocities[i3] *= -0.8;
      if (positions[i3 + 1] > bounds || positions[i3 + 1] < negBounds) velocities[i3 + 1] *= -0.8;
      if (pz > bounds || pz < negBounds) velocities[i3 + 2] *= -0.8;

      // Energy recovery
      if (energies[i] < 1.0) {
        energies[i] = Math.min(1.0, energies[i] + 0.1 * dt);
      }
    }
  }
}
