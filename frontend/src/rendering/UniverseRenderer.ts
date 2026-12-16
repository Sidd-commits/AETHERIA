import * as THREE from 'three';
import { UniverseSnapshot } from '../types/universe';
import { UniverseEntity } from '../types/entity';
import { TrajectoryPath, SpacetimeGridData } from '../types/trajectory';

/**
 * Decoupled Three.js Universe Visualizer
 * Pure passive consumer of UniverseEngine snapshots.
 */
export class UniverseRenderer {
  private group: THREE.Group;

  // Visual Mesh Caches keyed by Entity ID
  private entityMeshes: Map<string, THREE.Object3D> = new Map();
  private entityLights: Map<string, THREE.PointLight> = new Map();

  // Cosmic Particle Mesh
  private particleGeometry: THREE.BufferGeometry;
  private particleMaterial: THREE.PointsMaterial;
  private particlePoints: THREE.Points;
  private particlePosAttr: THREE.BufferAttribute;
  private particleColAttr: THREE.BufferAttribute;

  // Trajectory visualization
  private trajectoryGroup: THREE.Group;
  private trajectoryLines: Map<string, THREE.Line> = new Map();
  private readonly activeTrajectoryIds = new Set<string>();

  // Spacetime curvature grid
  private spacetimeGroup: THREE.Group;
  private spacetimeMesh: THREE.LineSegments | null = null;
  private spacetimePosAttr: THREE.BufferAttribute | null = null;

  // Shared Geometries & Materials
  private sphereGeo: THREE.SphereGeometry;
  private starCoronaTexture: THREE.CanvasTexture;
  private lensingTexture: THREE.CanvasTexture;

  constructor() {
    this.group = new THREE.Group();
    this.sphereGeo = new THREE.SphereGeometry(1, 24, 24);
    this.starCoronaTexture = this.createGlowTexture();
    this.lensingTexture = this.createLensingTexture();

    // Setup cosmic particle points buffer (supports up to 20,000 particles)
    this.particleGeometry = new THREE.BufferGeometry();
    const maxParticles = 20000;
    const initialPositions = new Float32Array(maxParticles * 3);
    const initialColors = new Float32Array(maxParticles * 3);

    this.particlePosAttr = new THREE.BufferAttribute(initialPositions, 3);
    this.particleColAttr = new THREE.BufferAttribute(initialColors, 3);
    this.particleGeometry.setAttribute('position', this.particlePosAttr);
    this.particleGeometry.setAttribute('color', this.particleColAttr);

    this.particleMaterial = new THREE.PointsMaterial({
      size: 0.26,
      map: this.starCoronaTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.particlePoints = new THREE.Points(this.particleGeometry, this.particleMaterial);
    // Dynamic GPU buffer is mutated in place; prevent stale frame-1 boundingSphere frustum culling
    this.particlePoints.frustumCulled = false;
    this.group.add(this.particlePoints);

    // Setup groups for orbital trajectories and spacetime curvature grid
    this.trajectoryGroup = new THREE.Group();
    this.group.add(this.trajectoryGroup);

    this.spacetimeGroup = new THREE.Group();
    this.group.add(this.spacetimeGroup);
  }

  public getRootGroup(): THREE.Group {
    return this.group;
  }

  /**
   * Procedural circular radial glow sprite generator
   */
  private createGlowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    gradient.addColorStop(0.2, 'rgba(255, 255, 255, 0.85)');
    gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.35)');
    gradient.addColorStop(0.8, 'rgba(255, 255, 255, 0.08)');
    gradient.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /**
   * Procedural Gravitational Lensing / Einstein Ring distortion texture generator
   */
  private createLensingTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    // Black Hole Event Horizon Shadow with Bright Lensing Halo Rim
    const gradient = ctx.createRadialGradient(128, 128, 48, 128, 128, 128);
    gradient.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
    gradient.addColorStop(0.38, 'rgba(0, 0, 0, 0.0)');
    gradient.addColorStop(0.44, 'rgba(255, 255, 255, 0.95)');
    gradient.addColorStop(0.52, 'rgba(0, 242, 254, 0.85)');
    gradient.addColorStop(0.68, 'rgba(254, 225, 64, 0.4)');
    gradient.addColorStop(0.85, 'rgba(255, 8, 68, 0.12)');
    gradient.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  // Pre-allocated collection to eliminate per-frame Set/Array allocations
  private activeEntityIds: Set<string> = new Set();
  private deadEntityIds: string[] = [];

  /**
   * Render pass: Synchronize visual 3D scene with snapshot data from UniverseEngine
   */
  public renderSnapshot(snapshot: UniverseSnapshot): void {
    this.activeEntityIds.clear();
    this.deadEntityIds.length = 0;

    const entities = snapshot.entities;
    const numEntities = entities.length;

    // 1. Update Celestial Entities
    for (let i = 0; i < numEntities; i++) {
      const entity = entities[i];
      if (entity.isDead) continue;
      this.activeEntityIds.add(entity.id);
      let mesh = this.entityMeshes.get(entity.id);

      if (!mesh) {
        mesh = this.createEntityMesh(entity);
        this.entityMeshes.set(entity.id, mesh);
        this.group.add(mesh);
      }

      // Update transform (preserve rocky non-uniform aspect ratio on asteroids)
      mesh.position.set(entity.position.x, entity.position.y, entity.position.z);
      if (entity.type === 'ASTEROID') {
        mesh.scale.set(entity.radius * 1.1, entity.radius * 0.85, entity.radius * 1.2);
      } else {
        mesh.scale.set(entity.radius, entity.radius, entity.radius);
      }

      // Entity-specific animation/visuals
      if (entity.type === 'STAR') {
        mesh.rotation.y += 0.005;
        const light = this.entityLights.get(entity.id);
        if (light) {
          light.position.set(entity.position.x, entity.position.y, entity.position.z);
        }
      } else if (entity.type === 'BLACK_HOLE') {
        // Animate differential accretion disk spin & warp ring rotation
        const primaryRing = mesh.getObjectByName('accretion_ring_primary');
        if (primaryRing) primaryRing.rotation.z += 0.025;

        const innerRing = mesh.getObjectByName('accretion_ring_inner');
        if (innerRing) innerRing.rotation.z += 0.045;

        const warpRing = mesh.getObjectByName('accretion_ring_warp');
        if (warpRing) {
          warpRing.rotation.x += 0.012;
          warpRing.rotation.z += 0.015;
        }
      } else if (entity.type === 'ENERGY_FIELD') {
        mesh.rotation.x += 0.01;
        mesh.rotation.y += 0.01;
        const mat = (mesh as THREE.Mesh).material as THREE.MeshBasicMaterial;
        if (mat) {
          mat.opacity = 0.2 + (entity.fieldHarmonics || 0) * 0.4;
        }
      } else if (entity.type === 'PLANET' || entity.type === 'ASTEROID') {
        mesh.rotation.y += 0.01;
      }
    }

    // 2. Prune Dead Entity Meshes (Zero GC + Leak-Free GPU Resource Disposal)
    this.entityMeshes.forEach((mesh, id) => {
      if (!this.activeEntityIds.has(id)) {
        this.deadEntityIds.push(id);
        this.group.remove(mesh);
        this.disposeObject3D(mesh);
        const light = this.entityLights.get(id);
        if (light) {
          this.group.remove(light);
          light.dispose();
          this.entityLights.delete(id);
        }
      }
    });

    for (let d = 0; d < this.deadEntityIds.length; d++) {
      this.entityMeshes.delete(this.deadEntityIds[d]);
    }

    // 3. Update Cosmic Particle Buffer via fast native TypedArray copy
    const { count, positions, colors } = snapshot.particles;
    const maxMeshParticles = this.particlePosAttr.array.length / 3;
    const safeCount = Math.min(count, maxMeshParticles);
    this.particleGeometry.setDrawRange(0, safeCount);

    const posArray = this.particlePosAttr.array as Float32Array;
    const colArray = this.particleColAttr.array as Float32Array;
    const totalFloats = safeCount * 3;

    // Fast contiguous memory copy
    posArray.set(positions.subarray(0, totalFloats));
    colArray.set(colors.subarray(0, totalFloats));

    this.particlePosAttr.needsUpdate = true;
    this.particleColAttr.needsUpdate = true;

    // 4. Update Orbital Trajectories
    this.updateTrajectories(snapshot.trajectories);

    // 5. Update Spacetime Curvature Grid
    this.updateSpacetimeGrid(snapshot.spacetimeGrid);
  }

  private updateTrajectories(trajectories?: TrajectoryPath[]): void {
    if (!trajectories || trajectories.length === 0) {
      this.trajectoryGroup.visible = false;
      if (this.trajectoryLines.size > 0) {
        this.trajectoryLines.forEach((line) => {
          this.trajectoryGroup.remove(line);
          line.geometry.dispose();
          (line.material as THREE.Material).dispose();
        });
        this.trajectoryLines.clear();
      }
      return;
    }
    this.trajectoryGroup.visible = true;

    const activeIds = this.activeTrajectoryIds;
    activeIds.clear();

    for (let i = 0; i < trajectories.length; i++) {
      const traj = trajectories[i];
      activeIds.add(traj.entityId);

      let line = this.trajectoryLines.get(traj.entityId);
      if (!line) {
        const geo = new THREE.BufferGeometry();
        const posAttr = new THREE.BufferAttribute(new Float32Array(traj.pointCount * 3), 3);
        geo.setAttribute('position', posAttr);

        const mat = new THREE.LineBasicMaterial({
          color: traj.color,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending
        });

        line = new THREE.Line(geo, mat);
        line.frustumCulled = false;
        line.userData.colorHex = traj.color;
        this.trajectoryLines.set(traj.entityId, line);
        this.trajectoryGroup.add(line);
      }

      // Update positions & color safely
      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const posArray = posAttr.array as Float32Array;
      const copyLen = Math.min(posArray.length, traj.points.length);
      posArray.set(traj.points.subarray(0, copyLen));
      posAttr.needsUpdate = true;
      line.geometry.setDrawRange(0, Math.floor(copyLen / 3));

      const mat = line.material as THREE.LineBasicMaterial;
      if (line.userData.colorHex !== traj.color) {
        line.userData.colorHex = traj.color;
        mat.color.set(traj.color);
      }
    }

    // Prune removed trajectories
    this.trajectoryLines.forEach((line, id) => {
      if (!activeIds.has(id)) {
        this.trajectoryGroup.remove(line);
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
        this.trajectoryLines.delete(id);
      }
    });
  }

  private updateSpacetimeGrid(gridData?: SpacetimeGridData): void {
    if (!gridData) {
      this.spacetimeGroup.visible = false;
      return;
    }
    this.spacetimeGroup.visible = true;

    if (
      !this.spacetimeMesh ||
      !this.spacetimePosAttr ||
      this.spacetimePosAttr.array.length !== gridData.vertices.length
    ) {
      if (this.spacetimeMesh) {
        this.spacetimeGroup.remove(this.spacetimeMesh);
        this.spacetimeMesh.geometry.dispose();
        (this.spacetimeMesh.material as THREE.Material).dispose();
        this.spacetimeMesh = null;
      }
      this.createSpacetimeGridMesh(gridData);
    }

    if (this.spacetimePosAttr) {
      const dest = this.spacetimePosAttr.array as Float32Array;
      dest.set(gridData.vertices.subarray(0, Math.min(dest.length, gridData.vertices.length)));
      this.spacetimePosAttr.needsUpdate = true;
    }
  }

  private createSpacetimeGridMesh(gridData: SpacetimeGridData): void {
    const { resolution, vertices } = gridData;
    const geometry = new THREE.BufferGeometry();

    const posArray = new Float32Array(vertices.length);
    posArray.set(vertices);
    this.spacetimePosAttr = new THREE.BufferAttribute(posArray, 3);
    geometry.setAttribute('position', this.spacetimePosAttr);

    // Compute line segment indices for grid lines
    const indices: number[] = [];
    for (let iz = 0; iz < resolution; iz++) {
      for (let ix = 0; ix < resolution; ix++) {
        const current = iz * resolution + ix;
        // Right neighbor
        if (ix < resolution - 1) {
          indices.push(current, current + 1);
        }
        // Down neighbor
        if (iz < resolution - 1) {
          indices.push(current, current + resolution);
        }
      }
    }

    geometry.setIndex(indices);

    const material = new THREE.LineBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.spacetimeMesh = new THREE.LineSegments(geometry, material);
    this.spacetimeGroup.add(this.spacetimeMesh);
  }

  /**
   * Create visual 3D representation based on entity type
   */
  private createEntityMesh(entity: UniverseEntity): THREE.Object3D {
    const colorHex = typeof entity.color === 'string' ? entity.color : '#00f2fe';

    switch (entity.type) {
      case 'STAR': {
        const starGroup = new THREE.Group();
        // Emissive Core Sphere
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex
        });
        const coreMesh = new THREE.Mesh(this.sphereGeo, mat);
        starGroup.add(coreMesh);

        // Corona Halo
        const spriteMat = new THREE.SpriteMaterial({
          map: this.starCoronaTexture,
          color: colorHex,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.85
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.scale.set(3.5, 3.5, 1);
        starGroup.add(sprite);

        // Point light for solar illumination
        const light = new THREE.PointLight(colorHex, 2.0, 30.0);
        this.group.add(light);
        this.entityLights.set(entity.id, light);

        return starGroup;
      }

      case 'BLACK_HOLE': {
        const bhGroup = new THREE.Group();
        bhGroup.name = `bh_group_${entity.id}`;

        // 1. Pitch Black Event Horizon Core Sphere
        const coreMat = new THREE.MeshBasicMaterial({
          color: 0x000000,
          depthWrite: true
        });
        const coreMesh = new THREE.Mesh(this.sphereGeo, coreMat);
        coreMesh.scale.set(0.9, 0.9, 0.9);
        bhGroup.add(coreMesh);

        // 2. Gravitational Lensing Halo / Einstein Ring (Distortion Effect)
        const lensingMat = new THREE.SpriteMaterial({
          map: this.lensingTexture,
          color: 0x00f2fe,
          transparent: true,
          opacity: 0.75,
          blending: THREE.AdditiveBlending
        });
        const lensingSprite = new THREE.Sprite(lensingMat);
        lensingSprite.scale.set(3.2, 3.2, 1.0);
        bhGroup.add(lensingSprite);

        // 3. Primary Relativistic Accretion Disk (Equatorial Ring)
        const ringGeo = new THREE.RingGeometry(1.15, 3.6, 48);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xffaa00,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = Math.PI / 2;
        ringMesh.name = 'accretion_ring_primary';
        bhGroup.add(ringMesh);

        // 4. Secondary Relativistic Doppler Inner Glow Ring
        const innerRingGeo = new THREE.RingGeometry(0.98, 1.8, 48);
        const innerRingMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending
        });
        const innerRingMesh = new THREE.Mesh(innerRingGeo, innerRingMat);
        innerRingMesh.rotation.x = Math.PI / 2;
        innerRingMesh.name = 'accretion_ring_inner';
        bhGroup.add(innerRingMesh);

        // 5. Vertical Doppler Warped Lensing Ring (Simulating photons bent over top/bottom)
        const warpRingGeo = new THREE.RingGeometry(1.05, 2.8, 36);
        const warpRingMat = new THREE.MeshBasicMaterial({
          color: 0xff5858,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending
        });
        const warpRingMesh = new THREE.Mesh(warpRingGeo, warpRingMat);
        warpRingMesh.rotation.y = Math.PI / 4;
        warpRingMesh.name = 'accretion_ring_warp';
        bhGroup.add(warpRingMesh);

        return bhGroup;
      }

      case 'PLANET': {
        const mat = new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.7,
          metalness: 0.1
        });
        return new THREE.Mesh(this.sphereGeo, mat);
      }

      case 'ASTEROID': {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x8a99ad,
          roughness: 0.9,
          metalness: 0.2
        });
        const mesh = new THREE.Mesh(this.sphereGeo, mat);
        mesh.scale.set(0.12, 0.1, 0.14);
        return mesh;
      }

      case 'ENERGY_FIELD': {
        const geo = new THREE.IcosahedronGeometry(1.5, 2);
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex,
          wireframe: true,
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending
        });
        return new THREE.Mesh(geo, mat);
      }

      case 'NEBULA':
      default: {
        const geo = new THREE.SphereGeometry(1, 16, 16);
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.12,
          wireframe: true,
          blending: THREE.AdditiveBlending
        });
        return new THREE.Mesh(geo, mat);
      }
    }
  }

  /**
   * Recursively dispose geometries and materials of an Object3D to eliminate WebGL leaks
   */
  private disposeObject3D(obj: THREE.Object3D): void {
    obj.traverse((child: any) => {
      if (child.geometry && child.geometry !== this.sphereGeo) {
        child.geometry.dispose();
      }
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m: THREE.Material) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
  }

  public dispose(): void {
    this.entityMeshes.forEach((mesh) => {
      this.group.remove(mesh);
      this.disposeObject3D(mesh);
    });
    this.entityLights.forEach((light) => {
      this.group.remove(light);
      light.dispose();
    });
    this.entityMeshes.clear();
    this.entityLights.clear();

    this.trajectoryLines.forEach((line) => {
      this.trajectoryGroup.remove(line);
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    });
    this.trajectoryLines.clear();

    if (this.spacetimeMesh) {
      this.spacetimeGroup.remove(this.spacetimeMesh);
      this.spacetimeMesh.geometry.dispose();
      (this.spacetimeMesh.material as THREE.Material).dispose();
      this.spacetimeMesh = null;
      this.spacetimePosAttr = null;
    }

    this.sphereGeo.dispose();
    this.starCoronaTexture.dispose();
    this.lensingTexture.dispose();
    this.particleGeometry.dispose();
    this.particleMaterial.dispose();
  }
}
