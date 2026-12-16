import { UniverseEntity, CosmicParticleBuffer } from '../../types/entity';
import { UniverseConfig } from '../../types/universe';

export interface CollisionEvent {
  bodyA: UniverseEntity;
  bodyB: UniverseEntity;
  impactPoint: { x: number; y: number; z: number };
  relativeVelocity: number;
  energyReleased: number;
}

/**
 * Collision System
 * Handles multi-body spherical collision detection, momentum conservation,
 * impact cratering/fragmentation, and black hole event horizon absorption.
 */
export class CollisionSystem {
  private collisionEvents: CollisionEvent[] = [];

  public getRecentEvents(): CollisionEvent[] {
    const events = [...this.collisionEvents];
    this.collisionEvents = [];
    return events;
  }

  /**
   * Resolve collisions between discrete celestial bodies
   */
  public resolveBodyCollisions(entities: UniverseEntity[], _config: UniverseConfig): void {
    const count = entities.length;

    for (let i = 0; i < count; i++) {
      const eA = entities[i];
      if (eA.isDead || eA.mass <= 0) continue;

      for (let j = i + 1; j < count; j++) {
        const eB = entities[j];
        if (eB.isDead || eB.mass <= 0) continue;

        const dx = eB.position.x - eA.position.x;
        const dy = eB.position.y - eA.position.y;
        const dz = eB.position.z - eA.position.z;
        const dist = Math.hypot(dx, dy, dz);
        const minDist = eA.radius + eB.radius;

        // 1. Black Hole Event Horizon Absorption & Tidal Disruption (Roche Shearing)
        if (eA.type === 'BLACK_HOLE' || eB.type === 'BLACK_HOLE') {
          const bh = eA.type === 'BLACK_HOLE' ? eA : eB;
          const other = eA.type === 'BLACK_HOLE' ? eB : eA;
          const horizonRadius = bh.eventHorizonRadius || bh.radius;

          // Fluid Roche Limit: d_Roche = 1.26 * bh.radius * (bh.mass / other.mass)^(1/3)
          const massRatio = Math.max(1.0, bh.mass / Math.max(0.05, other.mass));
          const rocheLimit = Math.min(bh.radius * 3.5, 1.26 * bh.radius * Math.cbrt(massRatio));

          if (dist < horizonRadius + other.radius * 0.5) {
            // Event Horizon direct absorption
            other.isDead = true;
            bh.mass += other.mass * 0.85;
            bh.radius = Math.min(3.0, bh.radius + 0.05);
            bh.energy += other.energy + other.mass * 10;

            this.collisionEvents.push({
              bodyA: bh,
              bodyB: other,
              impactPoint: { ...other.position },
              relativeVelocity: Math.hypot(other.velocity.x, other.velocity.y, other.velocity.z),
              energyReleased: other.mass * 20
            });
            continue;
          } else if (dist < rocheLimit && (other.type === 'ASTEROID' || other.mass < bh.mass * 0.08)) {
            // Tidal Disruption Event (TDE): gravitational shear tears smaller bodies into accretion fragments
            other.isDead = true;
            bh.mass += other.mass * 0.6;
            bh.energy += other.energy + other.mass * 15;

            this.collisionEvents.push({
              bodyA: bh,
              bodyB: other,
              impactPoint: { ...other.position },
              relativeVelocity: Math.hypot(other.velocity.x, other.velocity.y, other.velocity.z),
              energyReleased: other.mass * 35
            });
            continue;
          }
        }

        // 2. Celestial Body Contact Collision
        if (dist < minDist) {
          const safeDist = dist > 0.001 ? dist : 0.001;
          const nx = dist > 0.001 ? dx / safeDist : 1.0;
          const ny = dist > 0.001 ? dy / safeDist : 0.0;
          const nz = dist > 0.001 ? dz / safeDist : 0.0;

          // Positional separation prevents coincident/overlapping spawns from tunneling indefinitely
          const overlap = minDist - dist;
          const invMassA = 1 / eA.mass;
          const invMassB = 1 / eB.mass;
          const totalInvMass = invMassA + invMassB;
          if (totalInvMass > 0 && Number.isFinite(totalInvMass)) {
            const sep = overlap / totalInvMass;
            eA.position.x -= sep * invMassA * nx;
            eA.position.y -= sep * invMassA * ny;
            eA.position.z -= sep * invMassA * nz;
            eB.position.x += sep * invMassB * nx;
            eB.position.y += sep * invMassB * ny;
            eB.position.z += sep * invMassB * nz;
          }

          // Relative velocity
          const rvx = eB.velocity.x - eA.velocity.x;
          const rvy = eB.velocity.y - eA.velocity.y;
          const rvz = eB.velocity.z - eA.velocity.z;
          const velAlongNormal = rvx * nx + rvy * ny + rvz * nz;

          if (velAlongNormal < 0) {
            // Bodies moving toward each other
            const restitution = 0.35; // Inelastic collision
            if (totalInvMass <= 0 || !Number.isFinite(totalInvMass)) continue;

            const impulseMagnitude =
              (-(1 + restitution) * velAlongNormal) / totalInvMass;

            const impX = impulseMagnitude * nx;
            const impY = impulseMagnitude * ny;
            const impZ = impulseMagnitude * nz;

            eA.velocity.x -= impX * invMassA;
            eA.velocity.y -= impY * invMassA;
            eA.velocity.z -= impZ * invMassA;

            eB.velocity.x += impX * invMassB;
            eB.velocity.y += impY * invMassB;
            eB.velocity.z += impZ * invMassB;

            // Asteroid destruction upon high-energy impact
            if (eA.type === 'ASTEROID' && eB.type !== 'ASTEROID') {
              eA.isDead = true;
            } else if (eB.type === 'ASTEROID' && eA.type !== 'ASTEROID') {
              eB.isDead = true;
            }

            const impactPoint = {
              x: eA.position.x + nx * eA.radius,
              y: eA.position.y + ny * eA.radius,
              z: eA.position.z + nz * eA.radius
            };

            this.collisionEvents.push({
              bodyA: eA,
              bodyB: eB,
              impactPoint,
              relativeVelocity: Math.abs(velAlongNormal),
              energyReleased: Math.abs(impulseMagnitude)
            });
          }
        }
      }
    }
  }

  /**
   * Handle particle absorption near black hole event horizons
   */
  public resolveParticleCollisions(
    buffer: CosmicParticleBuffer,
    blackHoles: UniverseEntity[]
  ): void {
    if (blackHoles.length === 0 || buffer.count === 0) return;

    for (let b = 0; b < blackHoles.length; b++) {
      const bh = blackHoles[b];
      if (bh.isDead) continue;
      const horizon = Math.max(0.1, bh.eventHorizonRadius || bh.radius * 0.75);
      const horizonSq = horizon * horizon;
      const accretionR = Math.max(horizon * 1.5, bh.accretionRadius || bh.radius * 3.8);

      for (let p = 0; p < buffer.count; p++) {
        const p3 = p * 3;
        const dx = buffer.positions[p3] - bh.position.x;
        const dy = buffer.positions[p3 + 1] - bh.position.y;
        const dz = buffer.positions[p3 + 2] - bh.position.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq < horizonSq) {
          // Recycle absorbed particle to outer accretion boundary with relativistic orbital velocity
          const angle = Math.random() * Math.PI * 2;
          const outerR = accretionR * (0.85 + Math.random() * 0.45);
          const outerRSafe = Math.max(0.1, outerR);
          buffer.positions[p3] = bh.position.x + Math.cos(angle) * outerR;
          buffer.positions[p3 + 1] =
            bh.position.y + (Math.random() - 0.5) * 0.15 * (outerR / accretionR);
          buffer.positions[p3 + 2] = bh.position.z + Math.sin(angle) * outerR;

          // Relativistic Keplerian orbital speed
          const speed = Math.sqrt((Math.max(0, bh.mass) * 1.0) / outerRSafe) * (bh.accretionStrength || 1.0);
          buffer.velocities[p3] = -Math.sin(angle) * speed;
          buffer.velocities[p3 + 1] = 0;
          buffer.velocities[p3 + 2] = Math.cos(angle) * speed;

          // Relativistic accretion thermal glow color with Doppler beaming
          // Approaching observer along -Z is blueshifted (cyan/white), receding (+Z) is redshifted (amber/red)
          const approaching = buffer.velocities[p3 + 2] < 0;
          if (approaching) {
            buffer.colors[p3] = 0.25;
            buffer.colors[p3 + 1] = 0.95;
            buffer.colors[p3 + 2] = 1.0;
          } else {
            buffer.colors[p3] = 1.0;
            buffer.colors[p3 + 1] = 0.45;
            buffer.colors[p3 + 2] = 0.15;
          }

          buffer.energies[p] = 1.0;
          bh.energy += 0.05;
          bh.mass = Math.min(500, bh.mass + 0.002);
        }
      }
    }
  }
}
