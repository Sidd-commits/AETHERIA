import { UniverseEntity, CosmicParticleBuffer, Vector3D } from '../../types/entity';
import { UniverseConfig } from '../../types/universe';

/**
 * Gravity System
 * Implements softened celestial N-body gravity with dominant mass well optimization
 * and Keplerian orbital mechanics.
 */
export class GravitySystem {
  private readonly softeningSquared: number = 0.25;
  private readonly maxCachedWells: number = 64;
  private wellX = new Float64Array(64);
  private wellY = new Float64Array(64);
  private wellZ = new Float64Array(64);
  private wellInfRSq = new Float64Array(64);
  private wellInvInfR = new Float64Array(64);
  private wellForceScalar = new Float64Array(64);
  private wellIsBH = new Uint8Array(64);
  private wellAccRSq = new Float64Array(64);
  private wellSwirlBase = new Float64Array(64);

  /**
   * Update gravitational acceleration for all active celestial entities
   */
  public updateEntityGravity(entities: UniverseEntity[], config: UniverseConfig, dt: number): void {
    const G = config.gravityConstant;
    const count = entities.length;

    // Reset accelerations
    for (let i = 0; i < count; i++) {
      entities[i].acceleration.x = 0;
      entities[i].acceleration.y = 0;
      entities[i].acceleration.z = 0;
    }

    // Pairwise gravity between discrete celestial bodies (N is small, e.g. 5-30)
    for (let i = 0; i < count; i++) {
      const eA = entities[i];
      if (eA.isDead || eA.mass <= 0) continue;

      for (let j = i + 1; j < count; j++) {
        const eB = entities[j];
        if (eB.isDead || eB.mass <= 0) continue;

        const dx = eB.position.x - eA.position.x;
        const dy = eB.position.y - eA.position.y;
        const dz = eB.position.z - eA.position.z;
        const distSq = dx * dx + dy * dy + dz * dz + this.softeningSquared;
        const dist = Math.sqrt(distSq);

        const forceMagnitude = (G * eA.mass * eB.mass) / (distSq * dist);

        // a = F / m
        const fx = forceMagnitude * dx;
        const fy = forceMagnitude * dy;
        const fz = forceMagnitude * dz;

        eA.acceleration.x += fx / eA.mass;
        eA.acceleration.y += fy / eA.mass;
        eA.acceleration.z += fz / eA.mass;

        eB.acceleration.x -= fx / eB.mass;
        eB.acceleration.y -= fy / eB.mass;
        eB.acceleration.z -= fz / eB.mass;
      }
    }

    // Integrate velocities and positions (Verlet / Semi-implicit Euler)
    const isVerlet = config.integratorMode === 'VERLET';

    for (let i = 0; i < count; i++) {
      const e = entities[i];
      if (e.isDead) continue;

      if (isVerlet) {
        // Symplectic Velocity-Verlet position advancement
        const halfDtSq = 0.5 * dt * dt;
        e.position.x += e.velocity.x * dt + e.acceleration.x * halfDtSq;
        e.position.y += e.velocity.y * dt + e.acceleration.y * halfDtSq;
        e.position.z += e.velocity.z * dt + e.acceleration.z * halfDtSq;

        e.velocity.x += e.acceleration.x * dt;
        e.velocity.y += e.acceleration.y * dt;
        e.velocity.z += e.acceleration.z * dt;
      } else {
        // Semi-implicit Euler
        e.velocity.x += e.acceleration.x * dt;
        e.velocity.y += e.acceleration.y * dt;
        e.velocity.z += e.acceleration.z * dt;

        e.position.x += e.velocity.x * dt;
        e.position.y += e.velocity.y * dt;
        e.position.z += e.velocity.z * dt;
      }
    }
  }

  /**
   * Apply dominant gravitational mass wells to the massive particle buffer (O(N_wells * N_particles))
   */
  public updateParticleGravity(
    buffer: CosmicParticleBuffer,
    dominantBodies: UniverseEntity[],
    config: UniverseConfig,
    dt: number
  ): void {
    const G = config.gravityConstant;
    const { count, positions, velocities } = buffer;
    const wellsCount = dominantBodies.length;

    if (wellsCount === 0 || count === 0) return;

    // Pre-cache active well scalars once per tick outside the N-particle loop
    let activeWells = 0;
    for (let w = 0; w < wellsCount && activeWells < this.maxCachedWells; w++) {
      const well = dominantBodies[w];
      if (well.isDead) continue;

      const isBH = well.type === 'BLACK_HOLE';
      const influenceRadius = well.gravitationalInfluenceRadius || (isBH ? 28.0 : 45.0);
      const accretionStrength = well.accretionStrength || 1.0;
      const pullMult = isBH ? config.blackHolePullForce * accretionStrength : 1.0;

      this.wellX[activeWells] = well.position.x;
      this.wellY[activeWells] = well.position.y;
      this.wellZ[activeWells] = well.position.z;
      this.wellInfRSq[activeWells] = influenceRadius * influenceRadius;
      this.wellInvInfR[activeWells] = 1.0 / influenceRadius;
      this.wellForceScalar[activeWells] = G * well.mass * pullMult;
      this.wellIsBH[activeWells] = isBH ? 1 : 0;

      if (isBH) {
        const accThreshold = (well.accretionRadius || well.radius * 3.8) * 2.2;
        this.wellAccRSq[activeWells] = accThreshold * accThreshold;
        this.wellSwirlBase[activeWells] =
          Math.sqrt(Math.max(0, G * well.mass)) * 0.45 * accretionStrength;
      }
      activeWells++;
    }

    if (activeWells === 0) return;

    for (let p = 0; p < count; p++) {
      const p3 = p * 3;
      const px = positions[p3];
      const py = positions[p3 + 1];
      const pz = positions[p3 + 2];

      let ax = 0;
      let ay = 0;
      let az = 0;

      for (let w = 0; w < activeWells; w++) {
        const dx = this.wellX[w] - px;
        const dy = this.wellY[w] - py;
        const dz = this.wellZ[w] - pz;
        const distSq = dx * dx + dy * dy + dz * dz + this.softeningSquared;

        // Early squared-distance cull before any sqrt
        if (distSq > this.wellInfRSq[w]) continue;

        const dist = Math.sqrt(distSq);

        // Smooth cubic boundary falloff
        const normDist = dist * this.wellInvInfR[w];
        const falloff = 1.0 - normDist * normDist * (3.0 - 2.0 * normDist);

        // Radial Gravitational Force
        const force = (this.wellForceScalar[w] / (distSq * dist)) * falloff;
        ax += force * dx;
        ay += force * dy;
        az += force * dz;

        // Tangential orbital velocity swirl for black holes
        if (this.wellIsBH[w] === 1 && distSq < this.wellAccRSq[w]) {
          const dist2D = Math.hypot(dx, dz) || 0.001;
          const orbitSpeed = (this.wellSwirlBase[w] / Math.sqrt(Math.max(0.4, dist))) * falloff;
          ax += (-dz / dist2D) * orbitSpeed;
          az += (dx / dist2D) * orbitSpeed;
        }
      }

      velocities[p3] += ax * dt;
      velocities[p3 + 1] += ay * dt;
      velocities[p3 + 2] += az * dt;

      // Integration (Semi-implicit Euler)
      positions[p3] += velocities[p3] * dt;
      positions[p3 + 1] += velocities[p3 + 1] * dt;
      positions[p3 + 2] += velocities[p3 + 2] * dt;
    }
  }

  /**
   * Helper: Calculate stable Keplerian circular orbit velocity
   */
  public calculateOrbitalVelocity(
    centralBody: UniverseEntity,
    orbitRadius: number,
    orbitPlaneNormal: Vector3D = { x: 0, y: 1, z: 0 },
    G: number = 1.0
  ): Vector3D {
    const speed = Math.sqrt((G * centralBody.mass) / Math.max(0.1, orbitRadius));
    // Vector perpendicular to orbit radius in orbital plane
    return {
      x: -orbitPlaneNormal.z * speed,
      y: 0,
      z: orbitPlaneNormal.x * speed || speed
    };
  }
}
