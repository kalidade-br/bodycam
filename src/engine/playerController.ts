import { Color3, Scene, SpotLight, UniversalCamera, Vector3 } from '@babylonjs/core';
import type { ProceduralAudio } from '../audio/proceduralAudio';
import type { MovementStance, OpticsConfig, TelemetryState, VirtualInputState } from '../types/bodycam';
import type { ColliderBox, TrenchWorld } from './trenchWorld';

const PLAYER_RADIUS = 0.38;
const STAND_HEIGHT = 1.80;
const CROUCH_HEIGHT = 1.05;
const STAND_CAM_OFFSET = 1.48; // Authentic chest-mount height (~1.48m vs 1.68m eye)
const CROUCH_CAM_OFFSET = 0.88;
const SLIDE_CAM_OFFSET = 0.72;
const GRAVITY = -21.5;
const JUMP_IMPULSE = 7.8;

export interface PlayerControllerHandle {
  camera: UniversalCamera;
  update: (dt: number, elapsedSec: number, optics: OpticsConfig) => {
    telemetry: TelemetryState;
    impactBlur: number;
  };
  toggleFlashlight: () => boolean;
  triggerJump: () => void;
  triggerCrouchOrSlide: () => void;
  setVirtualInput: (input: Partial<VirtualInputState>) => void;
  addLookDelta: (dx: number, dy: number) => void;
  resetPosition: () => void;
  setPointerLocked: (locked: boolean) => void;
  dispose: () => void;
}

export function createPlayerController(
  scene: Scene,
  world: TrenchWorld,
  audio: ProceduralAudio,
  initialOptics: OpticsConfig
): PlayerControllerHandle {
  const spawnY = world.getGroundHeight(0, -6);
  const camera = new UniversalCamera('bodycamRig', new Vector3(0, spawnY + STAND_CAM_OFFSET, -6), scene);
  camera.minZ = 0.08;
  camera.maxZ = 320;
  camera.fov = (initialOptics.fovDegrees * Math.PI) / 180;
  camera.rotationQuaternion = null;

  // Tactical Chest/Weapon Flashlight
  const flashlight = new SpotLight(
    'tacFlashlight',
    new Vector3(0.14, spawnY + STAND_CAM_OFFSET - 0.12, -6),
    new Vector3(0, 0, 1),
    0.64,
    18,
    scene
  );
  flashlight.diffuse = new Color3(0.95, 0.97, 1.0);
  flashlight.specular = new Color3(0.9, 0.94, 1.0);
  flashlight.intensity = 0;
  flashlight.range = 48;

  // Physical state (feet position inside main frontline trench)
  const pos = new Vector3(0, spawnY, -6);
  const vel = new Vector3(0, 0, 0);
  let grounded = true;
  let coyoteTimer = 0;
  let crouchToggled = false;
  let currentHeight = STAND_HEIGHT;
  let camMountY = STAND_CAM_OFFSET;
  let stamina = 100;
  let distanceTraveled = 0;

  // Slide state
  let slideTimer = 0;
  const slideDir = new Vector3(0, 0, 1);

  // Camera look & chest-rig dynamics
  let targetYaw = 0;
  let targetPitch = 0.02;
  let smoothYaw = 0;
  let smoothPitch = 0.02;
  let prevSmoothYaw = 0;
  let pointerLocked = false;

  // Gait / bob / landing spring
  let stridePhase = 0;
  let prevSinPhase = 0;
  let landingDip = 0;
  let landingDipVel = 0;
  let impactBlur = 0;
  let leanValue = 0;
  let breathTimer = 0;
  let flashlightOn = false;
  const smoothFlashDir = new Vector3(0, 0, 1);

  let isDragging = false;
  // Input map & Virtual Touch state
  const keys = new Set<string>();
  const virtualInput: VirtualInputState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    lean: 0,
  };

  const doJump = () => {
    if (grounded || coyoteTimer > 0) {
      vel.y = JUMP_IMPULSE;
      grounded = false;
      coyoteTimer = 0;
      slideTimer = 0;
      audio.playCrouchToggle(false);
    }
  };

  const doCrouchOrSlide = (sprintHeld: boolean) => {
    const horizSpeed = Math.hypot(vel.x, vel.z);
    if (!crouchToggled && grounded && sprintHeld && horizSpeed > 4.6 && slideTimer <= 0) {
      slideTimer = 0.56;
      slideDir.set(vel.x, 0, vel.z).normalize();
      crouchToggled = true;
      audio.playSlide();
    } else {
      crouchToggled = !crouchToggled;
      audio.playCrouchToggle(crouchToggled);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!pointerLocked) return;
    if (e.repeat) return;
    const code = e.code;
    keys.add(code);

    if (code === 'KeyC' || code === 'ControlLeft' || code === 'ControlRight') {
      doCrouchOrSlide(keys.has('ShiftLeft'));
    } else if (code === 'KeyF') {
      flashlightOn = !flashlightOn;
      flashlight.intensity = flashlightOn ? 42 : 0;
      audio.playFlashlightClick();
    } else if (code === 'Space') {
      e.preventDefault();
      doJump();
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
  };

  const onMouseDown = () => {
    if (pointerLocked) isDragging = true;
  };

  const onMouseUp = () => {
    isDragging = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!pointerLocked) return;
    const hasLock = document.pointerLockElement !== null;
    if (!hasLock && !isDragging) return;
    const sensitivity = 0.00185;
    targetYaw += e.movementX * sensitivity;
    targetPitch += e.movementY * sensitivity;
    const maxPitch = (82 * Math.PI) / 180;
    if (targetPitch > maxPitch) targetPitch = maxPitch;
    if (targetPitch < -maxPitch) targetPitch = -maxPitch;
  };

  const onBlur = () => {
    keys.clear();
    isDragging = false;
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('blur', onBlur);

  const overlapsXZ = (x: number, z: number, r: number, box: ColliderBox): boolean => {
    return (
      x + r > box.minX &&
      x - r < box.maxX &&
      z + r > box.minZ &&
      z - r < box.maxZ
    );
  };

  const getFloorAndCeiling = (x: number, z: number, feetY: number): { floorY: number; ceilingY: number } => {
    let floorY = world.getGroundHeight(x, z);
    let ceilingY = 999;

    for (const box of world.colliders) {
      if (!overlapsXZ(x, z, PLAYER_RADIUS, box)) continue;
      if (box.maxY <= feetY + 0.42 && box.maxY > floorY) {
        floorY = box.maxY;
      }
      if (box.minY >= feetY + 0.55 && box.minY < ceilingY) {
        ceilingY = box.minY;
      }
    }

    return { floorY, ceilingY };
  };

  const resolveHorizontalCollisions = (nextX: number, nextZ: number, feetY: number, height: number) => {
    let rx = nextX;
    let rz = pos.z;
    const currentGround = world.getGroundHeight(pos.x, pos.z);

    // Slope-gradient steep trench earth wall check along X (allows smooth crater/ramp climbs!)
    const dxStep = rx - pos.x;
    if (Math.abs(dxStep) > 0.0001) {
      const probeOffset = Math.sign(dxStep) * (PLAYER_RADIUS * 0.65);
      const probeX = rx + probeOffset;
      const distX = Math.max(0.16, Math.abs(probeX - pos.x));
      const groundAheadX = world.getGroundHeight(probeX, pos.z);
      const slopeX = (groundAheadX - currentGround) / distX;
      if (slopeX > 1.05 && groundAheadX - feetY > 0.34) {
        rx = pos.x;
        vel.x = 0;
      }
    }

    // Resolve X axis box colliders
    for (const box of world.colliders) {
      if (feetY + 0.35 >= box.maxY || feetY + height <= box.minY) continue;
      if (
        rx + PLAYER_RADIUS > box.minX &&
        rx - PLAYER_RADIUS < box.maxX &&
        pos.z + PLAYER_RADIUS > box.minZ &&
        pos.z - PLAYER_RADIUS < box.maxZ
      ) {
        const pushLeft = rx + PLAYER_RADIUS - box.minX;
        const pushRight = box.maxX - (rx - PLAYER_RADIUS);
        if (pushLeft < pushRight) {
          rx = box.minX - PLAYER_RADIUS - 0.0005;
        } else {
          rx = box.maxX + PLAYER_RADIUS + 0.0005;
        }
        vel.x = 0;
      }
    }

    rz = nextZ;
    const baseAfterX = world.getGroundHeight(rx, pos.z);
    const dzStep = rz - pos.z;
    if (Math.abs(dzStep) > 0.0001) {
      const probeOffset = Math.sign(dzStep) * (PLAYER_RADIUS * 0.65);
      const probeZ = rz + probeOffset;
      const distZ = Math.max(0.16, Math.abs(probeZ - pos.z));
      const groundAheadZ = world.getGroundHeight(rx, probeZ);
      const slopeZ = (groundAheadZ - baseAfterX) / distZ;
      if (slopeZ > 1.05 && groundAheadZ - feetY > 0.34) {
        rz = pos.z;
        vel.z = 0;
      }
    }

    // Resolve Z axis box colliders
    for (const box of world.colliders) {
      if (feetY + 0.35 >= box.maxY || feetY + height <= box.minY) continue;
      if (
        rx + PLAYER_RADIUS > box.minX &&
        rx - PLAYER_RADIUS < box.maxX &&
        rz + PLAYER_RADIUS > box.minZ &&
        rz - PLAYER_RADIUS < box.maxZ
      ) {
        const pushBack = rz + PLAYER_RADIUS - box.minZ;
        const pushFront = box.maxZ - (rz - PLAYER_RADIUS);
        if (pushBack < pushFront) {
          rz = box.minZ - PLAYER_RADIUS - 0.0005;
        } else {
          rz = box.maxZ + PLAYER_RADIUS + 0.0005;
        }
        vel.z = 0;
      }
    }

    return { x: rx, z: rz };
  };

  return {
    camera,
    setPointerLocked(locked: boolean) {
      pointerLocked = locked;
      if (!locked) {
        keys.clear();
        virtualInput.moveX = 0;
        virtualInput.moveY = 0;
        virtualInput.sprint = false;
        virtualInput.lean = 0;
      }
    },
    toggleFlashlight() {
      flashlightOn = !flashlightOn;
      flashlight.intensity = flashlightOn ? 42 : 0;
      audio.playFlashlightClick();
      return flashlightOn;
    },
    triggerJump() {
      doJump();
    },
    triggerCrouchOrSlide() {
      doCrouchOrSlide(keys.has('ShiftLeft') || virtualInput.sprint);
    },
    setVirtualInput(partial: Partial<VirtualInputState>) {
      if (partial.moveX !== undefined) virtualInput.moveX = partial.moveX;
      if (partial.moveY !== undefined) virtualInput.moveY = partial.moveY;
      if (partial.sprint !== undefined) virtualInput.sprint = partial.sprint;
      if (partial.lean !== undefined) virtualInput.lean = partial.lean;
    },
    addLookDelta(dx: number, dy: number) {
      const sensitivity = 0.0042;
      targetYaw += dx * sensitivity;
      targetPitch += dy * sensitivity;
      const maxPitch = (82 * Math.PI) / 180;
      if (targetPitch > maxPitch) targetPitch = maxPitch;
      if (targetPitch < -maxPitch) targetPitch = -maxPitch;
    },
    resetPosition() {
      const y0 = world.getGroundHeight(0, -6);
      pos.set(0, y0, -6);
      vel.set(0, 0, 0);
      grounded = true;
      crouchToggled = false;
      slideTimer = 0;
      targetYaw = 0;
      targetPitch = 0.02;
      smoothYaw = 0;
      smoothPitch = 0.02;
      stamina = 100;
      distanceTraveled = 0;
      virtualInput.lean = 0;
    },
    update(dt: number, elapsedSec: number, optics: OpticsConfig) {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Determine stance & desired speed
      const { ceilingY } = getFloorAndCeiling(pos.x, pos.z, pos.y);
      const forcedCrouch = ceilingY - pos.y < STAND_HEIGHT + 0.04;
      const isCrouching = crouchToggled || forcedCrouch;

      const kbForward =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const kbStrafe =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

      const forwardInput = Math.abs(kbForward) > 0.05 ? kbForward : virtualInput.moveY;
      const strafeInput = Math.abs(kbStrafe) > 0.05 ? kbStrafe : virtualInput.moveX;
      const analogMagnitude = Math.min(1, Math.hypot(forwardInput, strafeInput));

      const wantsWalkSlow = keys.has('AltLeft') || keys.has('AltRight');
      const wantsSprint =
        (keys.has('ShiftLeft') || virtualInput.sprint) &&
        forwardInput > 0.25 &&
        !isCrouching &&
        !wantsWalkSlow &&
        stamina > 4;

      if (slideTimer > 0) {
        slideTimer = Math.max(0, slideTimer - clampedDt);
      }

      // Compute horizontal wish vector in world space
      const sinY = Math.sin(targetYaw);
      const cosY = Math.cos(targetYaw);
      const fwdX = sinY;
      const fwdZ = cosY;
      const rightX = cosY;
      const rightZ = -sinY;

      let wishX = fwdX * forwardInput + rightX * strafeInput;
      let wishZ = fwdZ * forwardInput + rightZ * strafeInput;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 0.001) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      let maxSpeed = 4.05 * analogMagnitude;
      if (slideTimer > 0) {
        maxSpeed = 8.4 * (0.45 + 0.55 * (slideTimer / 0.56));
        wishX = slideDir.x;
        wishZ = slideDir.z;
      } else if (isCrouching) {
        maxSpeed = 2.35 * analogMagnitude;
      } else if (wantsWalkSlow) {
        maxSpeed = 2.05 * analogMagnitude;
      } else if (wantsSprint && wishLen > 0.1) {
        maxSpeed = 6.75;
      }

      // Stamina management
      if (wantsSprint && grounded && wishLen > 0.1 && slideTimer <= 0) {
        stamina = Math.max(0, stamina - 22 * clampedDt);
      } else {
        stamina = Math.min(100, stamina + 16 * clampedDt);
      }

      // Horizontal acceleration & friction
      const accel = grounded ? (slideTimer > 0 ? 18 : 13.5) : 4.5;
      const targetVx = wishX * maxSpeed;
      const targetVz = wishZ * maxSpeed;
      const lerpAlpha = 1 - Math.exp(-accel * clampedDt);
      vel.x += (targetVx - vel.x) * lerpAlpha;
      vel.z += (targetVz - vel.z) * lerpAlpha;

      // Vertical physics & gravity
      if (!grounded) {
        vel.y += GRAVITY * clampedDt;
        coyoteTimer = Math.max(0, coyoteTimer - clampedDt);
      } else {
        coyoteTimer = 0.11;
      }

      // Integrate height & collision
      const targetH = isCrouching || slideTimer > 0 ? CROUCH_HEIGHT : STAND_HEIGHT;
      currentHeight += (targetH - currentHeight) * (1 - Math.exp(-14 * clampedDt));

      const prevX = pos.x;
      const prevZ = pos.z;

      const resolved = resolveHorizontalCollisions(
        pos.x + vel.x * clampedDt,
        pos.z + vel.z * clampedDt,
        pos.y,
        currentHeight
      );
      pos.x = resolved.x;
      pos.z = resolved.z;

      // Vertical step + floor/ceiling check
      let nextY = pos.y + vel.y * clampedDt;
      const fc = getFloorAndCeiling(pos.x, pos.z, pos.y);

      if (nextY + currentHeight > fc.ceilingY) {
        nextY = fc.ceilingY - currentHeight;
        if (vel.y > 0) vel.y = 0;
      }

      if (nextY <= fc.floorY + 0.01 && vel.y <= 0) {
        if (!grounded && vel.y < -3.2) {
          const impactSpeed = Math.abs(vel.y);
          landingDipVel -= Math.min(2.4, impactSpeed * 0.21);
          impactBlur = Math.min(1.0, impactSpeed / 11.0);
          audio.playLanding(impactSpeed);
        }
        nextY = fc.floorY;
        vel.y = 0;
        grounded = true;
      } else if (nextY > fc.floorY + 0.05) {
        grounded = false;
      }

      pos.y = nextY;

      const horizSpeed = Math.hypot(vel.x, vel.z);
      distanceTraveled += Math.hypot(pos.x - prevX, pos.z - prevZ);

      // 2. Determine Telemetry Stance
      let stance: MovementStance = 'IDLE';
      if (!grounded) {
        stance = 'AIRBORNE';
      } else if (slideTimer > 0) {
        stance = 'SLIDE';
      } else if (isCrouching) {
        stance = 'CROUCH';
      } else if (horizSpeed > 5.1) {
        stance = 'SPRINT';
      } else if (horizSpeed > 0.35) {
        stance = wantsWalkSlow ? 'TACTICAL' : 'WALK';
      }

      // 3. Lean Q / E (or virtual touch lean) with wall safety check
      const kbLean = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
      const leanInput = kbLean !== 0 ? kbLean : virtualInput.lean;
      leanValue += (leanInput - leanValue) * (1 - Math.exp(-12 * clampedDt));

      let leanOffsetDist = leanValue * 0.34;
      if (Math.abs(leanOffsetDist) > 0.01) {
        const testX = pos.x + Math.cos(smoothYaw) * leanOffsetDist;
        const testZ = pos.z - Math.sin(smoothYaw) * leanOffsetDist;
        for (const box of world.colliders) {
          if (pos.y + 0.35 >= box.maxY || pos.y + currentHeight <= box.minY) continue;
          if (overlapsXZ(testX, testZ, 0.24, box)) {
            leanOffsetDist *= 0.25;
            break;
          }
        }
      }

      // 4. Bodycam Gait Headbob & Footstep Synchronization
      const targetMountY =
        slideTimer > 0 ? SLIDE_CAM_OFFSET : isCrouching ? CROUCH_CAM_OFFSET : STAND_CAM_OFFSET;
      camMountY += (targetMountY - camMountY) * (1 - Math.exp(-13 * clampedDt));

      let bobY = 0;
      let bobX = 0;
      let bobRoll = 0;
      let bobPitch = 0;

      if (grounded && horizSpeed > 0.4 && slideTimer <= 0) {
        const cadence = 2.15 + horizSpeed * 1.15;
        stridePhase += cadence * clampedDt;
        const s = Math.sin(stridePhase);
        const c = Math.cos(stridePhase);
        const ampScale = Math.min(1.3, horizSpeed / 4.2) * (isCrouching ? 0.55 : 1.0);

        // Heel-strike vertical bounce (double-frequency)
        bobY = -Math.abs(s) * 0.038 * ampScale;
        bobX = c * 0.022 * ampScale;
        bobRoll = c * 0.016 * ampScale;
        bobPitch = Math.sin(stridePhase * 2) * 0.008 * ampScale;

        // Trigger procedural boot step (wood duckboards vs wet mud)
        if ((prevSinPhase < 0 && s >= 0) || (prevSinPhase > 0 && s <= 0)) {
          const isLeft = s >= 0;
          const surface = world.isOnDuckboard(pos.x, pos.z) && pos.y < -0.95 ? 'wood' : 'mud';
          audio.playFootstep(0.42 + (horizSpeed / 6.8) * 0.65, isLeft, surface);
        }
        prevSinPhase = s;
      } else {
        // Subtle organic respiratory chest breathing when idle
        bobY = Math.sin(elapsedSec * 1.55) * 0.007;
        bobPitch = Math.cos(elapsedSec * 1.55) * 0.0022;
      }

      // Tense chest-mic breathing when exerted
      breathTimer -= clampedDt;
      if (breathTimer <= 0) {
        if (stamina < 62) {
          audio.playBreath(true);
          breathTimer = 0.85 + (stamina / 100) * 0.65;
        } else {
          breathTimer = 2.6;
        }
      }

      // Landing spring damper
      const springK = 140;
      const springDamp = 16;
      landingDipVel += (-springK * landingDip - springDamp * landingDipVel) * clampedDt;
      landingDip += landingDipVel * clampedDt;
      impactBlur = Math.max(0, impactBlur - clampedDt * 2.8);

      // 5. Chest-rig rotational inertia & FOV dynamics
      const rotSmooth = 1 - Math.exp(-42 * clampedDt);
      smoothYaw += (targetYaw - smoothYaw) * rotSmooth;
      smoothPitch += (targetPitch - smoothPitch) * rotSmooth;

      const yawRate = (smoothYaw - prevSmoothYaw) / Math.max(0.001, clampedDt);
      prevSmoothYaw = smoothYaw;
      const turnRoll = Math.max(-0.055, Math.min(0.055, -yawRate * 0.014));

      const leanRoll = -leanValue * 0.175;
      const slideRoll = slideTimer > 0 ? 0.14 * (slideTimer / 0.56) : 0;
      const sprintPitchTilt = stance === 'SPRINT' ? 0.022 : 0;

      // Apply camera transform
      const camX = pos.x + Math.cos(smoothYaw) * (leanOffsetDist + bobX);
      const camZ = pos.z - Math.sin(smoothYaw) * (leanOffsetDist + bobX);
      const camY = pos.y + camMountY + bobY + landingDip;

      camera.position.set(camX, camY, camZ);
      camera.rotation.set(
        smoothPitch + bobPitch + sprintPitchTilt - landingDip * 0.25,
        smoothYaw,
        bobRoll + turnRoll + leanRoll + slideRoll
      );

      // Dynamic velocity-scaled FOV
      const speedFovBoost = stance === 'SPRINT' ? 6.5 : stance === 'SLIDE' ? 8.5 : 0;
      const targetFovRad = ((optics.fovDegrees + speedFovBoost) * Math.PI) / 180;
      camera.fov += (targetFovRad - camera.fov) * (1 - Math.exp(-9 * clampedDt));

      // Update tactical flashlight with slight chest-mount lag
      const lookDir = camera.getDirection(Vector3.Forward());
      smoothFlashDir.x += (lookDir.x - smoothFlashDir.x) * (1 - Math.exp(-18 * clampedDt));
      smoothFlashDir.y += (lookDir.y - smoothFlashDir.y) * (1 - Math.exp(-18 * clampedDt));
      smoothFlashDir.z += (lookDir.z - smoothFlashDir.z) * (1 - Math.exp(-18 * clampedDt));
      flashlight.position.set(
        camX + Math.cos(smoothYaw) * 0.16,
        camY - 0.14,
        camZ - Math.sin(smoothYaw) * 0.16
      );
      flashlight.direction.copyFrom(smoothFlashDir.normalize());

      const headingDeg = (((smoothYaw * 180) / Math.PI) % 360 + 360) % 360;
      const sprintImpact = stance === 'SPRINT' ? 0.22 : stance === 'SLIDE' ? 0.45 : 0;

      return {
        impactBlur: Math.max(impactBlur, sprintImpact),
        telemetry: {
          fps: Math.round(scene.getEngine().getFps()),
          drawCalls: 0,
          activeMeshes: scene.getActiveMeshes().length,
          speedMs: horizSpeed,
          stance,
          stamina,
          leanAmount: leanValue,
          flashlightOn,
          altitude: pos.y,
          headingDeg,
          distanceTraveled,
          isCrouching,
        },
      };
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('blur', onBlur);
      flashlight.dispose();
    },
  };
}
