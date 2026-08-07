import { beforeEach, vi } from "vitest";

// _cart.js and other swift modules read window.bootstrap at module load,
// so the stub must exist before any test file imports them.
class ModalStub {
  constructor(element, options) {
    this.element = element;
    this.options = options;
    ModalStub.instances.push(this);
  }
  show() {
    this.shown = true;
  }
  hide() {
    this.shown = false;
  }
}
ModalStub.instances = [];

class OffcanvasStub extends ModalStub {}
OffcanvasStub.instances = [];

window.bootstrap = {
  Modal: ModalStub,
  Offcanvas: OffcanvasStub,
};

beforeEach(() => {
  ModalStub.instances = [];
  OffcanvasStub.instances = [];
  window.dataLayer = [];
  vi.unstubAllGlobals();
});
