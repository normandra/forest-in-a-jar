import * as THREE from 'three';

/**
 * Interactive pointer/touch controller for the terrarium jar:
 * - 'orbit': Normal OrbitControls + tap cork to seal/open + tap glass to knock + Shift-drag to grab jar + Alt-drag to poke.
 * - 'poke': Click or drag anywhere on dirt, LECA, moss, rocks, driftwood, plants, or glass shards to directly poke & push them.
 * - 'grab': Direct pointer grab & drag on the jar body to tilt (with wheel), lift, throw, or shake it.
 * - 'drop': Click/tap to drop loose river pebbles, acorns, or bark chips through the jar neck.
 */
export class JarInteraction {
  constructor({ domElement, camera, scene, controls, jarAssembly, jar, physics, callbacks = {} }) {
    this.domElement = domElement;
    this.camera = camera;
    this.scene = scene;
    this.controls = controls;
    this.jarAssembly = jarAssembly;
    this.jar = jar;
    this.physics = physics;
    this.callbacks = callbacks;

    this.mode = 'orbit';
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._dragPlane = new THREE.Plane();
    this._pokePlane = new THREE.Plane();
    this._planeHit = new THREE.Vector3();
    this._pokePrevHit = new THREE.Vector3();
    this._lastPokeMoveMs = 0;
    this._camDir = new THREE.Vector3();
    this._tmpNormal = new THREE.Vector3();
    this._tmpVel = new THREE.Vector3();

    this._pointerDown = false;
    this._pointerId = null;
    this._downX = 0;
    this._downY = 0;
    this._downTime = 0;
    this._activeGrab = false;
    this._activePoke = false;

    // Subtle glass-tap & poke ripple ring
    const rippleGeo = new THREE.RingGeometry(0.03, 0.055, 28);
    this._rippleMat = new THREE.MeshBasicMaterial({
      color: 0xd8f8ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this._rippleMesh = new THREE.Mesh(rippleGeo, this._rippleMat);
    this._rippleMesh.visible = false;
    this._rippleMesh.renderOrder = 9;
    this.scene.add(this._rippleMesh);
    this._rippleTimer = 0;

    // Translucent tactile sculpting halo in Poke / Push mode
    const pokeGroup = new THREE.Group();
    const pokeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.086, 18, 12),
      new THREE.MeshBasicMaterial({
        color: 0xa8f5cf,
        transparent: true,
        opacity: 0.13,
        depthWrite: false,
      })
    );
    pokeSphere.renderOrder = 9;
    this._pokeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.084, 0.098, 32),
      new THREE.MeshBasicMaterial({
        color: 0xcafce2,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this._pokeRing.renderOrder = 9;
    pokeGroup.add(pokeSphere, this._pokeRing);
    this._pokeRingMat = this._pokeRing.material;
    this._pokeScale = 1.0;
    this._pokeCursor = pokeGroup;
    this._pokeCursor.visible = false;
    this._pokeCursor.renderOrder = 9;
    this.scene.add(this._pokeCursor);

    this._onDown = this._handleDown.bind(this);
    this._onMove = this._handleMove.bind(this);
    this._onUp = this._handleUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onLeave = () => {
      if (!this._activePoke) this._pokeCursor.visible = false;
    };

    this.domElement.addEventListener('pointerdown', this._onDown);
    this.domElement.addEventListener('wheel', this._onWheel, { passive: false });
    this.domElement.addEventListener('pointerleave', this._onLeave);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
  }

  _handleWheel(e) {
    if (!this._activeGrab) return;
    e.preventDefault();
    this.physics.adjustGrabTilt(e.deltaY * 0.003);
  }

  setMode(mode) {
    if (mode !== 'orbit' && mode !== 'grab' && mode !== 'drop' && mode !== 'poke') return;
    this.mode = mode;
    if (this._activeGrab) {
      this._activeGrab = false;
      this.physics.endGrab();
      this.controls.enabled = true;
    }
    this._activePoke = false;
    this.controls.enabled = true;
    this._pokeCursor.visible = false;
    this._updateCursor();
  }

  _updateCursor() {
    const el = this.domElement;
    el.classList.remove('mode-grab', 'mode-grabbing', 'mode-drop', 'mode-poke');
    if (this.mode === 'grab') {
      el.classList.add(this._activeGrab ? 'mode-grabbing' : 'mode-grab');
    } else if (this.mode === 'drop') {
      el.classList.add('mode-drop');
    } else if (this.mode === 'poke') {
      el.classList.add('mode-poke');
    }
  }

  _setNdc(e) {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this._ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  _isInObject(obj, root) {
    let cur = obj;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parent;
    }
    return false;
  }

  spawnRipple(worldPoint, worldNormal) {
    if (!worldPoint) return;
    this._rippleMesh.position.copy(worldPoint);
    if (worldNormal) {
      const target = this._tmpNormal.copy(worldPoint).add(worldNormal);
      this._rippleMesh.lookAt(target);
      this._rippleMesh.position.addScaledVector(worldNormal, 0.014);
    } else {
      this._rippleMesh.lookAt(this.camera.position);
    }
    this._rippleMesh.scale.setScalar(0.6);
    this._rippleMat.opacity = 0.72;
    this._rippleMesh.visible = true;
    this._rippleTimer = 0.42;
  }

  _raycastPlayable() {
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const targets = this.callbacks.getPlayableTargets?.() || [];
    if (targets.length === 0) return null;
    const hits = this._raycaster.intersectObjects(targets, true);
    for (const h of hits) {
      if (h.object && h.object.visible) return h;
    }
    return null;
  }

  _beginDragAt(hitPoint) {
    this._activeGrab = true;
    this.controls.enabled = false;
    this.camera.getWorldDirection(this._camDir);
    this._dragPlane.setFromNormalAndCoplanarPoint(this._camDir.negate(), hitPoint);
    this.physics.beginGrab(hitPoint);
    this._updateCursor();
  }

  _placePokeCursor(pt) {
    this._pokeCursor.position.copy(pt);
    if (this.physics?.glassState !== 'shattered') {
      const jp = this.jarAssembly.position;
      const ly = pt.y - jp.y;
      if (ly > 0.06 && ly < 2.65) {
        const dx = pt.x - jp.x;
        const dz = pt.z - jp.z;
        const r = Math.hypot(dx, dz);
        const maxR = 0.99;
        if (r > maxR) {
          const pull = maxR / r;
          this._pokeCursor.position.set(jp.x + dx * pull, pt.y, jp.z + dz * pull);
        }
      }
    }
    this._pokeCursor.visible = true;
  }

  _beginPokeAt(hit) {
    this._activePoke = true;
    this.controls.enabled = false;
    this.camera.getWorldDirection(this._camDir);
    this._pokePlane.setFromNormalAndCoplanarPoint(this._camDir.clone().negate(), hit.point);
    this._pokePrevHit.copy(hit.point);
    this._lastPokeMoveMs = performance.now();

    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      worldNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
    }
    // Push inward along raycast view direction + downward gravity dig
    const pushDir = this._tmpVel
      .copy(this._raycaster.ray.direction)
      .multiplyScalar(2.6)
      .add(new THREE.Vector3(0, -1.2, 0));

    this._placePokeCursor(hit.point);
    this.spawnRipple(hit.point, worldNormal);
    this.callbacks.onPoke?.(hit.point, pushDir, 0.26, 0.90);
  }

  _handleDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!this._setNdc(e)) return;

    this._pointerDown = true;
    this._pointerId = e.pointerId;
    this._downX = e.clientX;
    this._downY = e.clientY;
    this._downTime = performance.now();

    if (this.mode === 'poke' || (this.mode === 'orbit' && e.altKey)) {
      const hit = this._raycastPlayable();
      if (hit) {
        this._beginPokeAt(hit);
      }
      return;
    }

    const wantGrab = this.mode === 'grab' || (this.mode === 'orbit' && e.shiftKey);
    if (!wantGrab) return;

    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObject(this.jarAssembly, true);
    if (hits.length > 0) {
      this._beginDragAt(hits[0].point);
    } else if (this.mode === 'grab') {
      const jarCenter = this.jarAssembly.position.clone().add(new THREE.Vector3(0, 1.3, 0));
      this.camera.getWorldDirection(this._camDir);
      this._dragPlane.setFromNormalAndCoplanarPoint(this._camDir.negate(), jarCenter);
      if (this._raycaster.ray.intersectPlane(this._dragPlane, this._planeHit)) {
        if (this._planeHit.distanceTo(jarCenter) < 1.85) {
          this._beginDragAt(this._planeHit);
        }
      }
    }
  }

  _handleMove(e) {
    if (!this._setNdc(e)) return;

    if (this._activePoke && (this._pointerId === null || e.pointerId === this._pointerId)) {
      this._raycaster.setFromCamera(this._ndc, this.camera);
      const hitObj = this._raycastPlayable();
      let curPt = null;
      if (hitObj && hitObj.point.distanceTo(this._pokePrevHit) < 1.8) {
        curPt = hitObj.point;
      } else if (this._raycaster.ray.intersectPlane(this._pokePlane, this._planeHit)) {
        curPt = this._planeHit;
      }
      if (curPt) {
        const now = performance.now();
        const dtS = Math.max(0.008, (now - this._lastPokeMoveMs) / 1000);
        this._lastPokeMoveMs = now;
        this._tmpVel.subVectors(curPt, this._pokePrevHit).divideScalar(dtS);
        this._tmpVel.addScaledVector(this._raycaster.ray.direction, 0.65);
        this._tmpVel.y -= 0.35;
        this._tmpVel.clampLength(0, 6.4);
        this._pokePrevHit.copy(curPt);
        this._placePokeCursor(curPt);
        this.callbacks.onPoke?.(curPt, this._tmpVel, 0.25, 0.78);
      }
      return;
    }

    if (this._activeGrab && (this._pointerId === null || e.pointerId === this._pointerId)) {
      this._raycaster.setFromCamera(this._ndc, this.camera);
      if (this._raycaster.ray.intersectPlane(this._dragPlane, this._planeHit)) {
        this.physics.moveGrab(this._planeHit);
      }
      return;
    }

    if (this.mode === 'poke' && !this._pointerDown) {
      const hit = this._raycastPlayable();
      if (hit) {
        this._placePokeCursor(hit.point);
      } else {
        this._pokeCursor.visible = false;
      }
    } else if (this.mode !== 'poke') {
      this._pokeCursor.visible = false;
    }
  }

  _handleUp(e) {
    if (!this._pointerDown || (this._pointerId !== null && e.pointerId !== this._pointerId)) return;
    const distPx = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
    const elapsedMs = performance.now() - this._downTime;
    const wasGrabbing = this._activeGrab;
    const wasPoking = this._activePoke;

    this._pointerDown = false;
    this._pointerId = null;

    if (wasPoking) {
      this._activePoke = false;
      this.controls.enabled = true;
      return;
    }

    if (wasGrabbing) {
      this._activeGrab = false;
      this.physics.endGrab();
      this.controls.enabled = true;
      this._updateCursor();
      if (distPx > 8 || elapsedMs > 300) return;
    }

    if (distPx > 7 || elapsedMs > 340) return;
    if (!this._setNdc(e)) return;

    if (this.mode === 'drop') {
      const mouthWorld = new THREE.Vector3(0, 2.86, 0);
      this.jarAssembly.localToWorld(mouthWorld);
      this.spawnRipple(mouthWorld, new THREE.Vector3(0, 1, 0));
      if (this.callbacks.onDropObject) this.callbacks.onDropObject();
      return;
    }

    // Raycast cork stopper & borosilicate jar glass on short click/tap in Orbit mode
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const targets = [this.jar.corkGroup];
    if (this.jar.jarMesh.visible) targets.push(this.jar.jarMesh);
    const hits = this._raycaster.intersectObjects(targets, true);
    if (hits.length === 0) return;

    const hit = hits[0];
    if (this._isInObject(hit.object, this.jar.corkGroup)) {
      if (this.callbacks.onToggleLid) this.callbacks.onToggleLid();
      return;
    }

    const worldNormal = new THREE.Vector3(0, 0, 1);
    if (hit.face) {
      worldNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
    }
    this.spawnRipple(hit.point, worldNormal);
    if (this.callbacks.onTapGlass) this.callbacks.onTapGlass(hit.point, worldNormal);
  }

  update(dtReal) {
    if (this._pokeCursor.visible) {
      this._pokeRing.lookAt(this.camera.position);
      const targetScale = this._activePoke ? 0.82 : 1.0;
      this._pokeScale += (targetScale - this._pokeScale) * Math.min(1, dtReal * 18);
      this._pokeCursor.scale.setScalar(this._pokeScale);
      if (this._pokeRingMat) {
        this._pokeRingMat.opacity = this._activePoke ? 0.72 : 0.38;
      }
    }
    if (this._rippleTimer > 0) {
      this._rippleTimer = Math.max(0, this._rippleTimer - dtReal);
      const t = 1 - this._rippleTimer / 0.42;
      this._rippleMesh.scale.setScalar(0.6 + t * 2.8);
      this._rippleMat.opacity = (1 - t) * 0.65;
      if (this._rippleTimer <= 0) this._rippleMesh.visible = false;
    }
  }

  dispose() {
    this.domElement.removeEventListener('pointerdown', this._onDown);
    this.domElement.removeEventListener('wheel', this._onWheel);
    this.domElement.removeEventListener('pointerleave', this._onLeave);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
  }
}
