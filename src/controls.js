// Game-style movement controller:
// - Floating virtual circular thumbstick (touch & mouse) with spring return.
// - WASD / Arrow keyboard bindings.
// - Visually dims/hides left & right controls when Mapillary has no spatial edge.
// - Never blocks dragging the panorama viewer to look around.

const MAX_RADIUS = 30; // px travel of the thumb puck inside the pad
const ACTIVATE_RATIO = 0.34; // fraction of MAX_RADIUS before a step triggers

export class GameControls {
  constructor({ stickEl, puckEl, btnUp, btnDown, btnLeft, btnRight, onAction, onToggleHud }) {
    this.stickEl = stickEl;
    this.puckEl = puckEl;
    this.btnUp = btnUp;
    this.btnDown = btnDown;
    this.btnLeft = btnLeft;
    this.btnRight = btnRight;
    this.onAction = onAction;
    this.onToggleHud = onToggleHud;

    this.activeAction = null;
    this.pointerId = null;
    this.holdTimer = 0;
    this.repeatActive = false;
    this.navState = { canForward: true, canBack: true, canLeft: false, canRight: false, busy: false };
    this._cleanups = [];

    this._bindStick();
    this._bindKeyboard();
  }

  setNavState(navState) {
    this.navState = { ...this.navState, ...navState };
    const setDir = (el, available, active) => {
      if (!el) return;
      el.dataset.available = available ? 'true' : 'false';
      el.dataset.active = active ? 'true' : 'false';
      el.setAttribute('aria-disabled', available ? 'false' : 'true');
    };
    setDir(this.btnUp, this.navState.canForward, this.activeAction === 'forward');
    setDir(this.btnDown, this.navState.canBack, this.activeAction === 'back');
    setDir(this.btnLeft, this.navState.canLeft, this.activeAction === 'left');
    setDir(this.btnRight, this.navState.canRight, this.activeAction === 'right');

    if (this.stickEl) {
      this.stickEl.dataset.busy = this.navState.busy ? 'true' : 'false';
      this.stickEl.dataset.hasLateral = (this.navState.canLeft || this.navState.canRight) ? 'true' : 'false';
    }
  }

  _setPuck(dx, dy) {
    if (!this.puckEl) return;
    this.puckEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  _startAction(action) {
    if (!action) {
      this._stopAction();
      return;
    }
    // Never fire unsupported lateral moves.
    if (action === 'left' && !this.navState.canLeft) return;
    if (action === 'right' && !this.navState.canRight) return;
    if (this.activeAction === action) return;

    this.activeAction = action;
    this.setNavState(this.navState);

    if (!this.repeatActive) {
      this.repeatActive = true;
      (async () => {
        while (this.activeAction) {
          const current = this.activeAction;
          await this.onAction?.(current);
          if (!this.activeAction) break;
          await new Promise((r) => {
            this.holdTimer = window.setTimeout(r, 70);
          });
        }
        this.repeatActive = false;
      })();
    }
  }

  _stopAction() {
    this.activeAction = null;
    if (this.holdTimer) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = 0;
    }
    this._setPuck(0, 0);
    this.setNavState(this.navState);
  }

  _resolveVector(dx, dy) {
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, MAX_RADIUS);
    const angle = Math.atan2(dy, dx);
    const px = Math.cos(angle) * clamped;
    const py = Math.sin(angle) * clamped;
    this._setPuck(px, py);

    if (clamped < MAX_RADIUS * ACTIVATE_RATIO) return null;

    if (Math.abs(dy) >= Math.abs(dx) * 0.85) {
      return dy < 0 ? 'forward' : 'back';
    }
    if (dx < 0 && this.navState.canLeft) return 'left';
    if (dx > 0 && this.navState.canRight) return 'right';
    return dy < 0 ? 'forward' : 'back';
  }

  _on(target, type, handler, opts) {
    if (!target) return;
    target.addEventListener(type, handler, opts);
    this._cleanups.push(() => target.removeEventListener(type, handler, opts));
  }

  _bindStick() {
    if (!this.stickEl) return;

    const updateFromEvent = (e) => {
      const rect = this.stickEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const action = this._resolveVector(e.clientX - cx, e.clientY - cy);
      if (action) this._startAction(action);
      else {
        this.activeAction = null;
        this.setNavState(this.navState);
      }
    };

    this._on(this.stickEl, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.pointerId = e.pointerId;
      this.stickEl.setPointerCapture?.(e.pointerId);
      this.stickEl.dataset.dragging = 'true';
      updateFromEvent(e);
    });

    this._on(this.stickEl, 'pointermove', (e) => {
      if (this.pointerId !== e.pointerId) return;
      e.preventDefault();
      updateFromEvent(e);
    });

    const releaseStick = (e) => {
      if (this.pointerId !== null && e.pointerId !== undefined && this.pointerId !== e.pointerId) return;
      this.pointerId = null;
      this.stickEl.dataset.dragging = 'false';
      this._stopAction();
    };

    this._on(this.stickEl, 'pointerup', releaseStick);
    this._on(this.stickEl, 'pointercancel', releaseStick);
    this._on(this.stickEl, 'lostpointercapture', releaseStick);
  }

  _bindKeyboard() {
    const keyToAction = (key) => {
      switch (key) {
        case 'w': case 'W': case 'ArrowUp': return 'forward';
        case 's': case 'S': case 'ArrowDown': return 'back';
        case 'a': case 'A': case 'ArrowLeft': return 'left';
        case 'd': case 'D': case 'ArrowRight': return 'right';
        default: return null;
      }
    };

    const down = (e) => {
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
      if (e.key === 'h' || e.key === 'H') {
        this.onToggleHud?.();
        return;
      }
      const action = keyToAction(e.key);
      if (!action) return;
      if (action === 'left' && !this.navState.canLeft) return;
      if (action === 'right' && !this.navState.canRight) return;
      e.preventDefault();

      // Mirror keyboard press visually onto the virtual thumbstick puck.
      const offset = 22;
      if (action === 'forward') this._setPuck(0, -offset);
      else if (action === 'back') this._setPuck(0, offset);
      else if (action === 'left') this._setPuck(-offset, 0);
      else if (action === 'right') this._setPuck(offset, 0);
      this._startAction(action);
    };

    const up = (e) => {
      const action = keyToAction(e.key);
      if (!action) return;
      if (this.activeAction === action) {
        this._stopAction();
      }
    };

    const blur = () => this._stopAction();

    this._on(window, 'keydown', down);
    this._on(window, 'keyup', up);
    this._on(window, 'blur', blur);
  }

  dispose() {
    this._stopAction();
    this._cleanups.forEach((fn) => fn());
    this._cleanups = [];
  }
}
