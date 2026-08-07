import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Cart } from "../_cart.js";

// Builds the DOM a product add-to-cart form lives in: the form itself with
// hidden product fields, the shared #DynamicModal, and a mini cart counter.
function buildFixture({ quantity = "1", quantityAttrs = "", withQuantityField = true, extraFields = "" } = {}) {
  document.body.innerHTML = `
    <div id="DynamicModal" class=""><div id="DynamicModalContent"></div></div>
    <span class="js-cart-qty">0</span>
    <form action="/cart" method="post">
      <input type="hidden" name="ProductId" value="PROD-1" />
      <input type="hidden" name="ProductName" value="Test Product" />
      <input type="hidden" name="ProductVariantName" value="Blue" />
      <input type="hidden" name="ProductCurrency" value="EUR" />
      <input type="hidden" name="ProductReferer" value="list-1" />
      <input type="hidden" name="ProductPrice" value="10.50" />
      <input type="hidden" name="ProductDiscount" value="2.50" />
      ${withQuantityField ? `<input type="number" name="Quantity" value="${quantity}" ${quantityAttrs} />` : ""}
      ${extraFields}
      <div class="js-min-quantity-warning">Min quantity warning</div>
      <div class="js-step-quantity-warning">Step quantity warning</div>
      <div class="js-value-missing-warning">Value missing warning</div>
      <div class="js-pending-quote-notice">Pending quote notice</div>
      <button type="button">Add to cart</button>
    </form>
  `;

  return {
    form: document.querySelector("form"),
    button: document.querySelector("button"),
    quantityField: document.querySelector('[name="Quantity"]'),
    modal: document.querySelector("#DynamicModal"),
    modalContent: document.querySelector("#DynamicModalContent"),
    miniCart: document.querySelector(".js-cart-qty"),
  };
}

// jsdom's constraint validation support varies by input configuration, so the
// validity branches are forced explicitly to test Cart's logic, not jsdom's.
function setValidity(field, overrides = {}) {
  Object.defineProperty(field, "validity", {
    configurable: true,
    value: {
      rangeUnderflow: false,
      rangeOverflow: false,
      stepMismatch: false,
      valid: true,
      ...overrides,
    },
  });
}

function stubFetch(response = { ok: true, text: () => Promise.resolve("3") }) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const documentListeners = [];
function onDocument(type, handler) {
  document.addEventListener(type, handler);
  documentListeners.push([type, handler]);
}

// Cart.Update fires AddToCart without awaiting it, so tests must flush the
// pending fetch/response microtasks before asserting on the outcome.
function flushAsync() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Cart.Update", () => {
  beforeEach(() => {
    stubFetch();
  });

  afterEach(() => {
    while (documentListeners.length) {
      const [type, handler] = documentListeners.pop();
      document.removeEventListener(type, handler);
    }
    vi.restoreAllMocks();
  });

  it("fires a cancelable update.swift.cart event carrying the form data", async () => {
    const { button } = buildFixture();
    setValidity(button.closest("form").querySelector('[name="Quantity"]'));

    let receivedDetail;
    onDocument("update.swift.cart", (e) => {
      receivedDetail = e.detail;
    });

    await Cart.Update(button);

    expect(receivedDetail).toBeDefined();
    expect(receivedDetail.formData.get("ProductId")).toBe("PROD-1");
    expect(receivedDetail.parentEvent).toBe(button);
  });

  it("does not call the cart endpoint when a listener cancels the update event", async () => {
    const { button, quantityField } = buildFixture();
    setValidity(quantityField);
    const fetchMock = stubFetch();

    onDocument("update.swift.cart", (e) => e.preventDefault());

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the form data to the form action when quantity is valid", async () => {
    const { button, quantityField, form } = buildFixture({ quantity: "2" });
    setValidity(quantityField);
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(form.action);
    expect(options.method).toBe("POST");
    expect(options.body.get("ProductId")).toBe("PROD-1");
    expect(options.body.get("Quantity")).toBe("2");
  });

  it("adds to cart directly when the form has no quantity field", async () => {
    const { button } = buildFixture({ withQuantityField: false });
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the pending quote message instead of adding to cart", async () => {
    const { button, quantityField, modalContent } = buildFixture({
      extraFields: '<input type="hidden" name="PendingQuote" value="true" />',
    });
    setValidity(quantityField);
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(modalContent.innerHTML).toBe("Pending quote notice");
    expect(window.bootstrap.Modal.instances).toHaveLength(1);
    expect(window.bootstrap.Modal.instances[0].shown).toBe(true);
  });

  it("resets the quantity to min and warns when quantity is below minimum", async () => {
    const { button, quantityField, modalContent } = buildFixture({
      quantity: "1",
      quantityAttrs: 'min="5"',
    });
    setValidity(quantityField, { rangeUnderflow: true });
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(quantityField.value).toBe("5");
    expect(modalContent.innerHTML).toBe("Min quantity warning");
    expect(window.bootstrap.Modal.instances[0].shown).toBe(true);
  });

  it("clamps the quantity to max and marks the field invalid when above maximum", async () => {
    const { button, quantityField } = buildFixture({
      quantity: "99",
      quantityAttrs: 'max="10"',
    });
    setValidity(quantityField, { rangeOverflow: true });
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(quantityField.value).toBe("10");
    expect(quantityField.classList.contains("is-invalid")).toBe(true);
  });

  it("warns when the quantity does not match the step", async () => {
    const { button, quantityField, modalContent } = buildFixture({
      quantity: "3",
      quantityAttrs: 'step="2"',
    });
    setValidity(quantityField, { stepMismatch: true });
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(modalContent.innerHTML).toBe("Step quantity warning");
  });

  it("warns when the quantity field is empty", async () => {
    const { button, quantityField, modalContent } = buildFixture({ quantity: "" });
    setValidity(quantityField);
    const fetchMock = stubFetch();

    await Cart.Update(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(modalContent.innerHTML).toBe("Value missing warning");
  });

  it("clears a previous is-invalid state before re-validating", async () => {
    const { button, quantityField } = buildFixture();
    quantityField.classList.add("is-invalid");
    setValidity(quantityField);

    await Cart.Update(button);

    expect(quantityField.classList.contains("is-invalid")).toBe(false);
  });

  it("appends checked BOM configurator variants to the posted form data", async () => {
    const { button, quantityField } = buildFixture();
    setValidity(quantityField);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="js-product-bom-configurator">
        <input type="checkbox" class="js-bom-variant" name="BomVariant1" value="V1" checked />
        <input type="checkbox" class="js-bom-variant" name="BomVariant2" value="V2" />
      </div>`
    );
    const fetchMock = stubFetch();

    await Cart.Update(button);

    const body = fetchMock.mock.calls[0][1].body;
    expect(body.get("BomVariant1")).toBe("V1");
    expect(body.get("BomVariant2")).toBeNull();
  });

  it("pushes an add_to_cart event to the GA data layer with price times quantity", async () => {
    const { button, quantityField } = buildFixture({ quantity: "3" });
    setValidity(quantityField);

    await Cart.Update(button);

    expect(window.dataLayer).toHaveLength(1);
    const pushed = window.dataLayer[0];
    expect(pushed.event).toBe("add_to_cart");
    expect(pushed.ecommerce.currency).toBe("EUR");
    expect(pushed.ecommerce.value).toBeCloseTo(31.5);
    expect(pushed.ecommerce.items[0]).toMatchObject({
      item_id: "PROD-1",
      item_name: "Test Product",
      item_variant: "Blue",
      item_list_id: "list-1",
      price: 10.5,
      discount: 2.5,
      quantity: "3",
    });
  });
});

describe("Cart.AddToCart button state and result handling", () => {
  afterEach(() => {
    while (documentListeners.length) {
      const [type, handler] = documentListeners.pop();
      document.removeEventListener(type, handler);
    }
    vi.restoreAllMocks();
  });

  it("disables the button during the request and restores it on success", async () => {
    const { button, quantityField } = buildFixture();
    setValidity(quantityField);
    const originalLabel = button.innerHTML;

    let stateDuringRequest;
    const fetchMock = vi.fn().mockImplementation(() => {
      stateDuringRequest = { disabled: button.disabled, hasSpinner: button.innerHTML.includes("<svg") };
      return Promise.resolve({ ok: true, text: () => Promise.resolve("3") });
    });
    vi.stubGlobal("fetch", fetchMock);

    await Cart.Update(button);
    await flushAsync();

    expect(stateDuringRequest.disabled).toBe(true);
    expect(stateDuringRequest.hasSpinner).toBe(true);
    expect(button.disabled).toBe(false);
    expect(button.innerHTML).toBe(originalLabel);
  });

  it("fires updated.swift.cart and writes the returned quantity into the mini cart", async () => {
    const { button, quantityField, miniCart } = buildFixture();
    setValidity(quantityField);
    stubFetch({ ok: true, text: () => Promise.resolve(" 7 ") });

    let updatedDetail;
    onDocument("updated.swift.cart", (e) => {
      updatedDetail = e.detail;
    });

    await Cart.Update(button);
    await flushAsync();

    expect(updatedDetail.html).toBe(" 7 ");
    expect(miniCart.innerHTML).toBe("7");
  });

  it("skips the mini cart update when a listener cancels updated.swift.cart", async () => {
    const { button, quantityField, miniCart } = buildFixture();
    setValidity(quantityField);
    stubFetch({ ok: true, text: () => Promise.resolve("7") });

    onDocument("updated.swift.cart", (e) => e.preventDefault());

    await Cart.Update(button);
    await flushAsync();

    expect(miniCart.innerHTML).toBe("0");
  });

  it("re-enables the button when the cart endpoint responds with an error", async () => {
    const { button, quantityField, miniCart } = buildFixture();
    setValidity(quantityField);
    stubFetch({ ok: false, text: () => Promise.resolve("") });

    await Cart.Update(button);
    await flushAsync();

    expect(button.disabled).toBe(false);
    expect(miniCart.innerHTML).toBe("0");
  });
});

describe("Cart.ValidateStepQuantity", () => {
  function numberInput(value, step) {
    const input = document.createElement("input");
    input.type = "number";
    input.value = value;
    if (step) input.step = step;
    return input;
  }

  it("accepts a quantity that is a multiple of the step", () => {
    expect(Cart.ValidateStepQuantity(numberInput("6", "2"))).toBe(true);
  });

  it("rejects a quantity that is not a multiple of the step", () => {
    expect(Cart.ValidateStepQuantity(numberInput("5", "2"))).toBe(false);
  });

  it("accepts any quantity when no step is set", () => {
    expect(Cart.ValidateStepQuantity(numberInput("5"))).toBe(true);
  });

  it("accepts when there is no quantity field at all", () => {
    expect(Cart.ValidateStepQuantity(null)).toBe(true);
  });
});

describe("Cart.GetMiniCarts", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <span class="js-cart-qty" id="Cart_mini1">1</span>
      <span class="js-cart-qty">2</span>
    `;
  });

  it("returns only the matching mini cart when an id is given", () => {
    const result = Cart.GetMiniCarts("mini1");
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("Cart_mini1");
  });

  it("returns an empty list when the given id has no matching element", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(Cart.GetMiniCarts("missing")).toHaveLength(0);
    logSpy.mockRestore();
  });

  it("returns all mini carts when no id is given", () => {
    expect(Cart.GetMiniCarts(null)).toHaveLength(2);
  });
});
