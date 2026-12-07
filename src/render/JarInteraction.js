import * as THREE from 'three';

/**
 * Interactive pointer/touch controller for the terrarium jar:
 * - 'orbit': Normal OrbitControls camera + tap cork to seal/open + tap glass to knock + Shift-drag to grab jar.
 * - 'grab': Direct pointer grab & drag on the jar body to tilt, lift, or shake it with Rapier3D springs.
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
    this._planeHit = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._tmpNormal = new THREE.Vector3();

    this._pointerDown = false;
    this._pointerId = null;
    this._downX = 0;
    this._downY = 0;
    this._downTime = 0;
    this._activeGrab = false;

    // Subtle glass-tap ripple ring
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

    this._onDown = this._handleDown.bind(this);
    this._onMove = this._handleMove.bind(this);
    this._onUp = this._handleUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);

    this.domElement.addEventListener('pointerdown', this._onDown);
    this.domElement.addEventListener('wheel', this._onWheel, { passive: false });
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
    if (mode !== 'orbit' && mode !== 'grab' && mode !== 'drop') return;
    this.mode = mode;
    if (this._activeGrab) {
      this._activeGrab = false;
      this.physics.endGrab();
      this.controls.enabled = true;
    }
    this._updateCursor();
  }

  _updateCursor() {
    const el = this.domElement;
    el.classList.remove('mode-grab', 'mode-grabbing', 'mode-drop');
    if (this.mode === 'grab') {
      el.classList.add(this._activeGrab ? 'mode-grabbing' : 'mode-grab');
    } else if (this.mode === 'drop') {
      el.classList.add('mode-drop');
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

  _beginDragAt(hitPoint) {
    this._activeGrab = true;
    this.controls.enabled = false;
    this.camera.getWorldDirection(this._camDir);
    this._dragPlane.setFromNormalAndCoplanarPoint(this._camDir.negate(), hitPoint);
    this.physics.beginGrab(hitPoint);
    this._updateCursor();
  }

  _handleDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!this._setNdc(e)) return;

    this._pointerDown = true;
    this._pointerId = e.pointerId;
    this._downX = e.clientX;
    this._downY = e.clientY;
    this._downTime = performance.now();

    const wantGrab = this.mode === 'grab' || (this.mode === 'orbit' && e.shiftKey);
    if (!wantGrab) return;

    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObject(this.jarAssembly, true);
    if (hits.length > 0) {
      this._beginDragAt(hits[0].point);
    } else if (this.mode === 'grab') {
      // Allow generous screen-space grab near jar silhouette on touch/mobile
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
    if (!this._activeGrab || (this._pointerId !== null && e.pointerId !== this._pointerId)) return;
    if (!this._setNdc(e)) return;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    if (this._raycaster.ray.intersectPlane(this._dragPlane, this._planeHit)) {
      this.physics.moveGrab(this._planeHit);
    }
  }

  _handleUp(e) {
    if (!this._pointerDown || (this._pointerId !== null && e.pointerId !== this._pointerId)) return;
    const distPx = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
    const elapsedMs = performance.now() - this._downTime;
    const wasGrabbing = this._activeGrab;

    this._pointerDown = false;
    this._pointerId = null;

    if (wasGrabbing) {
      this._activeGrab = false;
      this.physics.endGrab();
      this.controls.enabled = true;
      this._updateCursor();
      // A quick tap while in Grab mode still taps glass!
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

    // Raycast cork stopper & borosilicate jar glass on short click/tap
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
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    this._rippleMesh.geometry.dispose();
    this._rippleMat.dispose();
  }
}
